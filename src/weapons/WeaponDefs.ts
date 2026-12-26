export type WeaponId = 'm4a1' | 'ak47' | 'awm' | 'p226';

export interface RecoilPoint {
  /** Cumulative upward pitch in degrees */
  pitch: number;
  /** Cumulative horizontal yaw in degrees (+left / -right) */
  yaw: number;
}

export interface WeaponDef {
  id: WeaponId;
  slot: number;
  name: string;
  shortName: string;
  role: string;
  glbUrl: string;
  /** Real-world target length in meters for viewmodel normalization */
  targetLength: number;
  /** Orientation adjustment after auto-aligning long axis along -Z */
  modelYawFix: number;
  hipOffset: [number, number, number];
  hipRot: [number, number, number];
  automatic: boolean;
  rpm: number;
  magSize: number;
  reserveAmmo: number;
  reloadTime: number;
  drawTime: number;
  damageBody: number;
  headMultiplier: number;
  stomachMultiplier: number;
  limbMultiplier: number;
  /** Max movement speed in Source units/sec (250 = knife, 225 = M4, 215 = AK, 200 = AWP) */
  moveSpeedUnits: number;
  /** Standing first-shot spread in degrees (near-zero for aim-over-RNG!) */
  standingSpreadDeg: number;
  crouchSpreadDeg: number;
  /** Spread added at full run speed (degrees) — counter-strafing drops this to 0 */
  moveSpreadDeg: number;
  airSpreadDeg: number;
  /** Per-shot recoil reset speed (shots recovered per second) */
  recoveryRate: number;
  /** Visual camera punch multiplier relative to recoil delta */
  cameraKickScale: number;
  hasSuppressorToggle?: boolean;
  defaultSuppressed?: boolean;
  scopeZooms?: number[];
  /** Deterministic learnable spray pattern table (CS:S / CS:GO style) */
  sprayPattern: RecoilPoint[];
}

// Deterministic 30-shot M4A1-SD spray pattern (tight vertical climb -> right -> left -> right T-top)
const M4A1_PATTERN: RecoilPoint[] = [
  { pitch: 0.0, yaw: 0.0 },
  { pitch: 0.42, yaw: 0.02 },
  { pitch: 0.96, yaw: -0.05 },
  { pitch: 1.62, yaw: 0.08 },
  { pitch: 2.34, yaw: -0.12 },
  { pitch: 3.06, yaw: -0.28 },
  { pitch: 3.74, yaw: -0.52 },
  { pitch: 4.30, yaw: -0.82 },
  { pitch: 4.72, yaw: -1.16 },
  { pitch: 5.02, yaw: -1.42 },
  { pitch: 5.20, yaw: -1.30 },
  { pitch: 5.32, yaw: -0.86 },
  { pitch: 5.38, yaw: -0.24 },
  { pitch: 5.42, yaw: 0.48 },
  { pitch: 5.46, yaw: 1.18 },
  { pitch: 5.48, yaw: 1.72 },
  { pitch: 5.52, yaw: 1.98 },
  { pitch: 5.54, yaw: 1.85 },
  { pitch: 5.58, yaw: 1.38 },
  { pitch: 5.62, yaw: 0.72 },
  { pitch: 5.64, yaw: 0.04 },
  { pitch: 5.66, yaw: -0.62 },
  { pitch: 5.68, yaw: -1.24 },
  { pitch: 5.70, yaw: -1.62 },
  { pitch: 5.72, yaw: -1.52 },
  { pitch: 5.74, yaw: -1.04 },
  { pitch: 5.76, yaw: -0.36 },
  { pitch: 5.78, yaw: 0.42 },
  { pitch: 5.80, yaw: 1.06 },
  { pitch: 5.82, yaw: 1.32 },
];

