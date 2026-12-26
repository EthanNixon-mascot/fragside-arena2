import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import type { BotDifficulty, GameMode } from '../core/Settings';
import type { OperatorEntry } from '../characters/OperatorRegistry';
import { OperatorRig, type HitZone } from '../characters/OperatorRig';
import type { CoverNode } from '../world/ArenaCrossroads';

export interface BotShotEvent {
  origin: THREE.Vector3;
  targetPoint: THREE.Vector3;
  hitPlayer: boolean;
  damage: number;
  headshot: boolean;
}

interface DifficultyConfig {
  reactionSec: number;
  aimErrorDeg: number;
  headshotChance: number;
  burstMin: number;
  burstMax: number;
  burstCooldown: number;
  moveSpeed: number;
}

const DIFFICULTY_TABLE: Record<BotDifficulty, DifficultyConfig> = {
  recruit: {
    reactionSec: 0.46,
    aimErrorDeg: 4.4,
    headshotChance: 0.12,
    burstMin: 2,
    burstMax: 4,
    burstCooldown: 0.72,
    moveSpeed: 3.3,
  },
  operative: {
    reactionSec: 0.28,
    aimErrorDeg: 2.3,
    headshotChance: 0.24,
    burstMin: 3,
    burstMax: 5,
    burstCooldown: 0.48,
    moveSpeed: 4.1,
  },
  veteran: {
    reactionSec: 0.17,
    aimErrorDeg: 1.25,
    headshotChance: 0.38,
    burstMin: 3,
    burstMax: 6,
    burstCooldown: 0.34,
    moveSpeed: 4.65,
  },
};

export class DuelBot {
  rig: OperatorRig | null = null;
  readonly position = new THREE.Vector3(0, 0, -18.5);
  yaw = Math.PI;
  hp = 100;
  alive = true;
  currentOperator: OperatorEntry | null = null;

