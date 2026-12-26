import type { AssetManager } from '../core/AssetManager';
import {
  DEFAULT_KEYBINDS,
  KEYBIND_LABELS,
  formatBindingCode,
  type BindableAction,
  type BotDifficulty,
  type CrosshairStyle,
  type GameMode,
  type GameSettings,
  type GraphicsQuality,
} from '../core/Settings';
import type { Faction, OperatorEntry, OperatorRegistry } from '../characters/OperatorRegistry';
import { OperatorPreview } from '../characters/OperatorPreview';
import type { KillFeedItem, MatchStats, RoundPhase } from '../game/MatchManager';
import { WEAPON_DEFS, WEAPON_ORDER, type WeaponId } from '../weapons/WeaponDefs';

export type MenuTab = 'deploy' | 'operators' | 'settings' | 'credits';

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  weaponId: WeaponId;
  mag: number;
  reserve: number;
  reloading: boolean;
  suppressed: boolean;
  scopeZoom: number;
  speedUnits: number;
  counterStrafed: boolean;
  stance: 'STAND' | 'CROUCH' | 'WALK' | 'AIR';
  crosshairSpreadPx: number;
  crosshairRecoilX: number;
  crosshairRecoilY: number;
  phase: RoundPhase;
  phaseTimer: number;
  roundTimer: number;
  bannerTitle: string;
  bannerSub: string;
  stats: MatchStats;
  killFeed: KillFeedItem[];
  fps: number;
  showScoreboard: boolean;
  playerOpName: string;
  botOpName: string;
  pointerLocked: boolean;
  pointerLockBlocked: boolean;
}

export interface UICallbacks {
  onResumePlay: () => void;
  onStartNewMatch: (mode: GameMode, difficulty: BotDifficulty) => void;
  onExitToMainMenu: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onSelectPlayerOperator: (entry: OperatorEntry) => void;
  onSelectBotOperator: (entry: OperatorEntry) => void;
  onCustomModelUploaded: (file: File) => Promise<OperatorEntry>;
  onOpenMenu: () => void;
  onOpenOperators: () => void;
  onSetKeybindCapture: (capturing: boolean) => void;
}

export class UIManager {
  private readonly root: HTMLElement;
  private readonly crtOverlay: HTMLElement;

  private activeTab: MenuTab = 'deploy';
  private activeFaction: Faction = 'SEAL';
  private inspectedOperatorId = '';
  private menuOpen = true;
  private hasDeployedOnce = false;
  private preview: OperatorPreview | null = null;

  // Cached HUD DOM refs for zero-GC 60-144Hz updates
  private loadingEl!: HTMLElement;
  private loadingFillEl!: HTMLElement;
  private loadingStatusEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private menuBackdropEl!: HTMLElement;
  private hitmarkerEl!: HTMLElement;
  private damageFlashEl!: HTMLElement;
  private scopeEl!: HTMLElement;
  private scopeZoomEl!: HTMLElement;
  private scoreboardEl!: HTMLElement;
  private crosshairEl!: HTMLElement;
  private chTop!: HTMLElement;
  private chBot!: HTMLElement;
  private chLeft!: HTMLElement;
  private chRight!: HTMLElement;
  private chDot!: HTMLElement;

  private elSealScore!: HTMLElement;
  private elOpforScore!: HTMLElement;
  private elClock!: HTMLElement;
  private elPhase!: HTMLElement;
  private elFps!: HTMLElement;
  private elKillFeed!: HTMLElement;
  private elBanner!: HTMLElement;
  private elBannerTitle!: HTMLElement;
  private elBannerSub!: HTMLElement;
  private elHpNum!: HTMLElement;
  private elHpFill!: HTMLElement;
  private elStance!: HTMLElement;
  private elOpTag!: HTMLElement;
  private elVelBox!: HTMLElement;
  private elVelVal!: HTMLElement;
  private elVelStatus!: HTMLElement;
  private elVelFill!: HTMLElement;
  private elWpnName!: HTMLElement;
  private elMag!: HTMLElement;
  private elReserve!: HTMLElement;
  private elWpnMode!: HTMLElement;
  private elSlotEls = new Map<WeaponId, HTMLElement>();
  private elSbBody!: HTMLElement;

  private hitmarkerTimer = 0;
  private damageFlashAlpha = 0;
  private lastKillFeedHash = '';
  private cancelKeybindCapture: (() => void) | null = null;

  constructor(
    private readonly assets: AssetManager,
    private readonly registry: OperatorRegistry,
    private settings: GameSettings,
    private readonly cbs: UICallbacks,
  ) {
    this.root = document.getElementById('ui-root')!;
    this.crtOverlay = document.getElementById('crt-overlay')!;
    this.buildBaseDOM();
    this.applyCrtSetting();
  }