// Deterministic 30-shot AK-47 CS:GO-style "7" / inverted-T spray pattern (stronger vertical climb + crisp sweep)
const AK47_PATTERN: RecoilPoint[] = [
  { pitch: 0.0, yaw: 0.0 },
  { pitch: 0.56, yaw: -0.04 },
  { pitch: 1.28, yaw: 0.06 },
  { pitch: 2.18, yaw: -0.12 },
  { pitch: 3.16, yaw: -0.26 },
  { pitch: 4.18, yaw: -0.42 },
  { pitch: 5.12, yaw: -0.64 },
  { pitch: 5.92, yaw: -0.96 },
  { pitch: 6.48, yaw: -1.42 },
  { pitch: 6.78, yaw: -1.96 },
  { pitch: 6.92, yaw: -2.28 },
  { pitch: 7.00, yaw: -2.04 },
  { pitch: 7.06, yaw: -1.28 },
  { pitch: 7.12, yaw: -0.34 },
  { pitch: 7.18, yaw: 0.68 },
  { pitch: 7.22, yaw: 1.62 },
  { pitch: 7.26, yaw: 2.34 },
  { pitch: 7.28, yaw: 2.66 },
  { pitch: 7.30, yaw: 2.42 },
  { pitch: 7.32, yaw: 1.84 },
  { pitch: 7.34, yaw: 0.96 },
  { pitch: 7.36, yaw: 0.02 },
  { pitch: 7.38, yaw: -0.94 },
  { pitch: 7.40, yaw: -1.78 },
  { pitch: 7.42, yaw: -2.28 },
  { pitch: 7.44, yaw: -2.14 },
  { pitch: 7.46, yaw: -1.42 },
  { pitch: 7.48, yaw: -0.44 },
  { pitch: 7.50, yaw: 0.58 },
  { pitch: 7.52, yaw: 1.38 },
];

const AWM_PATTERN: RecoilPoint[] = [
  { pitch: 0.0, yaw: 0.0 },
  { pitch: 2.8, yaw: 0.0 },
];

const P226_PATTERN: RecoilPoint[] = [
  { pitch: 0.0, yaw: 0.0 },
  { pitch: 0.68, yaw: 0.04 },
  { pitch: 1.44, yaw: -0.06 },
  { pitch: 2.24, yaw: 0.08 },
  { pitch: 3.06, yaw: -0.10 },
  { pitch: 3.84, yaw: 0.14 },
  { pitch: 4.52, yaw: -0.12 },
  { pitch: 5.10, yaw: 0.10 },
];

