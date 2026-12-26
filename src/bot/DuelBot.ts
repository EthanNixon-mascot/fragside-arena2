import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import type { BotDifficulty, GameMode } from '../core/Settings';
import type { OperatorEntry } from '../characters/OperatorRegistry';
import { OperatorRig, type HitZone } from '../characters/OperatorRig';
import type { CoverNode } from '../world/ArenaCrossroads';
import type { CollisionWorld } from '../physics/CollisionWorld';

export interface BotShotEvent {
  origin: THREE.Vector3;
  targetPoint: THREE.Vector3;
  hitPlayer: boolean;
  damage: number;
  headshot: boolean;
  wallNormal?: THREE.Vector3;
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
  readonly prevPosition = new THREE.Vector3(0, 0, -18.5);
  yaw = Math.PI;
  prevYaw = Math.PI;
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
  private wallSteerDir = 1;
  private stuckTimer = 0;
  private readonly moveVel = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: AssetManager,
    private readonly collisionWorld: CollisionWorld,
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
    this.prevPosition.copy(pos);
    this.yaw = yawRad;
    this.prevYaw = yawRad;
    this.hp = 100;
    this.alive = true;
    this.crouching = false;
    this.sightTimer = 0;
    this.fireCooldown = 0.25;
    this.burstRemaining = 0;
    this.stuckTimer = 0;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.wallSteerDir = this.strafeDir;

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

  /** Smooth sub-tick visual interpolation for butter-smooth 144Hz-500Hz rendering */
  applyInterpolatedVisuals(alpha: number, frameDt: number): void {
    if (!this.rig) return;
    this.rig.root.position.lerpVectors(this.prevPosition, this.position, alpha);

    let yawDiff = this.yaw - this.prevYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.rig.root.rotation.y = this.prevYaw + yawDiff * alpha;
    this.rig.update(frameDt);
  }

