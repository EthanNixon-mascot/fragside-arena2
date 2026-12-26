import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import { WEAPON_DEFS, WEAPON_ORDER, type WeaponId } from './WeaponDefs';

export class ViewModel {
  readonly root = new THREE.Group();
  private readonly weaponHolder = new THREE.Group();
  private readonly models = new Map<WeaponId, THREE.Object3D>();
  private readonly muzzleNodes = new Map<WeaponId, THREE.Object3D>();
  private readonly muzzleOffsets = new Map<WeaponId, THREE.Vector3>();
  private readonly flashSprite: THREE.Mesh;

  private currentId: WeaponId = 'm4a1';
  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private recoilKickRoll = 0;
  private bobPhase = 0;
  private swayX = 0;
  private swayY = 0;
  private reloadAnim = 0;
  private drawAnim = 0;
  private inspectTimer = 0;
  private flashTimer = 0;
  private scopedHidden = false;

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.root.name = 'FirstPersonViewModel';
    this.root.add(this.weaponHolder);
    this.camera.add(this.root);

    // Muzzle flash quad attached in viewmodel space
    const flashGeo = new THREE.PlaneGeometry(0.16, 0.16);
    const flashMat = new THREE.MeshBasicMaterial({
      map: this.createMuzzleFlashTexture(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flashSprite = new THREE.Mesh(flashGeo, flashMat);
    this.flashSprite.visible = false;
    this.weaponHolder.add(this.flashSprite);
  }

  private createMuzzleFlashTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const cx = 64;
    const cy = 64;
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 56);
    grad.addColorStop(0, 'rgba(255, 250, 210, 1)');
    grad.addColorStop(0.32, 'rgba(255, 190, 90, 0.85)');
    grad.addColorStop(0.7, 'rgba(255, 110, 30, 0.25)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    ctx.fillStyle = 'rgba(255, 240, 185, 0.9)';
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((i * Math.PI) / 4);
      ctx.fillRect(-3, -54, 6, 108);
      ctx.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  async loadAll(assets: AssetManager): Promise<void> {
    await Promise.all(
      WEAPON_ORDER.map(async (id) => {
        const def = WEAPON_DEFS[id];
        try {
          const { scene: rig } = await assets.cloneSkinnedGLTF(def.glbUrl, {
            tint: '#ebe8e0',
            roughnessFloor: 0.34,
          });

          const wrapper = new THREE.Group();
          wrapper.scale.setScalar(def.targetLength);
          wrapper.rotation.y = def.modelYawFix;
          wrapper.add(rig);

          let muzzleNode: THREE.Object3D | null = null;
          rig.traverse((obj) => {
            const n = obj.name.toLowerCase();
            if (n.includes('sparemag')) {
              obj.visible = false;
            }
            if (!muzzleNode && (n === 'muzzlesocket' || n === 'muzzledevicetip' || n.includes('muzzle'))) {
              muzzleNode = obj;
            }

            // Fix thumb clipping through handguards / receiver / pistol slide across all 4 FP rigs
            // Note: Three.js GLTFLoader sanitizes '.' out of bone names (e.g. 'Bone_L.020' -> 'Bone_L020')
            const boneKey = obj.name.replace(/\./g, '');
            if (boneKey === 'IK_Hand_Cntrl_L') {
              if (id === 'p226') {
                obj.position.x -= 0.018;
                obj.position.y -= 0.024;
              } else if (id === 'ak47') {
                obj.position.x -= 0.014;
                obj.position.y -= 0.014;
              } else {
                obj.position.x -= 0.012;
                obj.position.y -= 0.012;
              }
            } else if (boneKey === 'Bone_L020') {
              // Tuck left thumb cleanly flush along the left side of the handguard (no clipping, no splay)
              if (id === 'm4a1') {
                obj.rotateX(0.88);
                obj.rotateZ(-0.08);
              } else if (id === 'p226') {
                obj.rotateX(0.55);
                obj.rotateZ(-0.32);
              } else {
                obj.rotateX(0.72);
                obj.rotateZ(-0.42);
              }
            } else if (boneKey === 'Bone_L021') {
              obj.rotateX(id === 'm4a1' ? 0.42 : 0.32);
              obj.rotateZ(id === 'm4a1' ? 0.08 : -0.18);
            } else if (boneKey === 'Bone_L022') {
              obj.rotateX(0.24);
            } else if (boneKey === 'Bone_R020' && id === 'p226') {
              obj.rotateX(0.35);
              obj.rotateZ(0.25);
            }

            if (obj instanceof THREE.Mesh) {
              obj.castShadow = false;
              obj.receiveShadow = true;
              obj.frustumCulled = false;
              obj.renderOrder = 2;

              // Shade FPArms with gritty matte dark tactical glove/sleeve finish instead of bright white
              const meshName = obj.name.toLowerCase();
              const isArm =
                meshName.includes('arm') ||
                meshName.includes('hand') ||
                meshName.includes('glove') ||
                meshName.includes('sleeve');
              if (isArm) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((m) => {
                  if (m instanceof THREE.MeshStandardMaterial) {
                    const mn = m.name.toLowerCase();
                    if (mn.includes('glove') || mn.includes('hand')) {
                      m.color.setHex(0x282b27);
                    } else if (mn.includes('skin')) {
                      m.color.setHex(0x8c6d56);
                    } else {
                      m.color.setHex(0x3a4233);
                    }
                    m.roughness = 0.88;
                    m.metalness = 0.04;
                    m.needsUpdate = true;
                  }
                });
              }
            }
          });

          // Attach matte dark suppressor cylinder at M4A1 muzzle socket
          if (id === 'm4a1') {
            const supGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.22, 12);
            supGeo.rotateX(Math.PI / 2);
            const supMat = new THREE.MeshStandardMaterial({
              color: 0x252724,
              roughness: 0.52,
              metalness: 0.68,
            });
            const sup = new THREE.Mesh(supGeo, supMat);
            sup.name = 'Suppressor';
            sup.castShadow = false;
            if (muzzleNode) {
              (muzzleNode as THREE.Object3D).add(sup);
              sup.position.set(0, 0, -0.10);
            } else {
              sup.position.set(0, 0.11, -0.92);
              rig.add(sup);
            }
          }

          wrapper.visible = id === this.currentId;
          this.weaponHolder.add(wrapper);
          this.models.set(id, wrapper);
          if (muzzleNode) {
            this.muzzleNodes.set(id, muzzleNode);
          }
          this.muzzleOffsets.set(id, new THREE.Vector3(0, 0.05, -0.52));
        } catch (err) {
          console.warn(`[ViewModel] Failed to load ${id}:`, err);
        }
      }),
    );

    this.equip(this.currentId, false);
  }

