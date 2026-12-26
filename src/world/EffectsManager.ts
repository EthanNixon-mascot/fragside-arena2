import * as THREE from 'three';
import type { SurfaceType } from '../core/AudioEngine';

interface Tracer {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  rotSpeed: THREE.Vector3;
}

const MAX_DECALS = 90;

export class EffectsManager {
  private readonly group = new THREE.Group();
  private readonly decals: THREE.Mesh[] = [];
  private decalCursor = 0;
  private readonly tracers: Tracer[] = [];
  private readonly particles: Particle[] = [];

  private readonly decalGeo = new THREE.PlaneGeometry(0.11, 0.11);
  private readonly concreteDecalMat: THREE.MeshBasicMaterial;
  private readonly metalDecalMat: THREE.MeshBasicMaterial;
  private readonly woodDecalMat: THREE.MeshBasicMaterial;
  private readonly bloodDecalMat: THREE.MeshBasicMaterial;

  private readonly sparkGeo = new THREE.BoxGeometry(0.025, 0.025, 0.07);
  private readonly dustGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  private readonly casingGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.028, 6);
  private readonly casingMat = new THREE.MeshStandardMaterial({
    color: 0xd4a644,
    metalness: 0.85,
    roughness: 0.25,
  });

  private readonly muzzleLight = new THREE.PointLight(0xffb85c, 0, 7.5, 2.0);
  private muzzleLightTimer = 0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'CombatEffects';
    scene.add(this.group);
    scene.add(this.muzzleLight);

    this.concreteDecalMat = new THREE.MeshBasicMaterial({
      map: this.createBulletHoleTexture('#141311', '#6e685e'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    this.metalDecalMat = new THREE.MeshBasicMaterial({
      map: this.createBulletHoleTexture('#090909', '#99a1a8'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    this.woodDecalMat = new THREE.MeshBasicMaterial({
      map: this.createBulletHoleTexture('#1f150c', '#6e4e2e'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    this.bloodDecalMat = new THREE.MeshBasicMaterial({
      map: this.createBulletHoleTexture('#520b0b', '#7d1515'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
  }

  private createBulletHoleTexture(core: string, rim: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 28);
    grad.addColorStop(0, core);
    grad.addColorStop(0.28, core);
    grad.addColorStop(0.55, rim);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    // Jagged chip cracks
    ctx.strokeStyle = core;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      ctx.beginPath();
      ctx.moveTo(32 + Math.cos(a) * 6, 32 + Math.sin(a) * 6);
      ctx.lineTo(32 + Math.cos(a) * 20, 32 + Math.sin(a) * 20);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  flashMuzzleLight(worldPos: THREE.Vector3, suppressed: boolean): void {
    this.muzzleLight.position.copy(worldPos);
    this.muzzleLight.intensity = suppressed ? 1.4 : 5.2;
    this.muzzleLightTimer = suppressed ? 0.03 : 0.055;
  }

  spawnTracer(start: THREE.Vector3, end: THREE.Vector3, isEnemy = false): void {
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len < 0.8) return;

    const visLen = Math.min(len * 0.72, 18);
    const geo = new THREE.CylinderGeometry(0.0045, 0.0045, visLen, 4);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: isEnemy ? 0xffae52 : 0xffe4a8,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const mid = start.clone().lerp(end, 0.55);
    mesh.position.copy(mid);
    mesh.lookAt(end);
    this.group.add(mesh);
    this.tracers.push({ mesh, life: 0.065, maxLife: 0.065 });
  }

  spawnImpact(point: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceType): void {
    // 1. Persistent bullet decal on solid world surfaces (essential for recoil pattern inspection!)
    if (surface !== 'flesh' && surface !== 'head') {
      const mat =
        surface === 'metal'
          ? this.metalDecalMat
          : surface === 'wood'
            ? this.woodDecalMat
            : this.concreteDecalMat;

      let decal: THREE.Mesh;
      if (this.decals.length < MAX_DECALS) {
        decal = new THREE.Mesh(this.decalGeo, mat);
        this.group.add(decal);
        this.decals.push(decal);
      } else {
        decal = this.decals[this.decalCursor % MAX_DECALS];
        decal.material = mat;
        this.decalCursor++;
      }
      decal.position.copy(point).addScaledVector(normal, 0.006);
      decal.lookAt(point.clone().add(normal));
      decal.rotateZ(Math.random() * Math.PI * 2);
      const s = 0.8 + Math.random() * 0.45;
      decal.scale.set(s, s, 1);
    }

    // 2. Surface-matched impact particles
    const isHit = surface === 'flesh' || surface === 'head';
    const isMetal = surface === 'metal';
    const count = isHit ? (surface === 'head' ? 10 : 6) : isMetal ? 7 : 6;
    const color =
      surface === 'head'
        ? 0xffcf5c
        : surface === 'flesh'
          ? 0x7a1212
          : isMetal
            ? 0xffc66b
            : surface === 'wood'
              ? 0x8a643d
              : 0xb3aa99;

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(isMetal || surface === 'head' ? this.sparkGeo : this.dustGeo, mat);
      mesh.position.copy(point).addScaledVector(normal, 0.04);

      const spread = new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        Math.random() * 1.4,
        (Math.random() - 0.5) * 2,
      );
      const vel = normal
        .clone()
        .multiplyScalar(isMetal ? 5.2 : 2.6)
        .add(spread.multiplyScalar(isMetal ? 2.4 : 1.5));

      const maxLife = isMetal ? 0.22 + Math.random() * 0.14 : 0.34 + Math.random() * 0.22;
      this.group.add(mesh);
      this.particles.push({
        mesh,
        vel,
        life: maxLife,
        maxLife,
        gravity: isMetal ? 11 : 6.5,
        rotSpeed: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
      });
    }
  }

  spawnShellCasing(worldPos: THREE.Vector3, rightDir: THREE.Vector3, upDir: THREE.Vector3): void {
    const mesh = new THREE.Mesh(this.casingGeo, this.casingMat);
    mesh.position.copy(worldPos);
    const vel = rightDir
      .clone()
      .multiplyScalar(1.6 + Math.random() * 0.7)
      .addScaledVector(upDir, 1.0 + Math.random() * 0.5);
    this.group.add(mesh);
    this.particles.push({
      mesh,
      vel,
      life: 0.75,
      maxLife: 0.75,
      gravity: 9.8,
      rotSpeed: new THREE.Vector3(18, 12, 22),
    });
  }

  clearDecals(): void {
    for (const d of this.decals) {
      this.group.remove(d);
    }
    this.decals.length = 0;
    this.decalCursor = 0;
  }

  update(dt: number): void {
    if (this.muzzleLightTimer > 0) {
      this.muzzleLightTimer -= dt;
      if (this.muzzleLightTimer <= 0) {
        this.muzzleLight.intensity = 0;
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.group.remove(t.mesh);
        t.mesh.geometry.dispose();
        (t.mesh.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (t.mesh.material as THREE.MeshBasicMaterial).opacity = (t.life / t.maxLife) * 0.75;
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.group.remove(p.mesh);
        if (p.mesh.material !== this.casingMat) {
          (p.mesh.material as THREE.Material).dispose();
        }
        this.particles.splice(i, 1);
      } else {
        p.vel.y -= p.gravity * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.mesh.position.y < 0.02) {
          p.mesh.position.y = 0.02;
          p.vel.y *= -0.35;
          p.vel.x *= 0.6;
          p.vel.z *= 0.6;
        }
        p.mesh.rotation.x += p.rotSpeed.x * dt;
        p.mesh.rotation.y += p.rotSpeed.y * dt;
        p.mesh.rotation.z += p.rotSpeed.z * dt;
        if (p.mesh.material !== this.casingMat) {
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, p.life / p.maxLife);
        }
      }
    }
  }
}
