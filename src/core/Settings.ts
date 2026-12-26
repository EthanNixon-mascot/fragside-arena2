export type GraphicsQuality = 'low' | 'medium' | 'high';
export type CrosshairStyle = 'dynamic' | 'classic_static' | 'dot';
export type BotDifficulty = 'recruit' | 'operative' | 'veteran';
export type GameMode = 'duel_1v1' | 'aim_practice';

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
  showVelocityMeter: boolean;
  showFps: boolean;
  socomGrit: boolean;
  playerOperatorId: string;
  botOperatorId: string;
  botDifficulty: BotDifficulty;
  gameMode: GameMode;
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
  showVelocityMeter: true,
  showFps: true,
  socomGrit: true,
  playerOperatorId: 'seal_specter',
  botOperatorId: 'opfor_kestrel',
  botDifficulty: 'operative',
  gameMode: 'duel_1v1',
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}
