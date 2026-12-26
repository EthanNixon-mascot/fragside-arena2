import * as THREE from 'three';
import type { InputState } from '../core/InputManager';
import type { CollisionWorld } from '../physics/CollisionWorld';

// Source / CS:GO movement constants converted cleanly to metric (1 meter ≈ 39.37 Hammer units; 250 u/s -> 6.35 m/s)
const UNITS_PER_METER = 39.37;
const GRAVITY = 20.4; // Crisp Source-style 800 u/s^2 gravity
const JUMP_SPEED = 7.65; // ~301 u/s Source jump impulse
const GROUND_ACCEL = 5.6;
const GROUND_FRICTION = 5.2;
const STOP_SPEED = 2.1; // ~80 u/s Source sv_stopspeed — crisp counter-strafing
const AIR_ACCEL = 12.0;
const AIR_WISH_CAP = 0.85;

export const STAND_EYE_HEIGHT = 1.64;
export const CROUCH_EYE_HEIGHT = 1.12;
const PLAYER_RADIUS = 0.32;
const STAND_HEIGHT = 1.80;
const CROUCH_HEIGHT = 1.32;

export class PlayerController {
  readonly position = new THREE.Vector3(0, 0, 18.5);
  readonly prevPosition = new THREE.Vector3(0, 0, 18.5);
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;

  grounded = true;
  crouching = false;
  walking = false;
  eyeHeight = STAND_EYE_HEIGHT;
  prevEyeHeight = STAND_EYE_HEIGHT;

  private footstepDist = 0;

  constructor(private readonly collisionWorld: CollisionWorld) {}

  teleport(pos: THREE.Vector3, yawRad: number): void {
    this.position.copy(pos);
    this.prevPosition.copy(pos);
    this.velocity.set(0, 0, 0);
    this.yaw = yawRad;
    this.pitch = 0;
    this.grounded = true;
    this.crouching = false;
    this.eyeHeight = STAND_EYE_HEIGHT;
    this.prevEyeHeight = STAND_EYE_HEIGHT;
  }