  equip(id: WeaponId, playDrawAnim = true): void {
    this.currentId = id;
    this.models.forEach((m, key) => {
      m.visible = key === id;
    });
    if (playDrawAnim) {
      this.drawAnim = 1.0;
    }
    this.inspectTimer = 0;
  }

  setSuppressorVisible(visible: boolean): void {
    const m4 = this.models.get('m4a1');
    const sup = m4?.getObjectByName('Suppressor');
    if (sup) sup.visible = visible;
  }

  setScoped(scoped: boolean): void {
    this.scopedHidden = scoped;
    this.root.visible = !scoped;
  }

  triggerFire(kickStrength: number, suppressed: boolean): void {
    this.recoilKickZ = Math.min(0.10, this.recoilKickZ + 0.04 * kickStrength);
    this.recoilKickPitch = Math.min(0.22, this.recoilKickPitch + 0.08 * kickStrength);
    this.recoilKickRoll = (Math.random() - 0.5) * 0.05 * kickStrength;
    this.inspectTimer = 0;

    if (!this.scopedHidden) {
      const worldMuzzle = this.getMuzzleWorldPosition();
      const localMuzzle = this.weaponHolder.worldToLocal(worldMuzzle.clone());
      this.flashSprite.position.copy(localMuzzle);
      this.flashSprite.rotation.z = Math.random() * Math.PI * 2;
      const scale = suppressed ? 0.40 : 1.0 + Math.random() * 0.35;
      this.flashSprite.scale.set(scale, scale, 1);
      this.flashSprite.visible = true;
      (this.flashSprite.material as THREE.MeshBasicMaterial).opacity = suppressed ? 0.32 : 0.92;
      this.flashTimer = suppressed ? 0.025 : 0.045;
    }
  }

