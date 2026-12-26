import * as THREE from 'three';

export interface BoxCollider {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  rotY: number;
  cos: number; // Math.cos(rotY)
  sin: number; // Math.sin(rotY)
}

export interface MoveResult {
  grounded: boolean;
  hitCeiling: boolean;
  hitWall: boolean;
}

export interface SolidRayHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/**
 * Zero-dependency, deterministic 3D swept cylinder-vs-OBB collision solver.
 * Uses Three.js-exact Y-rotation transforms and authentic Quake/Source ClipVelocity
 * wall-sliding so grazing walls, corners, and angled barriers preserves tangential momentum.
 */
export class CollisionWorld {
  private readonly boxes: BoxCollider[] = [];

  addBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0): void {
    this.boxes.push({
      cx,
      cy,
      cz,
      hx,
      hy,
      hz,
      rotY,
      cos: Math.cos(rotY),
      sin: Math.sin(rotY),
    });
  }

  /**
   * Moves a vertical cylinder of (radius, height) whose feet are at `pos`.
   * Applies sub-stepped horizontal movement with true surface-normal wall-sliding,
   * Source-style auto-step, and vertical floor/ceiling resolution.
   * Mutates `pos` and clips inward wall-normal components of `vel`.
   */
  movePlayer(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    dt: number,
    radius: number,
    height: number,
    stepHeight = 0.46,
  ): MoveResult {
    // 1. Horizontal movement with sub-stepping & continuous surface-normal sliding
    const horizDist = Math.hypot(vel.x * dt, vel.z * dt);
    const steps = Math.max(1, Math.min(8, Math.ceil(horizDist / 0.12)));
    const stepDt = dt / steps;
    let hitWall = false;

    for (let s = 0; s < steps; s++) {
      pos.x += vel.x * stepDt;
      pos.z += vel.z * stepDt;
      if (this.resolveHorizontalAndSlide(pos, vel, radius, height, stepHeight)) {
        hitWall = true;
      }
    }

    // 2. Vertical movement & ground snapping
    const prevY = pos.y;
    pos.y += vel.y * dt;

    let grounded = false;
    let hitCeiling = false;

    // Base arena floor at y = 0
    if (pos.y <= 0) {
      pos.y = 0;
      grounded = true;
    }

    for (const b of this.boxes) {
      if (!this.overlapsXZ(pos.x, pos.z, radius * 0.94, b)) continue;
      const boxTop = b.cy + b.hy;
      const boxBottom = b.cy - b.hy;

      // Landing on top of box
      if (vel.y <= 0 && prevY >= boxTop - 0.12 && pos.y <= boxTop) {
        pos.y = boxTop;
        grounded = true;
      } else if (vel.y > 0 && prevY + height <= boxBottom + 0.12 && pos.y + height > boxBottom) {
        // Head bonk on ceiling
        pos.y = boxBottom - height;
        hitCeiling = true;
      }
    }

    // Gentle snap-down onto surfaces just underneath feet when walking off tiny ledges
    if (!grounded && vel.y <= 0) {
      let bestFloor = -Infinity;
      for (const b of this.boxes) {
        if (!this.overlapsXZ(pos.x, pos.z, radius * 0.94, b)) continue;
        const boxTop = b.cy + b.hy;
        if (boxTop <= pos.y && pos.y - boxTop <= 0.14 && boxTop > bestFloor) {
          bestFloor = boxTop;
        }
      }
      if (bestFloor > -Infinity) {
        pos.y = bestFloor;
        grounded = true;
      }
    }

    return { grounded, hitCeiling, hitWall };
  }

  private resolveHorizontalAndSlide(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    radius: number,
    height: number,
    stepHeight: number,
  ): boolean {
    let collided = false;
    const hitNormals: Array<{ nx: number; nz: number }> = [];

    // Three solver iterations resolve inside corners cleanly without sticking or jitter
    for (let iter = 0; iter < 3; iter++) {
      let anyHitThisPass = false;

      for (const b of this.boxes) {
        const boxTop = b.cy + b.hy;
        const boxBottom = b.cy - b.hy;

        // Vertical overlap check (skip boxes cleanly above head or below feet)
        if (pos.y + height <= boxBottom + 0.02 || pos.y >= boxTop - 0.02) continue;

        // Transform world offset into box-local XZ space (inverse of Three.js rotation.y = rotY):
        // Three.js forward: wx = lx*cos + lz*sin, wz = -lx*sin + lz*cos
        // Inverse:          lx = dx*cos - dz*sin, lz =  dx*sin + dz*cos
        const dx = pos.x - b.cx;
        const dz = pos.z - b.cz;
        const lx = dx * b.cos - dz * b.sin;
        const lz = dx * b.sin + dz * b.cos;

        // Closest point on box AABB in local XZ
        const clx = Math.max(-b.hx, Math.min(b.hx, lx));
        const clz = Math.max(-b.hz, Math.min(b.hz, lz));

        const diffX = lx - clx;
        const diffZ = lz - clz;
        const distSq = diffX * diffX + diffZ * diffZ;
        if (distSq >= radius * radius) continue;

        // Source-style auto-step if obstacle top is within stepHeight and headroom is clear
        const climb = boxTop - pos.y;
        if (
          climb > 0 &&
          climb <= stepHeight &&
          this.hasHeadroomAt(pos.x, boxTop, pos.z, radius * 0.88, height, b)
        ) {
          pos.y = boxTop;
          continue;
        }

        // Compute outward normal & penetration depth in local space
        let nLX = 0;
        let nLZ = 0;
        let pen = 0;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          pen = radius - dist;
          nLX = diffX / dist;
          nLZ = diffZ / dist;
        } else {
          // Center inside box: push out along shallowest axis
          const penX = b.hx - Math.abs(lx) + radius;
          const penZ = b.hz - Math.abs(lz) + radius;
          if (penX < penZ) {
            nLX = lx >= 0 ? 1 : -1;
            pen = penX;
          } else {
            nLZ = lz >= 0 ? 1 : -1;
            pen = penZ;
          }
        }

        // Rotate outward normal back to world XZ (forward Three.js rotation.y = rotY)
        const nWX = nLX * b.cos + nLZ * b.sin;
        const nWZ = -nLX * b.sin + nLZ * b.cos;

        // Push position cleanly out of penetration
        pos.x += nWX * (pen + 1e-4);
        pos.z += nWZ * (pen + 1e-4);

        hitNormals.push({ nx: nWX, nz: nWZ });
        collided = true;
        anyHitThisPass = true;
      }

      if (!anyHitThisPass) break;
    }

    // Quake/Source ClipVelocity: remove ONLY velocity component pointing INTO each hit wall normal,
    // preserving 100% of tangential speed so you glide smoothly along walls, corners, and angled props!
    if (hitNormals.length > 0) {
      for (const { nx, nz } of hitNormals) {
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= vn * nx;
          vel.z -= vn * nz;
        }
      }
    }

    return collided;
  }

  private hasHeadroomAt(
    x: number,
    footY: number,
    z: number,
    radius: number,
    height: number,
    ignoreBox: BoxCollider,
  ): boolean {
    for (const b of this.boxes) {
      if (b === ignoreBox) continue;
      const boxTop = b.cy + b.hy;
      const boxBottom = b.cy - b.hy;
      if (footY + height <= boxBottom + 0.02 || footY >= boxTop - 0.02) continue;
      if (this.overlapsXZ(x, z, radius, b)) return false;
    }
    return true;
  }

  private overlapsXZ(x: number, z: number, radius: number, b: BoxCollider): boolean {
    const dx = x - b.cx;
    const dz = z - b.cz;
    const lx = dx * b.cos - dz * b.sin;
    const lz = dx * b.sin + dz * b.cos;
    const clx = Math.max(-b.hx, Math.min(b.hx, lx));
    const clz = Math.max(-b.hz, Math.min(b.hz, lz));
    const ex = lx - clx;
    const ez = lz - clz;
    return ex * ex + ez * ez < radius * radius;
  }

  /**
   * Analytic ray-vs-OBB intersection against all solid map colliders.
   * Immune to Three.js single-sided back-face culling (returns distance 0 if origin is inside a solid box).
   */
  raycastSolid(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): SolidRayHit | null {
    let bestT = maxDist;
    let bestHitBox: BoxCollider | null = null;
    let bestNormalLocalX = 0;
    let bestNormalLocalY = 0;
    let bestNormalLocalZ = 0;

    for (const b of this.boxes) {
      // Transform ray origin & direction into box-local space (inverse Three.js rotation.y = rotY)
      const ox = origin.x - b.cx;
      const oy = origin.y - b.cy;
      const oz = origin.z - b.cz;
      const lox = ox * b.cos - oz * b.sin;
      const loy = oy;
      const loz = ox * b.sin + oz * b.cos;

      const ldx = dir.x * b.cos - dir.z * b.sin;
      const ldy = dir.y;
      const ldz = dir.x * b.sin + dir.z * b.cos;

      // Immediate block if ray starts inside the solid box
      if (Math.abs(lox) <= b.hx && Math.abs(loy) <= b.hy && Math.abs(loz) <= b.hz) {
        return {
          distance: 0,
          point: origin.clone(),
          normal: dir.clone().negate(),
        };
      }

      let tMin = 0;
      let tMax = bestT;
      let hitNX = 0;
      let hitNY = 0;
      let hitNZ = 0;

      // X slab
      if (Math.abs(ldx) < 1e-8) {
        if (lox < -b.hx || lox > b.hx) continue;
      } else {
        const inv = 1 / ldx;
        let t1 = (-b.hx - lox) * inv;
        let t2 = (b.hx - lox) * inv;
        let nx = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          nx = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          hitNX = nx;
          hitNY = 0;
          hitNZ = 0;
        }
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      // Y slab
      if (Math.abs(ldy) < 1e-8) {
        if (loy < -b.hy || loy > b.hy) continue;
      } else {
        const inv = 1 / ldy;
        let t1 = (-b.hy - loy) * inv;
        let t2 = (b.hy - loy) * inv;
        let ny = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          ny = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          hitNX = 0;
          hitNY = ny;
          hitNZ = 0;
        }
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      // Z slab
      if (Math.abs(ldz) < 1e-8) {
        if (loz < -b.hz || loz > b.hz) continue;
      } else {
        const inv = 1 / ldz;
        let t1 = (-b.hz - loz) * inv;
        let t2 = (b.hz - loz) * inv;
        let nz = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          nz = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          hitNX = 0;
          hitNY = 0;
          hitNZ = nz;
        }
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }

      if (tMin >= 0 && tMin < bestT) {
        bestT = tMin;
        bestHitBox = b;
        bestNormalLocalX = hitNX;
        bestNormalLocalY = hitNY;
        bestNormalLocalZ = hitNZ;
      }
    }

    if (!bestHitBox) return null;

    // Rotate hit normal back to world space
    const wx = bestNormalLocalX * bestHitBox.cos + bestNormalLocalZ * bestHitBox.sin;
    const wy = bestNormalLocalY;
    const wz = -bestNormalLocalX * bestHitBox.sin + bestNormalLocalZ * bestHitBox.cos;

    return {
      distance: bestT,
      point: new THREE.Vector3(
        origin.x + dir.x * bestT,
        origin.y + dir.y * bestT,
        origin.z + dir.z * bestT,
      ),
      normal: new THREE.Vector3(wx, wy, wz).normalize(),
    };
  }
}