  applyLookDelta(dx: number, dy: number, sensitivity: number, zoomFactor = 1.0): void {
    // CS-style m_yaw = 0.022 deg per count
    const radPerCount = ((0.022 * Math.PI) / 180) * sensitivity * zoomFactor;
    this.yaw -= dx * radPerCount;
    this.pitch -= dy * radPerCount;
    const maxPitch = (88.5 * Math.PI) / 180;
    this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));
  }

  /** Horizontal speed in CS Hammer units/sec (0..250) */
  getHorizontalSpeedUnits(): number {
    return Math.hypot(this.velocity.x, this.velocity.z) * UNITS_PER_METER;
  }

  /** True when stationary or counter-strafed below CS accuracy threshold (< 52 u/s) */
  isCounterStrafed(): boolean {
    return this.grounded && this.getHorizontalSpeedUnits() < 52;
  }

  getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
  }

  /** Sub-tick interpolated camera eye position for stutter-free 60Hz–500Hz rendering */
  getInterpolatedEyePosition(alpha: number, out = new THREE.Vector3()): THREE.Vector3 {
    const t = Math.max(0, Math.min(1, alpha));
    const ix = this.prevPosition.x + (this.position.x - this.prevPosition.x) * t;
    const iy = this.prevPosition.y + (this.position.y - this.prevPosition.y) * t;
    const iz = this.prevPosition.z + (this.position.z - this.prevPosition.z) * t;
    const ieye = this.prevEyeHeight + (this.eyeHeight - this.prevEyeHeight) * t;
    return out.set(ix, iy + ieye, iz);
  }

  /**
   * Fixed 128-tick Source-style movement step.
   * Returns true if a footstep sound should be emitted on this tick.
   */
  step(
    dt: number,
    input: InputState,
    jumpPressed: boolean,
    weaponMaxSpeedUnits: number,
    frozen: boolean,
  ): boolean {
    this.prevPosition.copy(this.position);
    this.prevEyeHeight = this.eyeHeight;

    this.crouching = input.crouch;
    this.walking = input.walk && !this.crouching;

    const targetEye = this.crouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
    this.eyeHeight += (targetEye - this.eyeHeight) * Math.min(1, dt * 15);

    if (frozen) {
      this.velocity.set(0, 0, 0);
      return false;
    }

    // Compute weapon-adjusted max speed (m/s)
    let maxSpeed = weaponMaxSpeedUnits / UNITS_PER_METER;
    if (this.crouching) maxSpeed *= 0.36;
    else if (this.walking) maxSpeed *= 0.52;

    // Wish direction from WASD in horizontal XZ plane
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const wishDir = new THREE.Vector3();
    if (input.forward) wishDir.add(forward);
    if (input.backward) wishDir.sub(forward);
    if (input.right) wishDir.add(right);
    if (input.left) wishDir.sub(right);
    const hasWish = wishDir.lengthSq() > 0.0001;
    if (hasWish) wishDir.normalize();

    if (this.grounded) {
      this.applyFriction(dt);

      if (hasWish) {
        // Extra counter-strafe braking impulse when pressing opposite to current travel
        const dot = this.velocity.x * wishDir.x + this.velocity.z * wishDir.z;
        const accelBoost = dot < -0.25 ? 1.85 : 1.0;
        this.accelerate(wishDir, maxSpeed, GROUND_ACCEL * accelBoost, dt);
      }

      if (jumpPressed) {
        this.velocity.y = JUMP_SPEED;
        this.grounded = false;
      } else {
        this.velocity.y = 0;
      }
    } else {
      if (hasWish) {
        this.airAccelerate(wishDir, maxSpeed, AIR_ACCEL, dt);
      }
      this.velocity.y -= GRAVITY * dt;
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;

    const height = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
    const res = this.collisionWorld.movePlayer(
      this.position,
      this.velocity,
      dt,
      PLAYER_RADIUS,
      height,
      0.46,
    );

    if (res.hitCeiling && this.velocity.y > 0) this.velocity.y = 0;

    this.grounded = res.grounded;
    if (this.grounded && this.velocity.y < 0) {
      this.velocity.y = 0;
    }

    if (this.position.y < -2) {
      this.position.y = 0;
      this.velocity.y = 0;
    }

    // Footsteps (silent when Shift-walking or crouched, just like CS)
    let emitFootstep = false;
    if (this.grounded && !this.walking && !this.crouching) {
      const movedDist = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
      this.footstepDist += movedDist;
      if (this.footstepDist > 1.85) {
        this.footstepDist = 0;
        emitFootstep = true;
      }
    } else {
      this.footstepDist = 0;
    }

    return emitFootstep;
  }

  private applyFriction(dt: number): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (speed < 0.02) {
      this.velocity.x = 0;
      this.velocity.z = 0;
      return;
    }
    const control = speed < STOP_SPEED ? STOP_SPEED : speed;
    const drop = control * GROUND_FRICTION * dt;
    const newSpeed = Math.max(0, speed - drop) / speed;
    this.velocity.x *= newSpeed;
    this.velocity.z *= newSpeed;
  }

  private accelerate(wishDir: THREE.Vector3, wishSpeed: number, accel: number, dt: number): void {
    const currentSpeed = this.velocity.x * wishDir.x + this.velocity.z * wishDir.z;
    const addSpeed = wishSpeed - currentSpeed;
    if (addSpeed <= 0) return;
    const accelSpeed = Math.min(accel * dt * wishSpeed, addSpeed);
    this.velocity.x += accelSpeed * wishDir.x;
    this.velocity.z += accelSpeed * wishDir.z;
  }

  private airAccelerate(wishDir: THREE.Vector3, wishSpeed: number, accel: number, dt: number): void {
    const cappedWish = Math.min(wishSpeed, AIR_WISH_CAP);
    const currentSpeed = this.velocity.x * wishDir.x + this.velocity.z * wishDir.z;
    const addSpeed = cappedWish - currentSpeed;
    if (addSpeed <= 0) return;
    const accelSpeed = Math.min(accel * wishSpeed * dt, addSpeed);
    this.velocity.x += accelSpeed * wishDir.x;
    this.velocity.z += accelSpeed * wishDir.z;
  }
}