  private buildBaseDOM(): void {
    this.root.innerHTML = `
      <div class="loading-screen" id="loading-screen">
        <h1 class="loading-title">FRAGSIDE <span>// ARENA 2</span></h1>
        <div class="loading-bar-track"><div class="loading-bar-fill" id="loading-fill"></div></div>
        <div class="loading-status" id="loading-status">INITIALIZING ENGINE &amp; CC0 ASSETS...</div>
      </div>

      <div class="hud-layer hidden" id="hud-layer">
        <div class="damage-flash" id="damage-flash"></div>
        <div class="scope-overlay hidden" id="scope-overlay">
          <div class="scope-h"></div>
          <div class="scope-v"></div>
          <div class="scope-center-dot"></div>
          <div class="scope-zoom-readout" id="scope-zoom-readout">2.5× MIL-DOT</div>
        </div>

        <div class="crosshair" id="crosshair">
          <div class="ch-line" id="ch-top"></div>
          <div class="ch-line" id="ch-bot"></div>
          <div class="ch-line" id="ch-left"></div>
          <div class="ch-line" id="ch-right"></div>
          <div class="ch-dot" id="ch-dot"></div>
        </div>

        <div class="hitmarker" id="hitmarker">
          <div class="hm-tick hm-1"></div>
          <div class="hm-tick hm-2"></div>
          <div class="hm-tick hm-3"></div>
          <div class="hm-tick hm-4"></div>
        </div>

        <div class="hud-top-left">
          <div class="hud-action-row">
            <button class="hud-action-btn" id="btn-hud-menu" type="button">☰ MENU [ESC/P]</button>
            <button class="hud-action-btn" id="btn-hud-operators" type="button">[M] OPERATORS</button>
            <div class="hud-tag" id="hud-fps">128-TICK · -- FPS</div>
          </div>
          <div class="hud-tag" id="hud-ctrl-hint">WASD MOVE · LMB FIRE · RMB ALT · [TAB] SCORE</div>
        </div>

        <div class="hud-top-bar">
          <div class="score-cell seal">
            <span class="score-label">SEAL</span>
            <span class="score-val" id="hud-seal-score">0</span>
          </div>
          <div class="timer-cell">
            <span class="timer-clock" id="hud-clock">1:15</span>
            <span class="timer-phase" id="hud-phase">LIVE</span>
          </div>
          <div class="score-cell opfor">
            <span class="score-val" id="hud-opfor-score">0</span>
            <span class="score-label">OPFOR</span>
          </div>
        </div>

        <div class="hud-killfeed" id="hud-killfeed"></div>

        <div class="hud-banner hidden" id="hud-banner">
          <div class="hud-banner-title" id="hud-banner-title"></div>
          <div class="hud-banner-sub" id="hud-banner-sub"></div>
        </div>

        <div class="hud-bottom-left">
          <div class="hud-vital-box">
            <div class="hud-vital-row">
              <span class="hud-vital-label">HEALTH // ARMOR</span>
              <span class="hud-hp-num" id="hud-hp">100</span>
            </div>
            <div class="hud-hp-bar"><div class="hud-hp-fill" id="hud-hp-fill"></div></div>
            <div class="hud-stance-pill">
              <span id="hud-stance">STAND</span>
              <span id="hud-op-tag">SPECTER</span>
            </div>
          </div>

          <div class="hud-velocity-box" id="hud-vel-box">
            <div class="vel-header">
              <span id="hud-vel-val">0 u/s</span>
              <span class="vel-status accurate" id="hud-vel-status">PINPOINT</span>
            </div>
            <div class="vel-track"><div class="vel-fill" id="hud-vel-fill"></div></div>
          </div>
        </div>

        <div class="hud-bottom-right">
          <div class="weapon-slots" id="hud-weapon-slots">
            ${WEAPON_ORDER.map(
              (id, idx) =>
                `<div class="weapon-slot" data-weapon="${id}">[${idx + 1}] ${WEAPON_DEFS[id].shortName}</div>`,
            ).join('')}
          </div>
          <div class="hud-ammo-box">
            <div class="hud-weapon-name" id="hud-wpn-name">M4A1-SD CARBINE</div>
            <div class="hud-ammo-nums">
              <span class="hud-mag" id="hud-mag">30</span>
              <span class="hud-reserve" id="hud-reserve">/ 90</span>
            </div>
            <div class="hud-weapon-mode" id="hud-wpn-mode">SUPPRESSED · FULL AUTO</div>
          </div>
        </div>

        <div class="scoreboard-modal hidden" id="scoreboard-modal">
          <div class="scoreboard-head">
            <h2>ARENA_CROSSROADS // 1V1 TELEMETRY</h2>
            <span style="font-family:var(--font-mono);font-size:12px;color:var(--amber)">FIRST TO 9</span>
          </div>
          <table class="sb-table">
            <thead>
              <tr>
                <th>COMBATANT</th>
                <th>OPERATOR</th>
                <th>K</th>
                <th>D</th>
                <th>ACC</th>
                <th>HS%</th>
              </tr>
            </thead>
            <tbody id="scoreboard-body"></tbody>
          </table>
        </div>
      </div>

      <div class="menu-backdrop hidden" id="menu-backdrop">
        <div class="tactical-shell">
          <div class="shell-header">
            <div class="brand-block">
              <h1>FRAGSIDE <span>// ARENA 2</span></h1>
              <div class="brand-sub">CROSSROADS 1V1 · 128-TICK RAW-INPUT ENGINE · BUILD 1.6</div>
            </div>
            <div class="nav-tabs" id="nav-tabs">
              <button class="nav-tab active" data-tab="deploy">DEPLOY</button>
              <button class="nav-tab" data-tab="operators">OPERATORS [M]</button>
              <button class="nav-tab" data-tab="settings">SETTINGS</button>
              <button class="nav-tab" data-tab="credits">CREDITS</button>
            </div>
          </div>
          <div class="shell-body" id="shell-body"></div>
          <div class="shell-footer">
            <span class="footer-hint" id="footer-hint">WASD + COUNTER-STRAFE · [1-4] WEAPONS · RMB SUPPRESSOR / SCOPE · [F] INSPECT</span>
            <div style="display:flex;gap:10px;">
              <button class="btn btn-danger hidden" id="btn-exit-match" type="button">EXIT TO MAIN MENU</button>
              <button class="btn hidden" id="btn-restart-match" type="button">RESTART MATCH</button>
              <button class="btn btn-primary" id="btn-play-resume" type="button">DEPLOY TO ARENA</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.loadingEl = document.getElementById('loading-screen')!;
    this.loadingFillEl = document.getElementById('loading-fill')!;
    this.loadingStatusEl = document.getElementById('loading-status')!;
    this.hudEl = document.getElementById('hud-layer')!;
    this.menuBackdropEl = document.getElementById('menu-backdrop')!;
    this.hitmarkerEl = document.getElementById('hitmarker')!;
    this.damageFlashEl = document.getElementById('damage-flash')!;
    this.scopeEl = document.getElementById('scope-overlay')!;
    this.scopeZoomEl = document.getElementById('scope-zoom-readout')!;
    this.scoreboardEl = document.getElementById('scoreboard-modal')!;
    this.crosshairEl = document.getElementById('crosshair')!;
    this.chTop = document.getElementById('ch-top')!;
    this.chBot = document.getElementById('ch-bot')!;
    this.chLeft = document.getElementById('ch-left')!;
    this.chRight = document.getElementById('ch-right')!;
    this.chDot = document.getElementById('ch-dot')!;

    this.elSealScore = document.getElementById('hud-seal-score')!;
    this.elOpforScore = document.getElementById('hud-opfor-score')!;
    this.elClock = document.getElementById('hud-clock')!;
    this.elPhase = document.getElementById('hud-phase')!;
    this.elFps = document.getElementById('hud-fps')!;
    this.elKillFeed = document.getElementById('hud-killfeed')!;
    this.elBanner = document.getElementById('hud-banner')!;
    this.elBannerTitle = document.getElementById('hud-banner-title')!;
    this.elBannerSub = document.getElementById('hud-banner-sub')!;
    this.elHpNum = document.getElementById('hud-hp')!;
    this.elHpFill = document.getElementById('hud-hp-fill')!;
    this.elStance = document.getElementById('hud-stance')!;
    this.elOpTag = document.getElementById('hud-op-tag')!;
    this.elVelBox = document.getElementById('hud-vel-box')!;
    this.elVelVal = document.getElementById('hud-vel-val')!;
    this.elVelStatus = document.getElementById('hud-vel-status')!;
    this.elVelFill = document.getElementById('hud-vel-fill')!;
    this.elWpnName = document.getElementById('hud-wpn-name')!;
    this.elMag = document.getElementById('hud-mag')!;
    this.elReserve = document.getElementById('hud-reserve')!;
    this.elWpnMode = document.getElementById('hud-wpn-mode')!;
    this.elSbBody = document.getElementById('scoreboard-body')!;

    WEAPON_ORDER.forEach((id) => {
      const el = document.querySelector<HTMLElement>(`.weapon-slot[data-weapon="${id}"]`);
      if (el) this.elSlotEls.set(id, el);
    });

    // Tab navigation
    document.getElementById('nav-tabs')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.nav-tab');
      if (!btn?.dataset.tab) return;
      this.setActiveTab(btn.dataset.tab as MenuTab);
    });

    document.getElementById('btn-play-resume')!.addEventListener('click', () => {
      const firstDeploy = !this.hasDeployedOnce;
      this.hasDeployedOnce = true;
      this.closeMenu();
      if (firstDeploy) {
        this.cbs.onStartNewMatch(this.settings.gameMode, this.settings.botDifficulty);
      } else {
        this.cbs.onResumePlay();
      }
    });

    document.getElementById('btn-restart-match')!.addEventListener('click', () => {
      this.hasDeployedOnce = true;
      this.closeMenu();
      this.cbs.onStartNewMatch(this.settings.gameMode, this.settings.botDifficulty);
    });

    document.getElementById('btn-exit-match')!.addEventListener('click', () => {
      this.hasDeployedOnce = false;
      this.cbs.onExitToMainMenu();
      this.openMenu('deploy');
    });

    const hudMenuBtn = document.getElementById('btn-hud-menu');
    hudMenuBtn?.addEventListener('mousedown', (e) => e.stopPropagation());
    hudMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cbs.onOpenMenu();
    });

    const hudOpsBtn = document.getElementById('btn-hud-operators');
    hudOpsBtn?.addEventListener('mousedown', (e) => e.stopPropagation());
    hudOpsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cbs.onOpenOperators();
    });
  }

  setLoadingProgress(pct: number, status: string): void {
    this.loadingFillEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    this.loadingStatusEl.textContent = status;
  }

  finishLoading(): void {
    this.loadingEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.inspectedOperatorId = this.settings.playerOperatorId;
    this.openMenu('deploy');
  }

  isMenuOpen(): boolean {
    return this.menuOpen;
  }

  openMenu(tab?: MenuTab): void {
    this.menuOpen = true;
    this.menuBackdropEl.classList.remove('hidden');
    const playBtn = document.getElementById('btn-play-resume')!;
    const restartBtn = document.getElementById('btn-restart-match')!;
    const exitBtn = document.getElementById('btn-exit-match')!;
    playBtn.textContent = this.hasDeployedOnce ? 'RESUME MATCH' : 'DEPLOY TO ARENA';
    restartBtn.classList.toggle('hidden', !this.hasDeployedOnce);
    exitBtn.classList.toggle('hidden', !this.hasDeployedOnce);
    this.setActiveTab(tab ?? this.activeTab);
  }

  closeMenu(): void {
    this.cancelKeybindCapture?.();
    this.menuOpen = false;
    this.menuBackdropEl.classList.add('hidden');
    this.disposePreview();
  }

  private disposePreview(): void {
    if (this.preview) {
      this.preview.dispose();
      this.preview = null;
    }
  }

  setActiveTab(tab: MenuTab): void {
    this.cancelKeybindCapture?.();
    this.activeTab = tab;
    this.disposePreview();

    document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    const body = document.getElementById('shell-body')!;
    if (tab === 'deploy') this.renderDeployTab(body);
    else if (tab === 'operators') this.renderOperatorsTab(body);
    else if (tab === 'settings') this.renderSettingsTab(body);
    else this.renderCreditsTab(body);
  }

  private renderDeployTab(container: HTMLElement): void {
    const playerOp = this.registry.getById(this.settings.playerOperatorId);
    const botOp = this.registry.getById(this.settings.botOperatorId);

    container.innerHTML = `
      <div class="deploy-grid">
        <div class="briefing-card">
          <h3>OPERATION BRIEFING // ARENA_CROSSROADS</h3>
          <div class="mode-selector">
            <button class="choice-card ${this.settings.gameMode === 'duel_1v1' ? 'selected' : ''}" data-mode="duel_1v1">
              <strong>1V1 ARENA DUEL</strong>
              <span>First to 9 rounds · 2.2s freeze time · CS damage report · tactical cover bot.</span>
            </button>
            <button class="choice-card ${this.settings.gameMode === 'aim_practice' ? 'selected' : ''}" data-mode="aim_practice">
              <strong>AIM &amp; RECOIL RANGE</strong>
              <span>Endless counter-strafing target bot + East 15m spray wall with bullet decals.</span>
            </button>
          </div>

          <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);letter-spacing:0.08em;">
            OPPONENT BOT SKILL
          </div>
          <div class="diff-row">
            ${(['recruit', 'operative', 'veteran'] as BotDifficulty[])
              .map(
                (d) =>
                  `<button class="diff-btn ${this.settings.botDifficulty === d ? 'selected' : ''}" data-diff="${d}">${d.toUpperCase()}</button>`,
              )
              .join('')}
          </div>

