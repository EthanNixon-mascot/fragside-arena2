import { DEFAULT_KEYBINDS, type BindableAction, type KeyBindings } from './Settings';

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  crouch: boolean;
  walk: boolean;
  fire: boolean;
  altFire: boolean;
  reload: boolean;
  scoreboard: boolean;
  lookLeft: boolean;
  lookRight: boolean;
  lookUp: boolean;
  lookDown: boolean;
}

export class InputManager {
  readonly state: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    crouch: false,
    walk: false,
    fire: false,
    altFire: false,
    reload: false,
    scoreboard: false,
    lookLeft: false,
    lookRight: false,
    lookUp: false,
    lookDown: false,
  };

  private bindings: KeyBindings = { ...DEFAULT_KEYBINDS };
  private captureMode = false;

  private mouseDX = 0;
  private mouseDY = 0;
  private pointerLocked = false;
  private pointerLockBlocked = false;
  private gameplayActive = false;

  // Free mouse-look fallback when an embedded preview iframe blocks Pointer Lock
  private hasLastClient = false;
  private lastClientX = 0;
  private lastClientY = 0;
  private edgeTurnYawRate = 0;
  private lastPauseToggleMs = 0;

  private jumpBuffered = false;
  private fireJustPressed = false;
  private altFireJustPressed = false;
  private reloadJustPressed = false;
  private weaponSlotRequest: number | null = null;
  private wheelDelta = 0;
  private onPauseToggle?: () => void;
  private onPointerLockLost?: () => void;
  private onQuickOperatorMenu?: () => void;
  private onInspect?: () => void;

  constructor(private readonly canvas: HTMLCanvasElement, initialBindings?: KeyBindings) {
    if (initialBindings) {
      this.bindings = { ...DEFAULT_KEYBINDS, ...initialBindings };
    }
    this.bindEvents();
  }

  setBindings(bindings: KeyBindings): void {
    this.bindings = { ...DEFAULT_KEYBINDS, ...bindings };
    this.clearAll();
  }

  setCaptureMode(capturing: boolean): void {
    this.captureMode = capturing;
  }

  setCallbacks(cbs: {
    onPauseToggle?: () => void;
    onPointerLockLost?: () => void;
    onQuickOperatorMenu?: () => void;
    onInspect?: () => void;
  }): void {
    this.onPauseToggle = cbs.onPauseToggle;
    this.onPointerLockLost = cbs.onPointerLockLost;
    this.onQuickOperatorMenu = cbs.onQuickOperatorMenu;
    this.onInspect = cbs.onInspect;
  }

  setGameplayActive(active: boolean): void {
    if (this.gameplayActive === active) return;
    this.gameplayActive = active;
    this.canvas.classList.toggle('gameplay-active', active);
    this.hasLastClient = false;
    this.edgeTurnYawRate = 0;
    if (!active) {
      this.clearAll();
    }
  }

  isLocked(): boolean {
    return this.pointerLocked;
  }

  isPointerLockBlocked(): boolean {
    return this.pointerLockBlocked;
  }

  isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  /** Returns -1..+1 smooth yaw turn rate when unlocked cursor sits near left/right viewport edge */
  getEdgeTurnYawRate(): number {
    return this.pointerLocked || !this.gameplayActive ? 0 : this.edgeTurnYawRate;
  }

  requestPointerLock(): void {
    if (document.pointerLockElement === this.canvas) return;
    const req = this.canvas.requestPointerLock as
      | ((opts?: { unadjustedMovement?: boolean }) => Promise<void> | void)
      | undefined;
    if (!req) {
      this.pointerLockBlocked = true;
      return;
    }

    const fallbackPlain = () => {
      try {
        const res2 = req.call(this.canvas);
        if (res2 && typeof (res2 as Promise<void>).catch === 'function') {
          (res2 as Promise<void>).catch(() => {
            this.pointerLockBlocked = true;
          });
        }
      } catch {
        this.pointerLockBlocked = true;
      }
    };

    try {
      const res = req.call(this.canvas, { unadjustedMovement: true });
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch((err: unknown) => {
          const name = (err as { name?: string } | null)?.name ?? '';
          if (name === 'NotSupportedError') {
            fallbackPlain();
          } else {
            this.pointerLockBlocked = true;
          }
        });
      }
    } catch {
      fallbackPlain();
    }
  }

  exitPointerLock(): void {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore
    }
  }

  consumeMouseDelta(): { dx: number; dy: number } {
    const dx = this.mouseDX;
    const dy = this.mouseDY;
    this.mouseDX = 0;
    this.mouseDY = 0;
    return { dx, dy };
  }

  consumeJumpBuffer(): boolean {
    const v = this.jumpBuffered;
    this.jumpBuffered = false;
    return v;
  }

  consumeFireJustPressed(): boolean {
    const v = this.fireJustPressed;
    this.fireJustPressed = false;
    return v;
  }

  consumeAltFireJustPressed(): boolean {
    const v = this.altFireJustPressed;
    this.altFireJustPressed = false;
    return v;
  }

  consumeReloadJustPressed(): boolean {
    const v = this.reloadJustPressed;
    this.reloadJustPressed = false;
    return v;
  }

  consumeWeaponSlot(): number | null {
    const s = this.weaponSlotRequest;
    this.weaponSlotRequest = null;
    return s;
  }

  consumeWheelStep(): number {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }

  clearAll(): void {
    Object.keys(this.state).forEach((k) => {
      this.state[k as keyof InputState] = false;
    });
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.edgeTurnYawRate = 0;
    this.hasLastClient = false;
    this.jumpBuffered = false;
    this.fireJustPressed = false;
    this.altFireJustPressed = false;
    this.reloadJustPressed = false;
  }

  private matchesAction(action: BindableAction, code: string): boolean {
    return this.bindings[action] === code;
  }

  private handleInputDown(code: string, repeat: boolean, preventDefault?: () => void): void {
    if (this.captureMode) return;

    if (this.matchesAction('scoreboard', code) && this.gameplayActive) {
      preventDefault?.();
      this.state.scoreboard = true;
      return;
    }

    if (this.matchesAction('operators', code) && !repeat) {
      preventDefault?.();
      this.onQuickOperatorMenu?.();
      return;
    }

    if ((code === 'Escape' || this.matchesAction('menu', code) || code === 'Backquote') && !repeat) {
      preventDefault?.();
      if (this.pointerLocked) {
        this.exitPointerLock();
        return;
      }
      if (performance.now() - this.lastPauseToggleMs < 150) return;
      this.lastPauseToggleMs = performance.now();
      this.onPauseToggle?.();
      return;
    }

    if (!this.gameplayActive) return;

    if (this.matchesAction('forward', code)) this.state.forward = true;
    if (this.matchesAction('backward', code)) this.state.backward = true;
    if (this.matchesAction('left', code)) this.state.left = true;
    if (this.matchesAction('right', code)) this.state.right = true;

    if (this.matchesAction('jump', code)) {
      preventDefault?.();
      if (!this.state.jump) this.jumpBuffered = true;
      this.state.jump = true;
    }
    if (this.matchesAction('crouch', code)) this.state.crouch = true;
    if (this.matchesAction('walk', code)) this.state.walk = true;

    if (this.matchesAction('fire', code)) {
      this.state.fire = true;
      if (!repeat) this.fireJustPressed = true;
    }
    if (this.matchesAction('altFire', code)) {
      this.state.altFire = true;
      if (!repeat) this.altFireJustPressed = true;
    }
    if (this.matchesAction('reload', code)) {
      if (!repeat) this.reloadJustPressed = true;
      this.state.reload = true;
    }
    if (this.matchesAction('inspect', code) && !repeat) {
      this.onInspect?.();
    }

    if (this.matchesAction('slot1', code)) this.weaponSlotRequest = 0;
    if (this.matchesAction('slot2', code)) this.weaponSlotRequest = 1;
    if (this.matchesAction('slot3', code)) this.weaponSlotRequest = 2;
    if (this.matchesAction('slot4', code)) this.weaponSlotRequest = 3;

    // Keep arrow keys as optional look keys
    if (code === 'ArrowLeft') {
      preventDefault?.();
      this.state.lookLeft = true;
    } else if (code === 'ArrowRight') {
      preventDefault?.();
      this.state.lookRight = true;
    } else if (code === 'ArrowUp') {
      preventDefault?.();
      this.state.lookUp = true;
    } else if (code === 'ArrowDown') {
      preventDefault?.();
      this.state.lookDown = true;
    }
  }

  private handleInputUp(code: string): void {
    if (this.matchesAction('scoreboard', code)) this.state.scoreboard = false;
    if (this.matchesAction('forward', code)) this.state.forward = false;
    if (this.matchesAction('backward', code)) this.state.backward = false;
    if (this.matchesAction('left', code)) this.state.left = false;
    if (this.matchesAction('right', code)) this.state.right = false;
    if (this.matchesAction('jump', code)) this.state.jump = false;
    if (this.matchesAction('crouch', code)) this.state.crouch = false;
    if (this.matchesAction('walk', code)) this.state.walk = false;
    if (this.matchesAction('fire', code)) this.state.fire = false;
    if (this.matchesAction('altFire', code)) this.state.altFire = false;
    if (this.matchesAction('reload', code)) this.state.reload = false;

    if (code === 'ArrowLeft') this.state.lookLeft = false;
    else if (code === 'ArrowRight') this.state.lookRight = false;
    else if (code === 'ArrowUp') this.state.lookUp = false;
    else if (code === 'ArrowDown') this.state.lookDown = false;
  }

  private bindEvents(): void {
    document.addEventListener('pointerlockchange', () => {
      const wasLocked = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked) {
        this.pointerLockBlocked = false;
      }
      this.hasLastClient = false;
      this.edgeTurnYawRate = 0;
      if (wasLocked && !this.pointerLocked) {
        this.clearAll();
        this.lastPauseToggleMs = performance.now();
        this.onPointerLockLost?.();
      }
    });

    document.addEventListener('pointerlockerror', () => {
      this.pointerLockBlocked = true;
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.gameplayActive || this.captureMode) return;

      if (this.pointerLocked) {
        const mx = Math.max(-280, Math.min(280, e.movementX));
        const my = Math.max(-280, Math.min(280, e.movementY));
        this.mouseDX += mx;
        this.mouseDY += my;
        return;
      }

      // Pause unlocked mouse-look while hovering clickable HUD buttons
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('.hud-action-btn')) {
        this.hasLastClient = false;
        this.edgeTurnYawRate = 0;
        return;
      }

      // Unlocked fallback when a preview iframe sandbox blocks Pointer Lock
      if (!this.hasLastClient) {
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
        this.hasLastClient = true;
      } else {
        const dx = e.clientX - this.lastClientX;
        const dy = e.clientY - this.lastClientY;
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
        this.mouseDX += Math.max(-180, Math.min(180, dx * 1.65));
        this.mouseDY += Math.max(-180, Math.min(180, dy * 1.35));
      }

      const vw = Math.max(320, window.innerWidth);
      const edgePx = vw * 0.12;
      if (e.clientY > 78 && e.clientX < edgePx) {
        this.edgeTurnYawRate = -((edgePx - e.clientX) / edgePx);
      } else if (e.clientY > 78 && e.clientX > vw - edgePx) {
        this.edgeTurnYawRate = (e.clientX - (vw - edgePx)) / edgePx;
      } else {
        this.edgeTurnYawRate = 0;
      }
    });

    document.addEventListener('mouseleave', () => {
      this.hasLastClient = false;
      this.edgeTurnYawRate = 0;
    });

    this.canvas.addEventListener('click', () => {
      if (!this.gameplayActive || this.captureMode) return;
      if (!this.pointerLocked) {
        this.requestPointerLock();
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.gameplayActive || this.captureMode) return;

      if (!this.pointerLocked) {
        this.requestPointerLock();
      }
      window.focus();

      const code = `Mouse${e.button}`;
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
      }
      this.handleInputDown(code, false, () => e.preventDefault());
    });

    window.addEventListener('mouseup', (e) => {
      this.handleInputUp(`Mouse${e.button}`);
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.gameplayActive) e.preventDefault();
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.gameplayActive || this.captureMode) return;
        if (Math.abs(e.deltaY) <= 2) return;

        const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
        const isBound = (Object.values(this.bindings) as string[]).includes(code);
        if (isBound) {
          e.preventDefault();
          // Trigger momentary press + immediate release so mwheeldown jump / fire / slots work cleanly!
          this.handleInputDown(code, false, () => e.preventDefault());
          this.handleInputUp(code);
          return;
        }

        if (Math.abs(e.deltaY) > 4) {
          this.wheelDelta = e.deltaY > 0 ? 1 : -1;
        }
      },
      { passive: false },
    );

    window.addEventListener('keydown', (e) => {
      if (this.captureMode) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      this.handleInputDown(e.code, e.repeat, () => e.preventDefault());
    });

    window.addEventListener('keyup', (e) => {
      this.handleInputUp(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearAll();
    });
  }
}