export const WEAPON_DEFS: Record<WeaponId, WeaponDef> = {
  m4a1: {
    id: 'm4a1',
    slot: 1,
    name: 'M4A1-SD CARBINE',
    shortName: 'M4A1-SD',
    role: 'SEAL PRECISION RIFLE · RMB SUPPRESSOR',
    glbUrl: './assets/models/weapons/fp_m4a1.glb',
    targetLength: 0.54,
    modelYawFix: 0,
    hipOffset: [0.135, -0.175, -0.26],
    hipRot: [0.055, 0.055, 0.0],
    automatic: true,
    rpm: 666,
    magSize: 30,
    reserveAmmo: 90,
    reloadTime: 2.35,
    drawTime: 0.55,
    damageBody: 31,
    headMultiplier: 3.4, // 105 HS up close / lethal 1-tap or crisp 2-tap
    stomachMultiplier: 1.18,
    limbMultiplier: 0.75,
    moveSpeedUnits: 225,
    standingSpreadDeg: 0.04,
    crouchSpreadDeg: 0.015,
    moveSpreadDeg: 3.4,
    airSpreadDeg: 7.5,
    recoveryRate: 9.0,
    cameraKickScale: 0.48,
    hasSuppressorToggle: true,
    defaultSuppressed: true,
    sprayPattern: M4A1_PATTERN,
  },
  ak47: {
    id: 'ak47',
    slot: 2,
    name: 'AK-47 7.62×39',
    shortName: 'AK-47',
    role: '1-TAP HEADSHOT RIFLE · HIGH RECOIL',
    glbUrl: './assets/models/weapons/fp_ak47.glb',
    targetLength: 0.54,
    modelYawFix: 0,
    hipOffset: [0.145, -0.068, -0.075],
    hipRot: [0.055, 0.055, 0.0],
    automatic: true,
    rpm: 600,
    magSize: 30,
    reserveAmmo: 90,
    reloadTime: 2.45,
    drawTime: 0.62,
    damageBody: 36,
    headMultiplier: 4.0, // Guaranteed 144 1-tap headshot!
    stomachMultiplier: 1.25,
    limbMultiplier: 0.75,
    moveSpeedUnits: 215,
    standingSpreadDeg: 0.05,
    crouchSpreadDeg: 0.02,
    moveSpreadDeg: 4.2,
    airSpreadDeg: 8.8,
    recoveryRate: 7.6,
    cameraKickScale: 0.62,
    sprayPattern: AK47_PATTERN,
  },
  awm: {
    id: 'awm',
    slot: 3,
    name: 'M24 / AWM .338',
    shortName: 'AWM .338',
    role: 'BOLT SNIPER · RMB 2.5× / 6× MIL-DOT',
    glbUrl: './assets/models/weapons/fp_awm.glb',
    targetLength: 0.40,
    modelYawFix: 0,
    hipOffset: [0.135, -0.144, -0.331],
    hipRot: [0.055, 0.055, 0.0],
    automatic: false,
    rpm: 44, // ~1.36s bolt cycle
    magSize: 5,
    reserveAmmo: 25,
    reloadTime: 2.9,
    drawTime: 0.78,
    damageBody: 112,
    headMultiplier: 4.0,
    stomachMultiplier: 1.2,
    limbMultiplier: 0.76, // Leg shot ~85 dmg, chest/stomach/head 1-shot!
    moveSpeedUnits: 200,
    standingSpreadDeg: 0.0, // Pinpoint when scoped & counter-strafed
    crouchSpreadDeg: 0.0,
    moveSpreadDeg: 6.5,
    airSpreadDeg: 11.0,
    recoveryRate: 4.0,
    cameraKickScale: 0.85,
    scopeZooms: [2.5, 6.0],
    sprayPattern: AWM_PATTERN,
  },
  p226: {
    id: 'p226',
    slot: 4,
    name: 'SIG P226 TACTICAL',
    shortName: 'P226 .45',
    role: 'PRECISION SIDEARM · 1-TAP HEADSHOT',
    glbUrl: './assets/models/weapons/fp_p226.glb',
    targetLength: 0.68,
    modelYawFix: 0,
    hipOffset: [0.130, -0.182, -0.330],
    hipRot: [0.052, 0.055, 0.0],
    automatic: false,
    rpm: 310,
    magSize: 12,
    reserveAmmo: 48,
    reloadTime: 1.75,
    drawTime: 0.38,
    damageBody: 34,
    headMultiplier: 3.4, // 115 HS!
    stomachMultiplier: 1.15,
    limbMultiplier: 0.75,
    moveSpeedUnits: 240,
    standingSpreadDeg: 0.04,
    crouchSpreadDeg: 0.015,
    moveSpreadDeg: 2.1,
    airSpreadDeg: 5.5,
    recoveryRate: 8.5,
    cameraKickScale: 0.45,
    sprayPattern: P226_PATTERN,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['m4a1', 'ak47', 'awm', 'p226'];

/**
 * Sample the deterministic recoil table at a fractional shot index
 * so tap/burst recovery smoothly tracks back along the exact pattern curve.
 */
export function sampleSprayPattern(def: WeaponDef, shotIndexFloat: number): RecoilPoint {
  const pat = def.sprayPattern;
  if (pat.length === 0) return { pitch: 0, yaw: 0 };
  const clamped = Math.max(0, Math.min(pat.length - 1, shotIndexFloat));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(pat.length - 1, i0 + 1);
  const t = clamped - i0;
  return {
    pitch: pat[i0].pitch + (pat[i1].pitch - pat[i0].pitch) * t,
    yaw: pat[i0].yaw + (pat[i1].yaw - pat[i0].yaw) * t,
  };
}