          <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <div style="font-size:12px;color:var(--text-muted);">
              <div>YOUR MODEL: <strong style="color:var(--seal-blue)">${playerOp.name}</strong> (${playerOp.unit})</div>
              <div style="margin-top:4px;">OPPONENT MODEL: <strong style="color:var(--opfor-sand)">${botOp.name}</strong> (${botOp.unit})</div>
            </div>
            <button class="btn btn-small" id="btn-goto-operators">CHANGE MODELS</button>
          </div>
        </div>

        <div class="briefing-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h3 style="margin:0;">GUNPLAY &amp; CONTROLS</h3>
            <button class="btn btn-small" id="btn-goto-controls">CHANGE CONTROLS</button>
          </div>
          <div class="controls-list">
            <div class="ctrl-item"><span>Move / Counter-Strafe</span><kbd>${formatBindingCode(this.settings.keybinds.forward)} ${formatBindingCode(this.settings.keybinds.left)} ${formatBindingCode(this.settings.keybinds.backward)} ${formatBindingCode(this.settings.keybinds.right)}</kbd></div>
            <div class="ctrl-item"><span>Fire / Spray Control</span><kbd>${formatBindingCode(this.settings.keybinds.fire)}</kbd></div>
            <div class="ctrl-item"><span>Suppressor / Scope</span><kbd>${formatBindingCode(this.settings.keybinds.altFire)}</kbd></div>
            <div class="ctrl-item"><span>Reload</span><kbd>${formatBindingCode(this.settings.keybinds.reload)}</kbd></div>
            <div class="ctrl-item"><span>Silent Walk</span><kbd>${formatBindingCode(this.settings.keybinds.walk)}</kbd></div>
            <div class="ctrl-item"><span>Crouch (Tight Spread)</span><kbd>${formatBindingCode(this.settings.keybinds.crouch)}</kbd></div>
            <div class="ctrl-item"><span>Jump</span><kbd>${formatBindingCode(this.settings.keybinds.jump)}</kbd></div>
            <div class="ctrl-item"><span>Weapons (M4 / AK / AWM / P226)</span><kbd>${formatBindingCode(this.settings.keybinds.slot1)}–${formatBindingCode(this.settings.keybinds.slot4)}</kbd></div>
            <div class="ctrl-item"><span>Inspect / Operators</span><kbd>${formatBindingCode(this.settings.keybinds.inspect)} / ${formatBindingCode(this.settings.keybinds.operators)}</kbd></div>
            <div class="ctrl-item"><span>Main Menu / Scoreboard</span><kbd>ESC / ${formatBindingCode(this.settings.keybinds.menu)} · ${formatBindingCode(this.settings.keybinds.scoreboard)}</kbd></div>
          </div>
          <p style="margin:12px 0 0 0;font-size:12px;color:var(--text-muted);line-height:1.45;">
            <strong style="color:var(--amber);">128-TICK RAW INPUT:</strong> Per-frame mouse aiming + sub-tick interpolation for ultra-smooth high-Hz monitors.
          </p>
        </div>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>('.choice-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as GameMode;
        this.settings.gameMode = mode;
        this.cbs.onSettingsChanged(this.settings);
        this.renderDeployTab(container);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('.diff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.botDifficulty = btn.dataset.diff as BotDifficulty;
        this.cbs.onSettingsChanged(this.settings);
        this.renderDeployTab(container);
      });
    });

    document.getElementById('btn-goto-operators')?.addEventListener('click', () => {
      this.setActiveTab('operators');
    });

    document.getElementById('btn-goto-controls')?.addEventListener('click', () => {
      this.setActiveTab('settings');
    });
  }

  private renderOperatorsTab(container: HTMLElement): void {
    this.disposePreview();
    const ops = this.registry.getByFaction(this.activeFaction);
    let inspected = this.registry.getById(this.inspectedOperatorId);
    if (!inspected || (ops.length > 0 && inspected.faction !== this.activeFaction)) {
      inspected = ops[0] ?? this.registry.getAll()[0];
      this.inspectedOperatorId = inspected.id;
    }

    container.innerHTML = `
      <div class="operator-layout">
        <div class="op-list-col">
          <div class="faction-bar">
            <button class="faction-btn ${this.activeFaction === 'SEAL' ? 'active' : ''}" data-faction="SEAL">1. SEAL SPEC-OPS</button>
            <button class="faction-btn ${this.activeFaction === 'OPFOR' ? 'active' : ''}" data-faction="OPFOR">2. OPFOR MILITIA</button>
            <button class="faction-btn ${this.activeFaction === 'CUSTOM' ? 'active' : ''}" data-faction="CUSTOM">3. CUSTOM GLB (${this.registry.getByFaction('CUSTOM').length})</button>
          </div>

          <div class="op-roster" id="op-roster">
            ${
              ops.length === 0
                ? `<div style="padding:18px;border:1px solid var(--border-subtle);color:var(--text-muted);font-size:13px;">
                    No custom .glb models uploaded in this session yet. Click <strong>UPLOAD .GLB MODEL</strong> below to preview and play with any custom humanoid .glb immediately.
                  </div>`
                : ops
                    .map((op) => {
                      const isYou = op.id === this.settings.playerOperatorId;
                      const isBot = op.id === this.settings.botOperatorId;
                      return `
                        <button class="op-item ${op.id === inspected.id ? 'selected' : ''}" data-op-id="${op.id}">
                          <div>
                            <span class="op-slot-num">[${op.slot}]</span>
                            <span class="op-item-title">${op.name}</span>
                            <div class="op-item-unit">${op.unit}</div>
                          </div>
                          <div class="op-badges">
                            ${isYou ? '<span class="op-badge you">YOU</span>' : ''}
                            ${isBot ? '<span class="op-badge bot">BOT</span>' : ''}
                          </div>
                        </button>
                      `;
                    })
                    .join('')
            }
          </div>

          <div class="upload-box">
            <div class="upload-box-top">
              <strong style="font-family:var(--font-display);font-size:16px;letter-spacing:0.08em;color:var(--amber);">
                DROP-IN CUSTOM MODEL (.GLB)
              </strong>
              <label class="btn btn-small" style="cursor:pointer;">
                UPLOAD .GLB MODEL
                <input type="file" id="custom-glb-input" accept=".glb,.gltf" style="display:none;" />
              </label>
            </div>
            <p>
              Upload any Sketchfab, itch.io, or Mixamo <code>.glb</code> to test it live right now.
              Models are auto-scaled to 1.80m and bound to competitive hitboxes.
              To add permanently on <code>arena2.fragside.com</code>, place the file in
              <code>public/assets/models/operators/</code> and append to <code>manifest.json</code>.
            </p>
            ${
              inspected.isCustomUpload
                ? `<pre class="snippet-pre">${this.escapeHtml(this.registry.exportManifestSnippet(inspected))}</pre>`
                : ''
            }
          </div>
        </div>

        <div class="op-preview-col">
          <div class="preview-canvas-wrap">
            <canvas id="operator-preview-canvas"></canvas>
            <div class="preview-pose-bar">
              <button class="btn btn-small" data-pose="idle">AIM</button>
              <button class="btn btn-small" data-pose="crouch_idle">CROUCH</button>
              <button class="btn btn-small" data-pose="run">STRIDE</button>
            </div>
          </div>
          <div class="preview-meta">
            <h4>${inspected.name} <span style="font-size:14px;color:var(--text-muted);font-weight:500;">// ${inspected.unit}</span></h4>
            <p>${inspected.bio}</p>
            <div class="preview-actions">
              <button class="btn btn-primary btn-small" id="btn-equip-player">EQUIP AS MY MODEL</button>
              <button class="btn btn-small" id="btn-equip-bot">SET AS OPPONENT BOT</button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Bind faction tabs
    container.querySelectorAll<HTMLButtonElement>('.faction-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeFaction = btn.dataset.faction as Faction;
        this.renderOperatorsTab(container);
      });
    });

    // Bind roster items
    container.querySelectorAll<HTMLButtonElement>('.op-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.inspectedOperatorId = btn.dataset.opId!;
        this.renderOperatorsTab(container);
      });
    });

    // Bind equip player / bot buttons
    document.getElementById('btn-equip-player')?.addEventListener('click', () => {
      this.settings.playerOperatorId = inspected.id;
      this.cbs.onSettingsChanged(this.settings);
      this.cbs.onSelectPlayerOperator(inspected);
      this.renderOperatorsTab(container);
    });

    document.getElementById('btn-equip-bot')?.addEventListener('click', () => {
      this.settings.botOperatorId = inspected.id;
      this.cbs.onSettingsChanged(this.settings);
      this.cbs.onSelectBotOperator(inspected);
      this.renderOperatorsTab(container);
    });

    // Bind custom .glb file upload
    const fileInput = document.getElementById('custom-glb-input') as HTMLInputElement | null;
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const entry = await this.cbs.onCustomModelUploaded(file);
      this.activeFaction = 'CUSTOM';
      this.inspectedOperatorId = entry.id;
      this.renderOperatorsTab(container);
    });

    // Initialize live 3D turntable viewport
    const canvas = document.getElementById('operator-preview-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.preview = new OperatorPreview(canvas, this.assets);
      this.preview.start();
      void this.preview.showOperator(inspected);

      container.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.preview?.setPose(btn.dataset.pose as 'idle' | 'crouch_idle' | 'run');
        });
      });
    }
  }

  private renderSettingsTab(container: HTMLElement): void {
    const s = this.settings;
    container.innerHTML = `
      <div class="settings-grid">
        <div class="briefing-card">
          <h3>AIM &amp; INPUT</h3>
          <div class="setting-row">
            <label>Mouse Sensitivity (<span id="val-sens">${s.sensitivity.toFixed(2)}</span>)</label>
            <input type="range" id="set-sens" min="0.4" max="8" step="0.05" value="${s.sensitivity}" />
          </div>
          <div class="setting-row">
            <label>Scope Zoom Sensitivity (<span id="val-zsens">${s.zoomSensitivity.toFixed(2)}</span>)</label>
            <input type="range" id="set-zsens" min="0.3" max="1.5" step="0.05" value="${s.zoomSensitivity}" />
          </div>
          <div class="setting-row">
            <label>Field of View (<span id="val-fov">${s.fov}°</span>)</label>
            <input type="range" id="set-fov" min="75" max="110" step="1" value="${s.fov}" />
          </div>
          <div class="setting-row">
            <label>Crosshair Style</label>
            <select id="set-ch-style">
              <option value="dynamic" ${s.crosshairStyle === 'dynamic' ? 'selected' : ''}>Dynamic (CS Accurate)</option>
              <option value="classic_static" ${s.crosshairStyle === 'classic_static' ? 'selected' : ''}>Classic Static</option>
              <option value="dot" ${s.crosshairStyle === 'dot' ? 'selected' : ''}>Center Dot Only</option>
            </select>
          </div>
          <div class="setting-row">
            <label>Crosshair Color</label>
            <select id="set-ch-color">
              <option value="#98f584" ${s.crosshairColor === '#98f584' ? 'selected' : ''}>Tactical Green</option>
              <option value="#48e8ff" ${s.crosshairColor === '#48e8ff' ? 'selected' : ''}>Cyan</option>
              <option value="#f5d15b" ${s.crosshairColor === '#f5d15b' ? 'selected' : ''}>SOCOM Amber</option>
              <option value="#ffffff" ${s.crosshairColor === '#ffffff' ? 'selected' : ''}>White</option>
            </select>
          </div>
          <div class="setting-row">
            <label>Crosshair Follows Recoil</label>
            <input type="checkbox" id="set-ch-recoil" ${s.crosshairFollowRecoil ? 'checked' : ''} />
          </div>
        </div>

        <div class="briefing-card">
          <h3>VIDEO, AUDIO &amp; HUD</h3>
          <div class="setting-row">
            <label>Graphics Preset</label>
            <select id="set-gfx">
              <option value="high" ${s.graphicsQuality === 'high' ? 'selected' : ''}>High (1536 Shadows · 1.5× DPR)</option>
              <option value="medium" ${s.graphicsQuality === 'medium' ? 'selected' : ''}>Medium (1024 Shadows · Max Smoothness)</option>
              <option value="low" ${s.graphicsQuality === 'low' ? 'selected' : ''}>Low (512 Shadows · Max Competitive FPS)</option>
            </select>
          </div>
          <div class="setting-row">
            <label>Master Volume (<span id="val-vol">${Math.round(s.masterVolume * 100)}%</span>)</label>
            <input type="range" id="set-vol" min="0" max="1" step="0.02" value="${s.masterVolume}" />
          </div>
          <div class="setting-row">
            <label>Counter-Strafe Velocity Gauge</label>
            <input type="checkbox" id="set-vel" ${s.showVelocityMeter ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label>SOCOM 2 Film Vignette / Grit</label>
            <input type="checkbox" id="set-grit" ${s.socomGrit ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label>Show FPS Telemetry</label>
            <input type="checkbox" id="set-fps" ${s.showFps ? 'checked' : ''} />
          </div>
        </div>
      </div>

      <div class="briefing-card keybinds-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:12px;">
          <h3 style="margin:0;">CONTROLS &amp; KEYBINDS <span style="color:var(--text-muted);font-weight:400;font-size:12px;">(CLICK ANY ACTION, THEN PRESS KEY, MOUSE BUTTON, OR SCROLL WHEEL · ESC CANCELS)</span></h3>
          <button class="btn btn-small" id="btn-reset-keybinds" type="button">RESET DEFAULTS</button>
        </div>
        <div class="keybinds-grid">
          ${KEYBIND_LABELS.map(
            ({ action, label }) => `
              <div class="keybind-row">
                <span class="keybind-label">${label}</span>
                <button class="keybind-btn" type="button" data-action="${action}">
                  ${formatBindingCode(s.keybinds[action])}
                </button>
              </div>
            `,
          ).join('')}
        </div>
      </div>
    `;

    const bind = (id: string, fn: (el: HTMLInputElement | HTMLSelectElement) => void) => {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      el?.addEventListener('input', () => {
        fn(el);
        this.applyCrtSetting();
        this.cbs.onSettingsChanged(this.settings);
      });
    };

    bind('set-sens', (el) => {
      this.settings.sensitivity = parseFloat(el.value);
      document.getElementById('val-sens')!.textContent = this.settings.sensitivity.toFixed(2);
    });
    bind('set-zsens', (el) => {
      this.settings.zoomSensitivity = parseFloat(el.value);
      document.getElementById('val-zsens')!.textContent = this.settings.zoomSensitivity.toFixed(2);
    });
    bind('set-fov', (el) => {
      this.settings.fov = parseInt(el.value, 10);
      document.getElementById('val-fov')!.textContent = `${this.settings.fov}°`;
    });
    bind('set-vol', (el) => {
      this.settings.masterVolume = parseFloat(el.value);
      document.getElementById('val-vol')!.textContent = `${Math.round(this.settings.masterVolume * 100)}%`;
    });
    bind('set-ch-style', (el) => {
      this.settings.crosshairStyle = el.value as CrosshairStyle;
    });
    bind('set-ch-color', (el) => {
      this.settings.crosshairColor = el.value;
    });
    bind('set-ch-recoil', (el) => {
      this.settings.crosshairFollowRecoil = (el as HTMLInputElement).checked;
    });
    bind('set-gfx', (el) => {
      this.settings.graphicsQuality = el.value as GraphicsQuality;
    });
    bind('set-vel', (el) => {
      this.settings.showVelocityMeter = (el as HTMLInputElement).checked;
    });
    bind('set-grit', (el) => {
      this.settings.socomGrit = (el as HTMLInputElement).checked;
    });
    bind('set-fps', (el) => {
      this.settings.showFps = (el as HTMLInputElement).checked;
    });

    // Interactive click-to-rebind handlers (supports keyboard keys, mouse buttons, AND mwheelup/mwheeldown!)
    container.querySelectorAll<HTMLButtonElement>('.keybind-btn').forEach((btn) => {
      btn.addEventListener('click', (clickEvt) => {
        clickEvt.stopPropagation();
        const action = btn.dataset.action as BindableAction;
        this.cancelKeybindCapture?.();

        btn.classList.add('listening');
        btn.textContent = 'PRESS / SCROLL...';
        this.cbs.onSetKeybindCapture(true);

        const finish = (newCode?: string) => {
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('mousedown', onMouse, true);
          window.removeEventListener('wheel', onWheel, true);
          window.removeEventListener('contextmenu', onCtx, true);
          this.cancelKeybindCapture = null;
          this.cbs.onSetKeybindCapture(false);
          btn.classList.remove('listening');

          if (newCode) {
            this.settings.keybinds[action] = newCode;
            this.cbs.onSettingsChanged(this.settings);
          }
          btn.textContent = formatBindingCode(this.settings.keybinds[action]);
        };

        const onKey = (e: KeyboardEvent) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.code === 'Escape') {
            finish();
            return;
          }
          finish(e.code);
        };

        const onMouse = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          finish(`Mouse${e.button}`);
        };

        const onWheel = (e: WheelEvent) => {
          if (Math.abs(e.deltaY) < 2) return;
          e.preventDefault();
          e.stopPropagation();
          finish(e.deltaY > 0 ? 'WheelDown' : 'WheelUp');
        };

        const onCtx = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        };

        this.cancelKeybindCapture = () => finish();

        // Defer listener registration by 1 tick so the opening click itself isn't captured as Mouse0
        window.setTimeout(() => {
          if (!this.cancelKeybindCapture) return;
          window.addEventListener('keydown', onKey, true);
          window.addEventListener('mousedown', onMouse, true);
          window.addEventListener('wheel', onWheel, { capture: true, passive: false });
          window.addEventListener('contextmenu', onCtx, true);
        }, 0);
      });
    });

    document.getElementById('btn-reset-keybinds')?.addEventListener('click', () => {
      this.cancelKeybindCapture?.();
      this.settings.keybinds = { ...DEFAULT_KEYBINDS };
      this.cbs.onSettingsChanged(this.settings);
      this.renderSettingsTab(container);
    });
  }

  private renderCreditsTab(container: HTMLElement): void {
    container.innerHTML = `
      <div class="briefing-card">
        <h3>OPEN-LICENSED ASSET CREDITS</h3>
        <div class="credits-list">
          <p><strong>Environment PBR Textures, 3D Cover Props &amp; HDRI Sky:</strong>
            <a href="https://polyhaven.com" target="_blank" rel="noreferrer">Poly Haven</a> (CC0 1.0 Public Domain) —
            <code>clay_plaster</code>, <code>concrete_floor_worn_001</code>, <code>asphalt_02</code>, <code>concrete_block_wall_02</code>,
            <code>rusty_corrugated_iron</code>, <code>brown_planks_03</code>, <code>rusty_metal_04</code>, 11 military/industrial props, and <code>industrial_sunset_02_puresky</code>.
          </p>
          <p><strong>Realistic First-Person Gloved Weapons (CC BY 4.0 / CC0):</strong>
            Gloved FPS Arms by <strong>bumstrum (DJMaesen)</strong> (CC BY 4.0);
            M4A1 by <strong>Firewarden</strong> (CC BY 4.0); AK-47 by <strong>taradavies</strong> (CC0);
            AWM .338 by <strong>erhanmatur</strong> (CC BY 4.0); SIG Sauer P226 by <strong>Alexcanot</strong> (CC BY 4.0).
          </p>
          <p><strong>Realistic Tactical Operators (CC BY 4.0):</strong>
            <strong>Military Tactical Suit</strong> by <strong>DanlyVostok</strong> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>);
            <strong>FREE [Military Soldier] RIGGED</strong> by <strong>BAMEN</strong> (CC BY 4.0) with <strong>100STYLE</strong> mocap (CC BY 4.0) &amp; Quaternius animation clips (CC0).
          </p>
          <p><strong>Firearm Audio:</strong>
            <strong>The Free Firearms SFX Library</strong> by Ben Jaszczak (CC0 1.0 Public Domain), live-recorded AR-15/M4, AK-47, .30-06 rifle, and .45 pistol tracks.
          </p>
        </div>
      </div>
    `;
  }

  private applyCrtSetting(): void {
    this.crtOverlay.classList.toggle('disabled', !this.settings.socomGrit);
  }

  triggerHitmarker(headshot: boolean): void {
    this.hitmarkerTimer = headshot ? 0.22 : 0.14;
    this.hitmarkerEl.classList.add('show');
    this.hitmarkerEl.classList.toggle('headshot', headshot);
  }

  triggerDamageFlash(intensity = 0.85): void {
    this.damageFlashAlpha = Math.min(1, intensity);
    this.damageFlashEl.style.opacity = String(this.damageFlashAlpha);
  }

  updateHud(snap: HudSnapshot, dt: number): void {
    // Hitmarker & damage flash decay
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) {
        this.hitmarkerEl.classList.remove('show');
      }
    }
    if (this.damageFlashAlpha > 0) {
      this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - dt * 2.6);
      this.damageFlashEl.style.opacity = String(this.damageFlashAlpha);
    }

    // Scoreboard & top bar
    this.elSealScore.textContent = String(snap.stats.playerScore);
    this.elOpforScore.textContent = String(snap.stats.botScore);
    if (snap.roundTimer > 600) {
      this.elClock.textContent = 'RANGE';
      this.elPhase.textContent = 'PRACTICE';
    } else {
      const t = Math.max(0, Math.ceil(snap.phase === 'freeze' ? snap.phaseTimer : snap.roundTimer));
      const mins = Math.floor(t / 60);
      const secs = t % 60;
      this.elClock.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
      this.elPhase.textContent =
        snap.phase === 'freeze'
          ? 'FREEZE'
          : snap.phase === 'live'
            ? `RND ${snap.stats.roundNumber}`
            : snap.phase === 'match_end'
              ? 'FINAL'
              : 'END';
    }

    this.elFps.classList.toggle('hidden', !this.settings.showFps);
    this.elFps.textContent = `128-TICK · ${snap.fps} FPS`;
    const ctrlHint = document.getElementById('hud-ctrl-hint');
    if (ctrlHint) {
      if (snap.pointerLocked) {
        ctrlHint.textContent = 'MOUSE LOCKED · LMB FIRE · RMB ALT · [ESC] MENU';
        ctrlHint.style.color = '';
      } else if (snap.pointerLockBlocked) {
        ctrlHint.textContent = 'IFRAME BLOCKS POINTER LOCK · USE FULL TAB';
        ctrlHint.style.color = 'var(--amber)';
      } else {
        ctrlHint.textContent = 'CLICK TO LOCK MOUSE · LMB FIRE · RMB ALT';
        ctrlHint.style.color = '';
      }
    }

    // Banner visibility
    const showBanner = snap.phase === 'freeze' || snap.phase === 'round_end' || snap.phase === 'match_end';
    this.elBanner.classList.toggle('hidden', !showBanner);
    if (showBanner) {
      this.elBannerTitle.textContent = snap.bannerTitle;
      this.elBannerSub.textContent = snap.bannerSub;
    }

    // Health & stance
    this.elHpNum.textContent = String(snap.hp);
    this.elHpNum.classList.toggle('low', snap.hp <= 30);
    this.elHpFill.style.width = `${Math.max(0, Math.min(100, (snap.hp / snap.maxHp) * 100))}%`;
    this.elHpFill.style.background = snap.hp <= 30 ? 'var(--danger)' : 'var(--ok-green)';
    this.elStance.textContent = snap.stance;
    this.elOpTag.textContent = snap.playerOpName;

    // Counter-strafe velocity gauge
    this.elVelBox.classList.toggle('hidden', !this.settings.showVelocityMeter);
    if (this.settings.showVelocityMeter) {
      const spd = Math.round(snap.speedUnits);
      this.elVelVal.textContent = `${spd} u/s`;
      this.elVelStatus.textContent = snap.counterStrafed ? 'PINPOINT' : 'MOVING';
      this.elVelStatus.className = `vel-status ${snap.counterStrafed ? 'accurate' : 'moving'}`;
      this.elVelFill.style.width = `${Math.min(100, (spd / 250) * 100)}%`;
      this.elVelFill.style.background = snap.counterStrafed ? 'var(--ok-green)' : 'var(--danger)';
    }

    // Weapon & ammo
    const def = WEAPON_DEFS[snap.weaponId];
    this.elWpnName.textContent = def.name;
    this.elMag.textContent = snap.reloading ? 'RLD' : String(snap.mag);
    this.elMag.classList.toggle('low', !snap.reloading && snap.mag <= Math.ceil(def.magSize * 0.25));
    this.elReserve.textContent = `/ ${snap.reserve}`;
    if (def.hasSuppressorToggle) {
      this.elWpnMode.textContent = `${snap.suppressed ? 'SUPPRESSED' : 'UNSUPPRESSED'} · RMB TOGGLE`;
    } else if (def.scopeZooms) {
      this.elWpnMode.textContent =
        snap.scopeZoom > 1 ? `SCOPED ${snap.scopeZoom.toFixed(1)}× · BOLT ACTION` : 'HIPFIRE · RMB MIL-DOT SCOPE';
    } else {
      this.elWpnMode.textContent = def.automatic ? 'FULL AUTO · LEARNABLE SPRAY' : 'SEMI-AUTO · 1-TAP PRECISION';
    }

    this.elSlotEls.forEach((el, id) => {
      el.classList.toggle('active', id === snap.weaponId);
    });

    // Sniper scope overlay vs crosshair
    const scoped = snap.scopeZoom > 1.05;
    this.scopeEl.classList.toggle('hidden', !scoped);
    this.crosshairEl.classList.toggle('hidden', scoped || this.menuOpen);
    if (scoped) {
      this.scopeZoomEl.textContent = `${snap.scopeZoom.toFixed(1)}× MIL-DOT`;
    } else {
      this.updateCrosshair(snap.crosshairSpreadPx, snap.crosshairRecoilX, snap.crosshairRecoilY);
    }

    // Killfeed (diff-checked so DOM only updates on change)
    const kfHash = snap.killFeed.map((k) => k.id).join(',');
    if (kfHash !== this.lastKillFeedHash) {
      this.lastKillFeedHash = kfHash;
      this.elKillFeed.innerHTML = snap.killFeed
        .map(
          (k) => `
          <div class="killfeed-row">
            <span class="${k.killerSide === 'SEAL' ? 'kf-seal' : 'kf-opfor'}">${this.escapeHtml(k.killer)}</span>
            <span class="kf-wpn">[${this.escapeHtml(k.weapon)}]</span>
            ${k.headshot ? '<span class="kf-hs">⊕ HS</span>' : ''}
            <span class="${k.killerSide === 'SEAL' ? 'kf-opfor' : 'kf-seal'}">${this.escapeHtml(k.victim)}</span>
          </div>`,
        )
        .join('');
    }

    // Tab Scoreboard
    this.scoreboardEl.classList.toggle('hidden', !snap.showScoreboard || this.menuOpen);
    if (snap.showScoreboard && !this.menuOpen) {
      const acc = snap.stats.shotsFired > 0 ? Math.round((snap.stats.shotsHit / snap.stats.shotsFired) * 100) : 0;
      const hs = snap.stats.kills > 0 ? Math.round((snap.stats.headshots / snap.stats.kills) * 100) : 0;
      this.elSbBody.innerHTML = `
        <tr>
          <td style="color:var(--seal-blue);font-weight:700;">YOU (SEAL)</td>
          <td>${this.escapeHtml(snap.playerOpName)}</td>
          <td>${snap.stats.kills}</td>
          <td>${snap.stats.deaths}</td>
          <td>${acc}%</td>
          <td>${hs}%</td>
        </tr>
        <tr>
          <td style="color:var(--opfor-sand);font-weight:700;">DUEL BOT (OPFOR)</td>
          <td>${this.escapeHtml(snap.botOpName)}</td>
          <td>${snap.stats.deaths}</td>
          <td>${snap.stats.kills}</td>
          <td>—</td>
          <td>—</td>
        </tr>
      `;
    }
  }

  private updateCrosshair(spreadPx: number, recoilX: number, recoilY: number): void {
    const color = this.settings.crosshairColor;
    const style = this.settings.crosshairStyle;
    const size = this.settings.crosshairSize;
    const thick = 2;
    const gap = style === 'dynamic' ? Math.round(this.settings.crosshairGap + spreadPx) : this.settings.crosshairGap;

    if (this.settings.crosshairFollowRecoil) {
      this.crosshairEl.style.transform = `translate(${recoilX.toFixed(1)}px, ${recoilY.toFixed(1)}px)`;
    } else {
      this.crosshairEl.style.transform = 'translate(0px, 0px)';
    }

    this.chDot.style.background = color;
    this.chDot.style.display = style === 'dot' ? 'block' : 'none';

    const showLines = style !== 'dot';
    for (const line of [this.chTop, this.chBot, this.chLeft, this.chRight]) {
      line.style.display = showLines ? 'block' : 'none';
      line.style.background = color;
    }
    if (!showLines) return;

    this.chTop.style.width = `${thick}px`;
    this.chTop.style.height = `${size}px`;
    this.chTop.style.left = `${-thick / 2}px`;
    this.chTop.style.top = `${-(gap + size)}px`;

    this.chBot.style.width = `${thick}px`;
    this.chBot.style.height = `${size}px`;
    this.chBot.style.left = `${-thick / 2}px`;
    this.chBot.style.top = `${gap}px`;

    this.chLeft.style.width = `${size}px`;
    this.chLeft.style.height = `${thick}px`;
    this.chLeft.style.left = `${-(gap + size)}px`;
    this.chLeft.style.top = `${-thick / 2}px`;

    this.chRight.style.width = `${size}px`;
    this.chRight.style.height = `${thick}px`;
    this.chRight.style.left = `${gap}px`;
    this.chRight.style.top = `${-thick / 2}px`;
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (m) => {
      switch (m) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }
}
