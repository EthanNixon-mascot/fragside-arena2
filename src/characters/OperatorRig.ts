import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import type { OperatorEntry } from './OperatorRegistry';

export type HitZone = 'head' | 'chest' | 'stomach' | 'limbs';
export type OperatorAnimState = 'idle' | 'walk' | 'run' | 'crouch_idle' | 'crouch_walk' | 'hit' | 'death';

export class OperatorRig {
  readonly root = new THREE.Group();
  readonly hitboxes: THREE.Mesh[] = [];

  private modelContainer = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private currentAnim: OperatorAnimState = 'idle';
  private activeAction: THREE.AnimationAction | null = null;

  private headBone: THREE.Object3D | null = null;
  private chestBone: THREE.Object3D | null = null;
  private hipsBone: THREE.Object3D | null = null;
  private rightShoulderBone: THREE.Object3D | null = null;
  private rightHandBone: THREE.Object3D | null = null;
  private leftHandBone: THREE.Object3D | null = null;
  private heldWeapon: THREE.Object3D | null = null;

  private headBox: THREE.Mesh;
  private chestBox: THREE.Mesh;
  private stomachBox: THREE.Mesh;
  private legsBox: THREE.Mesh;

  private hasAnimations = false;
  private isCrouching = false;
  private isDead = false;
  private hitFlinchTimer = 0;
  private deathTilt = 0;

  constructor(private readonly entry: OperatorEntry) {
    this.root.name = `Operator_${entry.id}`;
    this.root.add(this.modelContainer);

    // Invisible segmented competitive hitboxes (CS:S / CS:GO style anatomical zones)
    const hbMat = new THREE.MeshBasicMaterial({
      visible: false,
      wireframe: true,
      color: 0xff4444,
    });

    this.headBox = this.makeHitbox(new THREE.SphereGeometry(0.135, 10, 8), hbMat, 'head');
    this.chestBox = this.makeHitbox(new THREE.BoxGeometry(0.42, 0.44, 0.28), hbMat, 'chest');
    this.stomachBox = this.makeHitbox(new THREE.BoxGeometry(0.38, 0.32, 0.26), hbMat, 'stomach');
    this.legsBox = this.makeHitbox(new THREE.BoxGeometry(0.40, 0.84, 0.28), hbMat, 'limbs');

    this.root.add(this.headBox, this.chestBox, this.stomachBox, this.legsBox);
    this.syncFallbackHitboxes();
  }

