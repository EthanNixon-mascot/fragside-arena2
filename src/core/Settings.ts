export type GraphicsQuality = 'low' | 'medium' | 'high';
export type CrosshairStyle = 'dynamic' | 'classic_static' | 'dot';
export type BotDifficulty = 'recruit' | 'operative' | 'veteran';
export type GameMode = 'duel_1v1' | 'aim_practice';

export type BindableAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'jump'
  | 'crouch'
  | 'walk'
  | 'fire'
  | 'altFire'
  | 'reload'
  | 'inspect'
  | 'slot1'
  | 'slot2'
  | 'slot3'
  | 'slot4'
  | 'scoreboard'
  | 'operators'
  | 'menu';

export type KeyBindings = Record<BindableAction, string>;

export const DEFAULT_KEYBINDS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'ControlLeft',
  walk: 'ShiftLeft',
  fire: 'Mouse0',
  altFire: 'Mouse2',
  reload: 'KeyR',
  inspect: 'KeyF',
  slot1: 'Digit1',
  slot2: 'Digit2',
  slot3: 'Digit3',
  slot4: 'Digit4',
  scoreboard: 'Tab',
  operators: 'KeyM',
  menu: 'KeyP',
};

export const KEYBIND_LABELS: Array<{ action: BindableAction; label: string }> = [
  { action: 'forward', label: 'Move Forward' },
  { action: 'backward', label: 'Move Backward' },
  { action: 'left', label: 'Strafe Left' },
  { action: 'right', label: 'Strafe Right' },
  { action: 'jump', label: 'Jump' },
  { action: 'crouch', label: 'Crouch' },
  { action: 'walk', label: 'Silent Walk' },
  { action: 'fire', label: 'Fire Weapon' },
  { action: 'altFire', label: 'Scope / Suppressor' },
  { action: 'reload', label: 'Reload' },
  { action: 'inspect', label: 'Inspect Weapon' },
  { action: 'slot1', label: 'Weapon 1 (M4A1-SD)' },
  { action: 'slot2', label: 'Weapon 2 (AK-47)' },
  { action: 'slot3', label: 'Weapon 3 (AWM .338)' },
  { action: 'slot4', label: 'Weapon 4 (SIG P226)' },
  { action: 'scoreboard', label: 'Scoreboard' },
  { action: 'operators', label: 'Operator Selector' },
  { action: 'menu', label: 'Main Menu (Alt to ESC)' },
];

export function formatBindingCode(code: string): string {
  if (!code) return 'UNBOUND';
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Mouse2') return 'RMB';
  if (code === 'Mouse3') return 'MOUSE 4';
  if (code === 'Mouse4') return 'MOUSE 5';
  if (code === 'WheelUp') return 'MWHEELUP';
  if (code === 'WheelDown') return 'MWHEELDOWN';
  if (code === 'Space') return 'SPACE';
  if (code === 'ControlLeft') return 'L-CTRL';
  if (code === 'ControlRight') return 'R-CTRL';
  if (code === 'ShiftLeft') return 'L-SHIFT';
  if (code === 'ShiftRight') return 'R-SHIFT';
  if (code === 'AltLeft') return 'L-ALT';
  if (code === 'AltRight') return 'R-ALT';
  if (code === 'Tab') return 'TAB';
  if (code === 'Backquote') return '~';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return code.slice(5).toUpperCase();
  return code.toUpperCase();
}

export interface GameSettings {
  sensitivity: number;
  zoomSensitivity: number;
  fov: number;
  masterVolume: number;
  graphicsQuality: GraphicsQuality;
  crosshairStyle: CrosshairStyle;
  crosshairColor: string;
  crosshairGap: number;
  crosshairSize: number;
  crosshairFollowRecoil: boolean;
  showVelocityMeter: boolean;
  showFps: boolean;
  socomGrit: boolean;
  playerOperatorId: string;
  botOperatorId: string;
  botDifficulty: BotDifficulty;
  gameMode: GameMode;
  keybinds: KeyBindings;
}

const STORAGE_KEY = 'fragside.arena2.settings.v1';

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 2.2,
  zoomSensitivity: 0.85,
  fov: 90,
  masterVolume: 0.72,
  graphicsQuality: 'high',
  crosshairStyle: 'dynamic',
  crosshairColor: '#98f584',
  crosshairGap: 4,
  crosshairSize: 8,
  crosshairFollowRecoil: true,
  showVelocityMeter: true,
  showFps: true,
  socomGrit: true,
  playerOperatorId: 'seal_specter',
  botOperatorId: 'opfor_kestrel',
  botDifficulty: 'operative',
  gameMode: 'duel_1v1',
  keybinds: { ...DEFAULT_KEYBINDS },
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, keybinds: { ...DEFAULT_KEYBINDS } };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      keybinds: {
        ...DEFAULT_KEYBINDS,
        ...(parsed.keybinds ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, keybinds: { ...DEFAULT_KEYBINDS } };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}