  private checkClearLineOfSight(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    shootableWorld: THREE.Object3D[],
  ): boolean {
    const delta = new THREE.Vector3().subVectors(target, origin);
    const dist = delta.length();
    if (dist < 0.25) return false;
    const dir = delta.divideScalar(dist);

    // 1. Authoritative analytic OBB collision check (works even if starting inside/against a wall!)
    const solidHit = this.collisionWorld.raycastSolid(origin, dir, dist - 0.12);
    if (solidHit) return false;

    // 2. Visual mesh check (catches non-solid props/canopies/trims)
    this.raycaster.set(origin, dir);
    this.raycaster.near = 0.02;
    this.raycaster.far = dist - 0.18;
    const blockers = this.raycaster.intersectObjects(shootableWorld, false);
    return blockers.length === 0;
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

    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;

    if (!this.alive) {
      return null;
    }

    if (frozen) {
      this.facePoint(playerEyePos, dt * 8);
      this.rig.playState('idle');
      return null;
    }

    const cfg = DIFFICULTY_TABLE[difficulty];

    // Practice mode: continuous counter-strafing target bot in mid courtyard (respecting solid collision!)
    if (mode === 'aim_practice') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.strafeDir *= -1;
        this.stateTimer = 0.75 + Math.random() * 1.15;
        this.crouching = Math.random() < 0.22;
      }
      const moveSpeed = cfg.moveSpeed * (this.crouching ? 0.45 : 0.85);
      const pausing = this.stateTimer < 0.22;
      if (!pausing) {
        this.moveVel.set(this.strafeDir * moveSpeed, 0, 0);
        const res = this.collisionWorld.movePlayer(
          this.position,
          this.moveVel,
          dt,
          0.34,
          this.crouching ? 1.32 : 1.8,
          0.46,
        );
        if (res.hitWall || this.position.x < -7.5 || this.position.x > 7.5) {
          this.strafeDir *= -1;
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
      return null;
    }

    // --- 1. Physical Movement (100% collision-resolved against solid walls & bunkers!) ---
    this.stateTimer -= dt;

    // Pre-check sight to decide whether to pause for a counter-strafed burst
    const preEye = new THREE.Vector3(this.position.x, this.position.y + (this.crouching ? 1.12 : 1.56), this.position.z);
    const preLOS = playerAlive && this.checkClearLineOfSight(preEye, playerEyePos, shootableWorld);
    const isStoppingToShoot = preLOS && this.sightTimer >= cfg.reactionSec * 0.65 && this.burstRemaining > 0;

    let moving = false;
    if (!isStoppingToShoot) {
      const toTarget = new THREE.Vector3().subVectors(this.targetPos, this.position);
      toTarget.y = 0;
      const dist = toTarget.length();
      if (dist > 0.35) {
        toTarget.normalize();
        const speed = cfg.moveSpeed * (this.crouching ? 0.45 : 1.0);

        // If obstructed by a bunker (e.g. spawn blast wall), blend lateral sidestep so bot paths cleanly around cover
        if (this.stuckTimer > 0) {
          this.stuckTimer = Math.max(0, this.stuckTimer - dt);
          const sideX = -toTarget.z * this.wallSteerDir;
          const sideZ = toTarget.x * this.wallSteerDir;
          toTarget.x = toTarget.x * 0.35 + sideX * 0.94;
          toTarget.z = toTarget.z * 0.35 + sideZ * 0.94;
          toTarget.normalize();
        }

        this.moveVel.set(toTarget.x * speed, 0, toTarget.z * speed);
        const startX = this.position.x;
        const startZ = this.position.z;
        const res = this.collisionWorld.movePlayer(
          this.position,
          this.moveVel,
          dt,
          0.34,
          this.crouching ? 1.32 : 1.8,
          0.46,
        );
        this.position.x = Math.max(arenaBounds.minX + 0.6, Math.min(arenaBounds.maxX - 0.6, this.position.x));
        this.position.z = Math.max(arenaBounds.minZ + 0.6, Math.min(arenaBounds.maxZ - 0.6, this.position.z));

        const moved = Math.hypot(this.position.x - startX, this.position.z - startZ);
        if (res.hitWall && moved < speed * dt * 0.45) {
          this.stuckTimer = 0.65;
          // Steer toward the nearer side exit around the obstacle
          this.wallSteerDir = this.position.x >= 0 ? 1 : -1;
        }
        moving = moved > 0.002;
      } else if (this.stateTimer <= 0) {
        if (this.state === 'advance' || this.state === 'cover') {
          this.state = 'peek';
          this.stateTimer = 1.0 + Math.random() * 1.1;
          this.crouching = this.activeNode?.crouchCover ? Math.random() < 0.35 : false;
          if (this.activeNode) {
            this.targetPos.copy(this.activeNode.peekOffset);
          }
        } else if (this.state === 'peek') {
          if (Math.random() < 0.45) {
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

    // --- 2. Authoritative Post-Move Line-of-Sight Verification (Eye AND Muzzle!) ---
    const botEye = new THREE.Vector3(this.position.x, this.position.y + (this.crouching ? 1.12 : 1.56), this.position.z);
    const toPlayer = new THREE.Vector3().subVectors(playerEyePos, botEye);
    const distToPlayer = toPlayer.length();
    const toPlayerDir = distToPlayer > 0.1 ? toPlayer.clone().divideScalar(distToPlayer) : new THREE.Vector3(0, 0, 1);

    // Muzzle sits slightly below eye & 0.28m forward along aim direction
    const botMuzzle = botEye.clone().addScaledVector(toPlayerDir, 0.28);
    botMuzzle.y -= 0.14;

    const playerChest = playerEyePos.clone();
    playerChest.y -= 0.32;

    const hasLOS =
      playerAlive &&
      distToPlayer > 0.6 &&
      this.checkClearLineOfSight(botEye, playerEyePos, shootableWorld) &&
      (this.checkClearLineOfSight(botMuzzle, playerEyePos, shootableWorld) ||
        this.checkClearLineOfSight(botMuzzle, playerChest, shootableWorld));

    if (hasLOS) {
      this.sightTimer += dt;
    } else {
      this.sightTimer = Math.max(0, this.sightTimer - dt * 2.5);
      // Immediately cancel any active burst the moment LOS is broken by solid cover!
      this.burstRemaining = 0;
    }

    // Face player when peeking or with LOS; face movement direction when rotating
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

    // --- 3. Firing Bursts with Hard Solid-Wall Bullet Blocking ---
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
        const aimDir = toPlayerDir.clone();
        const right = new THREE.Vector3().crossVectors(aimDir, new THREE.Vector3(0, 1, 0)).normalize();
        const up = new THREE.Vector3().crossVectors(right, aimDir).normalize();
        aimDir.addScaledVector(right, Math.tan(spreadX)).addScaledVector(up, Math.tan(spreadY)).normalize();

        // Hard wall-block raycast along the ACTUAL fired bullet vector!
        const solidWallHit = this.collisionWorld.raycastSolid(botMuzzle, aimDir, distToPlayer + 1.5);
        this.raycaster.set(botMuzzle, aimDir);
        this.raycaster.near = 0.02;
        this.raycaster.far = distToPlayer + 1.5;
        const visualWallHits = this.raycaster.intersectObjects(shootableWorld, false);
        const firstVisualDist = visualWallHits.length > 0 ? visualWallHits[0].distance : Infinity;
        const firstWallDist = Math.min(solidWallHit ? solidWallHit.distance : Infinity, firstVisualDist);

        if (firstWallDist < distToPlayer - 0.16) {
          // Bullet physically hit solid cover before reaching the player!
          const hitPt =
            solidWallHit && solidWallHit.distance <= firstVisualDist
              ? solidWallHit.point
              : visualWallHits[0].point;
          const hitNormal =
            solidWallHit && solidWallHit.distance <= firstVisualDist
              ? solidWallHit.normal
              : aimDir.clone().negate();
          shotEvent = {
            origin: botMuzzle,
            targetPoint: hitPt,
            hitPlayer: false,
            damage: 0,
            headshot: false,
            wallNormal: hitNormal,
          };
        } else {
          const targetPoint = botMuzzle.clone().addScaledVector(aimDir, distToPlayer);
          const lateralMiss = targetPoint.distanceTo(playerEyePos);
          const hitPlayer = lateralMiss < 0.44;
          const headshot = hitPlayer && Math.random() < cfg.headshotChance;
          const damage = hitPlayer ? (headshot ? 78 : 27) : 0;

          shotEvent = {
            origin: botMuzzle,
            targetPoint,
            hitPlayer,
            damage,
            headshot,
          };
        }
      }
    }

    return shotEvent;
  }

  private facePoint(pt: THREE.Vector3, maxTurn: number): void {
    const dx = pt.x - this.position.x;
    const dz = pt.z - this.position.z;
    if (dx * dx + dz * dz < 0.001) return;
    const desired = Math.atan2(dx, dz);
    let diff = desired - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += Math.sign(diff) * Math.min(Math.abs(diff), maxTurn);
  }
}