  private makeHitbox(geo: THREE.BufferGeometry, mat: THREE.Material, zone: HitZone): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.userData.hitZone = zone;
    m.userData.isOperatorHitbox = true;
    m.userData.surface = zone === 'head' ? 'head' : 'flesh';
    this.hitboxes.push(m);
    return m;
  }

  async load(assets: AssetManager, weaponGlbUrl?: string): Promise<void> {
    const { scene, animations } = await assets.cloneSkinnedGLTF(this.entry.glbUrl, {
      tint: this.entry.tint,
      roughnessFloor: 0.58,
    });

    // Clear previous container contents
    this.modelContainer.clear();
    this.modelContainer.add(scene);

    // Strip floating detached accessory meshes (e.g. soldier_tac.glb floating HeadphonesT above cap) BEFORE Box3 scaling
    const detachedAccessories: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        if (mats.some((m) => m && m.name && m.name.toLowerCase().includes('headphone'))) {
          detachedAccessories.push(obj);
        } else {
          // CS2-style "Boost Player Contrast": subtle cool-sky silhouette Fresnel rim + gentle dark-shadow lift
          // Keeps 100% realistic military grit while making heads & shoulders pop cleanly at 15-35m!
          const rimColor = this.entry.faction === 'OPFOR' ? 'vec3(0.36, 0.31, 0.25)' : 'vec3(0.24, 0.30, 0.35)';
          mats.forEach((m) => {
            if (m instanceof THREE.MeshStandardMaterial) {
              m.emissive.setHex(this.entry.faction === 'OPFOR' ? 0x1c1712 : 0x11171b);
              m.emissiveIntensity = 0.42;
              m.onBeforeCompile = (shader) => {
                shader.fragmentShader = shader.fragmentShader.replace(
                  '#include <dithering_fragment>',
                  `
                  float agyRim = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 2.1);
                  gl_FragColor.rgb += ${rimColor} * agyRim;
                  #include <dithering_fragment>
                  `,
                );
              };
              m.customProgramCacheKey = () => `operator_contrast_${this.entry.faction}`;
              m.needsUpdate = true;
            }
          });
        }
      }
    });
    for (const acc of detachedAccessories) {
      acc.parent?.remove(acc);
    }

    // Normalize scale & ground feet at y = 0 regardless of source GLB export units
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const rawH = Math.max(size.y, 0.05);
    const scale = (this.entry.targetHeight || 1.8) / rawH;
    scene.scale.multiplyScalar(scale);

    scene.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(scene);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= scaledBox.min.y;
    this.modelContainer.rotation.y = this.entry.rotationY || 0;

    // Locate standard Mixamo / humanoid bones & strip Sketchfab numeric suffixes (e.g. mixamorig:Hips_01 -> mixamorig:Hips)
    let hasMixamoBones = false;
    scene.traverse((obj) => {
      if (/^mixamorig:[a-z0-9]+_\d+$/i.test(obj.name)) {
        obj.name = obj.name.replace(/_\d+$/, '');
      }
      const n = obj.name.toLowerCase();
      if (n.startsWith('mixamorig:')) hasMixamoBones = true;
      if (!this.headBone && (n === 'mixamorig:head' || n === 'head' || n.endsWith(':head'))) {
        this.headBone = obj;
      } else if (!this.chestBone && (n.includes('spine2') || n.includes('upperchest') || n === 'chest')) {
        this.chestBone = obj;
      } else if (!this.hipsBone && (n.includes('hips') || n === 'pelvis')) {
        this.hipsBone = obj;
      } else if (!this.rightShoulderBone && (n === 'mixamorig:rightarm' || n === 'mixamorig:rightshoulder' || n.endsWith(':rightarm'))) {
        this.rightShoulderBone = obj;
      } else if (!this.rightHandBone && (n === 'mixamorig:righthand' || n === 'hand_r' || n === 'right_hand' || n.endsWith(':righthand'))) {
        this.rightHandBone = obj;
      } else if (!this.leftHandBone && (n === 'mixamorig:lefthand' || n === 'hand_l' || n === 'left_hand' || n.endsWith(':lefthand'))) {
        this.leftHandBone = obj;
      }
    });

    // If this realistic soldier has Mixamo bones but no embedded animation clips (e.g. soldier_tac.glb),
    // automatically borrow the 50 tactical Mixamo animations from soldier_bamen.glb!
    let animClips = animations;
    if (animClips.length === 0 && hasMixamoBones) {
      try {
        const donor = await assets.loadGLTF('./assets/models/operators/soldier_bamen.glb');
        // Strip root position tracks from donor clips so skeleton scale differences never teleport the mesh
        animClips = donor.animations.map((clip) => {
          const cloned = clip.clone();
          cloned.tracks = cloned.tracks.filter((tr) => !tr.name.endsWith('.position'));
          return cloned;
        });
      } catch {
        // Fallback to static pose
      }
    }

    // Bind animation mixer with flexible clip matching
    if (animClips.length > 0) {
      this.hasAnimations = true;
      this.mixer = new THREE.AnimationMixer(scene);
      const findClip = (candidates: string[]): THREE.AnimationClip | undefined => {
        for (const c of candidates) {
          const exact = animClips.find((a) => a.name.toLowerCase() === c);
          if (exact) return exact;
        }
        for (const c of candidates) {
          const partial = animClips.find((a) => a.name.toLowerCase().includes(c));
          if (partial) return partial;
        }
        return undefined;
      };

      const mapping: Record<OperatorAnimState, string[]> = {
        idle: ['aim_idle', 'ready_idle', 'idle'],
        walk: ['aim_walk', 'ready_walk', 'walk'],
        run: ['aim_run', 'ready_run', 'run', 'aim_sprint'],
        crouch_idle: ['aim_crouch_idle', 'ready_crouch_idle', 'crouch_idle'],
        crouch_walk: ['aim_crouch_walk', 'ready_crouch_walk', 'crouch_walk'],
        hit: ['hit'],
        death: ['death', 'downed'],
      };

      (Object.keys(mapping) as OperatorAnimState[]).forEach((state) => {
        const clip = findClip(mapping[state]) ?? (state === 'idle' ? animClips[0] : undefined);
        if (clip && this.mixer) {
          const act = this.mixer.clipAction(clip);
          if (state === 'death' || state === 'hit') {
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = state === 'death';
          }
          this.actions.set(state, act);
        }
      });

      this.playState('idle', true);
    }

    // Attach third-person rifle in root space (world-synced to right/left hands every frame!)
    if (weaponGlbUrl) {
      await this.attachWeapon(assets, weaponGlbUrl);
    }
  }

  private async attachWeapon(assets: AssetManager, url: string): Promise<void> {
    try {
      const gun = await assets.cloneStaticGLTF(url, { roughnessFloor: 0.4 });
      // IMPORTANT: Actually detach SpareMagazine BEFORE Box3.setFromObject(), because Box3 includes invisible children!
      const spareMags: THREE.Object3D[] = [];
      let primaryGripNode: THREE.Object3D | null = null;
      let foregripNode: THREE.Object3D | null = null;
      gun.traverse((obj) => {
        const lower = obj.name.toLowerCase();
        if (lower.includes('sparemag')) {
          spareMags.push(obj);
        } else if (lower === 'primarygrip') {
          primaryGripNode = obj;
        } else if (lower === 'foregrip') {
          foregripNode = obj;
        }
      });
      for (const sm of spareMags) {
        sm.parent?.remove(sm);
      }

      gun.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(gun);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const targetLen = 0.86;

      // Place local pivot right on the hand-grip line (between pistol grip & foregrip) so hands lock onto the rifle
      const gripOrigin = center.clone();
      if (primaryGripNode && foregripNode) {
        const pg = new THREE.Vector3();
        const fg = new THREE.Vector3();
        (primaryGripNode as THREE.Object3D).getWorldPosition(pg);
        (foregripNode as THREE.Object3D).getWorldPosition(fg);
        gripOrigin.copy(pg).lerp(fg, 0.5);
        gripOrigin.y += 0.05; // Raise slightly from palm bottom into the handguard/receiver axis
      } else {
        // Fallback for AK-47 / custom rifles: align underside of handguard/receiver so stock seats into shoulder & grip into right hand
        gripOrigin.y = box.max.y - size.y * 0.42;
        gripOrigin.z = center.z * 1.24;
      }

      // Inner mesh normalized so muzzle points along +Z (for THREE.Object3D.lookAt!)
      const inner = new THREE.Group();
      gun.position.sub(gripOrigin);
      if (size.x > size.z * 1.15) {
        inner.rotation.y = -Math.PI / 2; // +X muzzle -> +Z
      } else {
        inner.rotation.y = Math.PI; // -Z muzzle -> +Z
      }
      inner.scale.setScalar(targetLen / maxDim);
      inner.add(gun);

      const pivot = new THREE.Group();
      pivot.add(inner);
      pivot.position.set(0.14, 1.32, 0.34);
      this.root.add(pivot);
      this.heldWeapon = pivot;
    } catch {
      // Optional visual prop
    }
  }

  playState(state: OperatorAnimState, immediate = false): void {
    if (this.isDead && state !== 'death') return;
    if (this.currentAnim === state && !immediate && this.activeAction) return;

    this.currentAnim = state;
    this.isCrouching = state === 'crouch_idle' || state === 'crouch_walk';
    if (state === 'death') {
      this.isDead = true;
      this.setHitboxesEnabled(false);
    }

    const next = this.actions.get(state) ?? this.actions.get('idle');
    if (!next) return;

    if (immediate) {
      this.activeAction?.stop();
      next.reset().play();
    } else {
      next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
      if (this.activeAction && this.activeAction !== next) {
        this.activeAction.crossFadeTo(next, state === 'hit' ? 0.06 : 0.16, true);
      }
    }
    this.activeAction = next;
  }

  triggerHitFlinch(): void {
    this.hitFlinchTimer = 0.14;
    if (this.actions.has('hit') && !this.isDead) {
      const hitAct = this.actions.get('hit')!;
      hitAct.reset().setEffectiveWeight(0.65).play();
    }
  }

  resetAlive(): void {
    this.isDead = false;
    this.deathTilt = 0;
    this.hitFlinchTimer = 0;
    this.modelContainer.rotation.x = 0;
    this.modelContainer.position.y = 0;
    this.setHitboxesEnabled(true);
    this.playState('idle', true);
  }

  setHitboxesEnabled(enabled: boolean): void {
    for (const hb of this.hitboxes) {
      hb.userData.enabled = enabled;
    }
  }

  getHeadWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.headBox.getWorldPosition(out);
    return out;
  }

  getChestWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.chestBox.getWorldPosition(out);
    return out;
  }

  update(dt: number): void {
    if (this.mixer) {
      this.mixer.update(dt);
    }

    // Procedural fallback animation for static/unrigged custom uploaded .glb models
    if (!this.hasAnimations) {
      const targetY = this.isCrouching ? -0.38 : 0;
      this.modelContainer.position.y += (targetY - this.modelContainer.position.y) * Math.min(1, dt * 12);
      if (this.isDead) {
        this.deathTilt = Math.min(Math.PI / 2, this.deathTilt + dt * 6.5);
        this.modelContainer.rotation.x = -this.deathTilt;
      }
    }

    // Subtle visual hit flinch recoil
    if (this.hitFlinchTimer > 0) {
      this.hitFlinchTimer = Math.max(0, this.hitFlinchTimer - dt);
      const kick = Math.sin((this.hitFlinchTimer / 0.14) * Math.PI) * 0.12;
      this.modelContainer.rotation.x = this.isDead ? this.modelContainer.rotation.x : -kick;
    } else if (this.hasAnimations && !this.isDead) {
      this.modelContainer.rotation.x = 0;
    }

    // Keep anatomical hitboxes locked to live bones
    this.syncHitboxes();
  }

  private syncHitboxes(): void {
    this.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const tmp = new THREE.Vector3();

    if (this.headBone && this.chestBone && this.hipsBone) {
      this.headBone.getWorldPosition(tmp).applyMatrix4(invRoot);
      this.headBox.position.set(tmp.x, tmp.y + 0.08, tmp.z);

      this.chestBone.getWorldPosition(tmp).applyMatrix4(invRoot);
      this.chestBox.position.set(tmp.x, tmp.y + 0.06, tmp.z);

      this.hipsBone.getWorldPosition(tmp).applyMatrix4(invRoot);
      this.stomachBox.position.set(tmp.x, tmp.y + 0.08, tmp.z);
      this.legsBox.position.set(tmp.x, Math.max(0.42, tmp.y * 0.5), tmp.z);
    } else {
      this.syncFallbackHitboxes();
    }

    // Keep third-person rifle tightly gripped in both hands & tucked into shoulder
    if (this.heldWeapon) {
      this.heldWeapon.visible = !this.isDead;
      if (!this.isDead && this.rightHandBone && this.leftHandBone) {
        const rh = new THREE.Vector3();
        const lh = new THREE.Vector3();
        this.rightHandBone.getWorldPosition(rh).applyMatrix4(invRoot);
        this.leftHandBone.getWorldPosition(lh).applyMatrix4(invRoot);

        // Seat rifle grip midpoint directly between right trigger hand and left support hand
        const gripMid = rh.clone().lerp(lh, 0.46);
        this.heldWeapon.position.copy(gripMid);
        this.heldWeapon.position.y += 0.015;

        // Aim rifle directly from right hand through left hand so both palms wrap the rifle
        let aimDir = lh.clone().sub(rh);
        if (aimDir.lengthSq() < 0.01 && this.rightShoulderBone) {
          const rs = this.rightShoulderBone.getWorldPosition(new THREE.Vector3()).applyMatrix4(invRoot);
          aimDir = lh.clone().sub(rs);
        }
        aimDir.y *= 0.35; // Keep barrel cleanly level instead of pointing into sky/ground
        if (aimDir.lengthSq() > 0.002) {
          aimDir.normalize();
          const targetWorld = this.heldWeapon.position.clone().add(aimDir).applyMatrix4(this.root.matrixWorld);
          this.heldWeapon.lookAt(targetWorld);
        }
      } else if (!this.isDead) {
        this.heldWeapon.position.set(0.16, this.isCrouching ? 0.92 : 1.32, 0.34);
        this.heldWeapon.rotation.set(0, 0, 0);
      }
    }
  }

  private syncFallbackHitboxes(): void {
    const h = this.isCrouching ? 1.24 : 1.76;
    this.headBox.position.set(0, h - 0.14, 0);
    this.chestBox.position.set(0, h - 0.48, 0);
    this.stomachBox.position.set(0, h - 0.84, 0);
    this.legsBox.position.set(0, (h - 1.0) * 0.5, 0);
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    if (this.heldWeapon && this.heldWeapon.parent) {
      this.heldWeapon.parent.remove(this.heldWeapon);
    }
    this.root.clear();
  }
}