  private targetPos = new THREE.Vector3(0, 0, -12);
  private activeNode: CoverNode | null = null;
  private state: 'advance' | 'cover' | 'peek' | 'strafe' = 'advance';
  private stateTimer = 0;
  private sightTimer = 0;
  private fireCooldown = 0;
  private burstRemaining = 0;
  private crouching = false;
  private strafeDir = 1;
  private readonly raycaster = new THREE.Raycaster();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: AssetManager,
  ) {}

  async setOperator(entry: OperatorEntry): Promise<void> {
    this.currentOperator = entry;
    if (this.rig) {
      this.scene.remove(this.rig.root);
      this.rig.dispose();
      this.rig = null;
    }
    const rig = new OperatorRig(entry);
    const weaponUrl =
      entry.faction === 'SEAL'
        ? './assets/models/weapons/world_m4a1.glb'
        : './assets/models/weapons/world_ak47.glb';
    await rig.load(this.assets, weaponUrl);
    rig.root.position.copy(this.position);
    rig.root.rotation.y = this.yaw;
    this.scene.add(rig.root);
    this.rig = rig;
  }

  getHitboxes(): THREE.Mesh[] {
    if (!this.rig || !this.alive) return [];
    return this.rig.hitboxes;
  }

  spawnAt(pos: THREE.Vector3, yawRad: number, coverNodes: CoverNode[]): void {
    this.position.copy(pos);
    this.yaw = yawRad;
    this.hp = 100;
    this.alive = true;
    this.crouching = false;
    this.sightTimer = 0;
    this.fireCooldown = 0.25;
    this.burstRemaining = 0;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;

    this.activeNode = coverNodes[Math.floor(Math.random() * coverNodes.length)] ?? null;
    this.state = 'advance';
    this.stateTimer = 1.6 + Math.random() * 1.4;
    if (this.activeNode) {
      this.targetPos.copy(this.activeNode.position);
    } else {
      this.targetPos.set((Math.random() - 0.5) * 8, 0, -6);
    }

    if (this.rig) {
      this.rig.resetAlive();
      this.rig.root.position.copy(this.position);
      this.rig.root.rotation.y = this.yaw;
    }
  }

  applyDamage(amount: number, _zone: HitZone): { killed: boolean; remainingHp: number } {
    if (!this.alive) return { killed: false, remainingHp: 0 };
    this.hp = Math.max(0, Math.round(this.hp - amount));
    if (this.hp <= 0) {
      this.alive = false;
      this.rig?.playState('death', false);
      return { killed: true, remainingHp: 0 };
    }
    this.rig?.triggerHitFlinch();
    // React to taking damage by jiggle-strafing or ducking back into cover
    if (this.state === 'peek' && Math.random() < 0.45) {
      this.state = 'cover';
      this.stateTimer = 0.55 + Math.random() * 0.45;
      if (this.activeNode) this.targetPos.copy(this.activeNode.position);
    } else {
      this.strafeDir *= -1;
    }
    return { killed: false, remainingHp: this.hp };
  }

  update(
    dt: number,
    frozen: boolean,
    mode: GameMode,
    difficulty: BotDifficulty,
    playerEyePos: THREE.Vector3,
    playerAlive: boolean,
    shootableWorld: THREE.Object3D[],
    coverNodes: CoverNode[],
    arenaBounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  ): BotShotEvent | null {
    if (!this.rig) return null;

    if (!this.alive) {
      this.rig.update(dt);
      return null;
    }

    if (frozen) {
      this.facePoint(playerEyePos, dt * 8);
      this.rig.playState('idle');
      this.rig.root.position.copy(this.position);
      this.rig.root.rotation.y = this.yaw;
      this.rig.update(dt);
      return null;
    }

    const cfg = DIFFICULTY_TABLE[difficulty];
    const botEye = this.position.clone().add(new THREE.Vector3(0, this.crouching ? 1.15 : 1.58, 0));

    // Check unobstructed line of sight to player
    const toPlayer = new THREE.Vector3().subVectors(playerEyePos, botEye);
    const distToPlayer = toPlayer.length();
    let hasLOS = false;
    if (playerAlive && distToPlayer > 0.5) {
      this.raycaster.set(botEye, toPlayer.clone().normalize());
      this.raycaster.far = distToPlayer - 0.35;
      const blockers = this.raycaster.intersectObjects(shootableWorld, false);
      hasLOS = blockers.length === 0;
    }

    // Practice mode: continuous counter-strafing target bot in mid courtyard (no lethal fire)
    if (mode === 'aim_practice') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.strafeDir *= -1;
        this.stateTimer = 0.75 + Math.random() * 1.15;
        this.crouching = Math.random() < 0.22;
      }
      const moveSpeed = cfg.moveSpeed * (this.crouching ? 0.45 : 0.85);
      // Pause briefly at apex of strafe like a real player counter-strafing!
      const pausing = this.stateTimer < 0.22;
      if (!pausing) {
        this.position.x += this.strafeDir * moveSpeed * dt;
        if (this.position.x < -7.5) {
          this.position.x = -7.5;
          this.strafeDir = 1;
        } else if (this.position.x > 7.5) {
          this.position.x = 7.5;
          this.strafeDir = -1;
        }
      }
      this.facePoint(playerEyePos, dt * 10);
      this.rig.playState(
        pausing
          ? this.crouching
            ? 'crouch_idle'
            : 'idle'
          : this.crouching
            ? 'crouch_walk'
            : 'run',
      );
      this.rig.root.position.copy(this.position);
      this.rig.root.rotation.y = this.yaw;
      this.rig.update(dt);
      return null;
    }

    // --- 1v1 Tactical Duel State Machine ---
    this.stateTimer -= dt;
    if (hasLOS) {
      this.sightTimer += dt;
    } else {
      this.sightTimer = Math.max(0, this.sightTimer - dt * 1.8);
    }

    let moving = false;
    const isStoppingToShoot = hasLOS && this.sightTimer >= cfg.reactionSec * 0.65 && this.burstRemaining > 0;

    if (!isStoppingToShoot) {
      const toTarget = new THREE.Vector3().subVectors(this.targetPos, this.position);
      toTarget.y = 0;
      const dist = toTarget.length();
      if (dist > 0.35) {
        toTarget.normalize();
        const speed = cfg.moveSpeed * (this.crouching ? 0.45 : 1.0);
        const nextX = Math.max(arenaBounds.minX + 1, Math.min(arenaBounds.maxX - 1, this.position.x + toTarget.x * speed * dt));
        const nextZ = Math.max(arenaBounds.minZ + 1, Math.min(arenaBounds.maxZ - 1, this.position.z + toTarget.z * speed * dt));
        this.position.x = nextX;
        this.position.z = nextZ;
        moving = true;
      } else if (this.stateTimer <= 0) {
        // Transition between cover -> peek -> rotate lane
        if (this.state === 'advance' || this.state === 'cover') {
          this.state = 'peek';
          this.stateTimer = 1.0 + Math.random() * 1.1;
          this.crouching = this.activeNode?.crouchCover ? Math.random() < 0.35 : false;
          if (this.activeNode) {
            this.targetPos.copy(this.activeNode.peekOffset);
          }
        } else if (this.state === 'peek') {
          if (Math.random() < 0.45) {
            // Rotate to a new cover lane to keep 1v1 duels unpredictable
            this.activeNode = coverNodes[Math.floor(Math.random() * coverNodes.length)] ?? this.activeNode;
            this.state = 'advance';
            this.stateTimer = 1.6 + Math.random() * 1.2;
            this.crouching = false;
            if (this.activeNode) this.targetPos.copy(this.activeNode.position);
          } else {
            this.state = 'cover';
            this.stateTimer = 0.65 + Math.random() * 0.75;
            this.crouching = this.activeNode?.crouchCover ?? false;
            if (this.activeNode) this.targetPos.copy(this.activeNode.position);
          }
        }
      }
    }

    // Always face player when peeking or with LOS; face movement direction when rotating
    if (hasLOS || this.state === 'peek' || this.state === 'cover') {
      this.facePoint(playerEyePos, dt * 10);
    } else {
      this.facePoint(this.targetPos, dt * 7);
    }

    // Animation sync
    if (moving) {
      this.rig.playState(this.crouching ? 'crouch_walk' : 'run');
    } else {
      this.rig.playState(this.crouching ? 'crouch_idle' : 'idle');
    }

    this.rig.root.position.copy(this.position);
    this.rig.root.rotation.y = this.yaw;
    this.rig.update(dt);

    // Firing bursts once reaction window passes
    let shotEvent: BotShotEvent | null = null;
    this.fireCooldown -= dt;
    if (hasLOS && playerAlive && this.sightTimer >= cfg.reactionSec) {
      if (this.burstRemaining <= 0 && this.fireCooldown <= 0) {
        this.burstRemaining =
          cfg.burstMin + Math.floor(Math.random() * (cfg.burstMax - cfg.burstMin + 1));
      }
      if (this.burstRemaining > 0 && this.fireCooldown <= 0) {
        this.burstRemaining--;
        this.fireCooldown = this.burstRemaining > 0 ? 0.11 : cfg.burstCooldown;

        const errRad = ((cfg.aimErrorDeg * (moving ? 1.8 : 1.0)) * Math.PI) / 180;
        const spreadX = (Math.random() - 0.5) * 2 * errRad;
        const spreadY = (Math.random() - 0.5) * 2 * errRad;
        const aimDir = toPlayer.clone().normalize();
        const right = new THREE.Vector3().crossVectors(aimDir, new THREE.Vector3(0, 1, 0)).normalize();
        const up = new THREE.Vector3().crossVectors(right, aimDir).normalize();
        aimDir.addScaledVector(right, Math.tan(spreadX)).addScaledVector(up, Math.tan(spreadY)).normalize();

        const targetPoint = botEye.clone().addScaledVector(aimDir, distToPlayer);
        const lateralMiss = targetPoint.distanceTo(playerEyePos);
        const hitPlayer = lateralMiss < 0.44;
        const headshot = hitPlayer && Math.random() < cfg.headshotChance;
        const damage = !hitPlayer ? 0 : headshot ? 78 : 26;

        shotEvent = {
          origin: botEye.clone().addScaledVector(aimDir, 0.55),
          targetPoint: hitPlayer ? playerEyePos.clone().add(new THREE.Vector3(0, -0.2, 0)) : targetPoint,
          hitPlayer,
          damage,
          headshot,
        };
      }
    }

    return shotEvent;
  }

  private facePoint(pt: THREE.Vector3, lerpSpeed: number): void {
    const dx = pt.x - this.position.x;
    const dz = pt.z - this.position.z;
    if (dx * dx + dz * dz < 0.001) return;
    const desired = Math.atan2(dx, dz);
    let diff = desired - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * Math.min(1, lerpSpeed);
  }
}
