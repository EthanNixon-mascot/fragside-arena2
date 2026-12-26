import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import type { OperatorEntry } from './OperatorRegistry';
import { OperatorRig, type OperatorAnimState } from './OperatorRig';

/**
 * Interactive 3D turntable viewport rendered directly inside the CS-style Operator Select menu.
 * Lets the player inspect SEAL / OPFOR models or custom-uploaded .glb files in real time.
 */
export class OperatorPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly turntable = new THREE.Group();

  private currentRig: OperatorRig | null = null;
  private active = false;
  private rafId = 0;
  private lastTime = 0;
  private dragging = false;
  private lastMouseX = 0;
  private userYaw = 0.35;
  private autoRotate = true;
  private previewPose: OperatorAnimState = 'idle';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly assets: AssetManager,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 1.16, 3.55);
    this.camera.lookAt(0, 0.96, 0);

    // Dramatic SOCOM tactical briefing room lighting (front key + soft fill + cool rim)
    const hemi = new THREE.HemisphereLight(0xc2d0db, 0x5c5342, 1.25);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe6c2, 2.8);
    key.position.set(2.2, 3.6, 4.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    this.scene.add(key);

    const frontFill = new THREE.DirectionalLight(0xd2dde6, 1.15);
    frontFill.position.set(-2.4, 2.2, 3.8);
    this.scene.add(frontFill);

    const rim = new THREE.DirectionalLight(0x7ca2bd, 1.45);
    rim.position.set(-3.0, 2.8, -2.8);
    this.scene.add(rim);

    // Tactical steel-concrete pedestal disk
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.05, 0.1, 36);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x2c3029,
      roughness: 0.78,
      metalness: 0.35,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.05;
    base.receiveShadow = true;
    this.turntable.add(base);

    const ringGeo = new THREE.RingGeometry(0.86, 0.91, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xb69554, transparent: true, opacity: 0.65 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.004;
    this.turntable.add(ring);

    this.scene.add(this.turntable);
    this.bindPointerDrag();
  }

  private bindPointerDrag(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.autoRotate = false;
      this.lastMouseX = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastMouseX;
      this.lastMouseX = e.clientX;
      this.userYaw += dx * 0.012;
    });
    this.canvas.addEventListener('pointerup', () => {
      this.dragging = false;
    });
  }

  async showOperator(entry: OperatorEntry): Promise<void> {
    if (this.currentRig) {
      this.turntable.remove(this.currentRig.root);
      this.currentRig.dispose();
      this.currentRig = null;
    }

    const rig = new OperatorRig(entry);
    const weaponUrl =
      entry.faction === 'OPFOR'
        ? './assets/models/weapons/world_ak47.glb'
        : './assets/models/weapons/world_m4a1.glb';

    await rig.load(this.assets, weaponUrl);
    rig.playState(this.previewPose, true);
    this.turntable.add(rig.root);
    this.currentRig = rig;
    this.autoRotate = true;
  }

  setPose(pose: OperatorAnimState): void {
    this.previewPose = pose;
    this.currentRig?.playState(pose);
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.lastTime = performance.now();
    this.resize();
    const tick = (now: number) => {
      if (!this.active) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      this.resize();
      if (this.autoRotate && !this.dragging) {
        this.userYaw += dt * 0.42;
      }
      this.turntable.rotation.y = this.userYaw;
      this.currentRig?.update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.active = false;
    cancelAnimationFrame(this.rafId);
  }

  dispose(): void {
    this.stop();
    if (this.currentRig) {
      this.turntable.remove(this.currentRig.root);
      this.currentRig.dispose();
      this.currentRig = null;
    }
    this.renderer.dispose();
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }
}