  triggerInspect(): void {
    this.inspectTimer = 1.65;
  }

  getMuzzleWorldPosition(): THREE.Vector3 {
    const node = this.muzzleNodes.get(this.currentId);
    if (node) {
      node.updateWorldMatrix(true, false);
      const out = new THREE.Vector3();
      node.getWorldPosition(out);
      return out;
    }
    const mOff = this.muzzleOffsets.get(this.currentId) ?? new THREE.Vector3(0, 0.05, -0.52);
    const v = mOff.clone();
    this.weaponHolder.localToWorld(v);
    return v;
  }

  getEjectionWorldPosition(): THREE.Vector3 {
    const v = new THREE.Vector3(0.04, 0.02, -0.08);
    this.weaponHolder.localToWorld(v);
    return v;
  }

  update(
    dt: number,
    moveSpeedRatio: number,
    grounded: boolean,
    mouseDX: number,
    mouseDY: number,
    reloadProgress: number,
  ): void {
    const def = WEAPON_DEFS[this.currentId];

    // Smooth decay of recoil kick
    const decay = Math.exp(-15 * dt);
    this.recoilKickZ *= decay;
    this.recoilKickPitch *= decay;
    this.recoilKickRoll *= decay;

    // Draw animation decay
    if (this.drawAnim > 0) {
      this.drawAnim = Math.max(0, this.drawAnim - dt * 2.8);
    }

    // Reload dip curve (smooth bell curve)
    const targetReload = reloadProgress > 0 ? Math.sin(reloadProgress * Math.PI) : 0;
    this.reloadAnim += (targetReload - this.reloadAnim) * Math.min(1, dt * 14);

    // Inspect weapon tilt
    if (this.inspectTimer > 0) {
      this.inspectTimer = Math.max(0, this.inspectTimer - dt);
    }
    const inspectWeight = this.inspectTimer > 0 ? Math.sin(Math.min(1, this.inspectTimer / 1.65) * Math.PI) : 0;

    // Subtle mouse sway (CS:S / CS:GO damped lag)
    const targetSwayX = Math.max(-0.025, Math.min(0.025, -mouseDX * 0.00028));
    const targetSwayY = Math.max(-0.02, Math.min(0.02, mouseDY * 0.00024));
    this.swayX += (targetSwayX - this.swayX) * Math.min(1, dt * 12);
    this.swayY += (targetSwayY - this.swayY) * Math.min(1, dt * 12);

    // Walk figure-8 bob
    if (grounded && moveSpeedRatio > 0.05) {
      this.bobPhase += dt * (7.5 + moveSpeedRatio * 3.5);
    } else {
      this.bobPhase += dt * 1.4; // subtle breathing sway
    }
    const bobAmp = grounded ? moveSpeedRatio * 0.011 : 0.002;
    const bobX = Math.cos(this.bobPhase) * bobAmp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * bobAmp * 0.9 + Math.sin(this.bobPhase * 0.5) * 0.0018;

    const [hx, hy, hz] = def.hipOffset;
    const [rx, ry, rz] = def.hipRot;

    this.weaponHolder.position.set(
      hx + this.swayX + bobX - inspectWeight * 0.06,
      hy + this.swayY - bobY - this.drawAnim * 0.22 - this.reloadAnim * 0.14 + inspectWeight * 0.03,
      hz + this.recoilKickZ + this.reloadAnim * 0.05,
    );

    this.weaponHolder.rotation.set(
      rx + this.recoilKickPitch - this.drawAnim * 0.55 - this.reloadAnim * 0.35 + inspectWeight * 0.12,
      ry + this.swayX * 0.8 + this.reloadAnim * 0.32 + inspectWeight * 0.58,
      rz + this.recoilKickRoll + this.reloadAnim * 0.42 - inspectWeight * 0.34,
    );

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.flashSprite.visible = false;
      }
    }
  }
}
