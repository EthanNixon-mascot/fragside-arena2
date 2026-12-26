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

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.bindEvents();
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
      // Request raw unadjusted mouse input first (CS-style raw input), falling back to standard Pointer Lock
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
      if (!this.gameplayActive) return;

      if (this.pointerLocked) {
        const mx = Math.max(-280, Math.min(280, e.movementX));
        const my = Math.max(-280, Math.min(280, e.movementY));
        this.mouseDX += mx;
        this.mouseDY += my;
        return;
      }

      // Pause unlocked mouse-look while hovering clickable HUD buttons (e.g. MENU / OPERATORS)
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('.hud-action-btn')) {
        this.hasLastClient = false;
        this.edgeTurnYawRate = 0;
        return;
      }

      // Unlocked fallback (when a preview iframe sandbox blocks Pointer Lock)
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

      // Smooth continuous edge-turn within outer 12% of viewport width (allows 360° turning without Pointer Lock)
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

    // Request Pointer Lock on both click and mousedown (click is required by Safari/Firefox)
    this.canvas.addEventListener('click', () => {
      if (!this.gameplayActive) return;
      if (!this.pointerLocked) {
        this.requestPointerLock();
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.gameplayActive) return;

      // Request Pointer Lock FIRST before window.focus() so user activation is preserved
      if (!this.pointerLocked) {
        this.requestPointerLock();
      }
      window.focus();

      if (e.button === 0) {
        this.state.fire = true;
        this.fireJustPressed = true;
      } else if (e.button === 2) {
        // Right-click is ALWAYS dedicated to tactical secondary fire (M4A1 suppressor / AWM scope)
        this.state.altFire = true;
        this.altFireJustPressed = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.state.fire = false;
      if (e.button === 2) this.state.altFire = false;
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.gameplayActive) e.preventDefault();
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.gameplayActive) return;
        if (Math.abs(e.deltaY) > 4) {
          this.wheelDelta = e.deltaY > 0 ? 1 : -1;
        }
      },
      { passive: true },
    );

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Tab' && this.gameplayActive) {
        e.preventDefault();
        this.state.scoreboard = true;
        return;
      }

      if (e.code === 'KeyM' && !e.repeat) {
        this.onQuickOperatorMenu?.();
        return;
      }

      if ((e.code === 'Escape' || e.code === 'KeyP' || e.code === 'Backquote') && !e.repeat) {
        e.preventDefault();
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

      switch (e.code) {
        case 'KeyW':
          this.state.forward = true;
          break;
        case 'KeyS':
          this.state.backward = true;
          break;
        case 'KeyA':
          this.state.left = true;
          break;
        case 'KeyD':
          this.state.right = true;
          break;
        case 'ArrowLeft':
          e.preventDefault();
          this.state.lookLeft = true;
          break;
        case 'ArrowRight':
          e.preventDefault();
          this.state.lookRight = true;
          break;
        case 'ArrowUp':
          e.preventDefault();
          this.state.lookUp = true;
          break;
        case 'ArrowDown':
          e.preventDefault();
          this.state.lookDown = true;
          break;
        case 'Space':
          e.preventDefault();
          if (!this.state.jump) this.jumpBuffered = true;
          this.state.jump = true;
          break;
        case 'ControlLeft':
        case 'ControlRight':
        case 'KeyC':
          this.state.crouch = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.state.walk = true;
          break;
        case 'KeyR':
          if (!e.repeat) this.reloadJustPressed = true;
          this.state.reload = true;
          break;
        case 'KeyF':
          if (!e.repeat) this.onInspect?.();
          break;
        case 'Digit1':
          this.weaponSlotRequest = 0;
          break;
        case 'Digit2':
          this.weaponSlotRequest = 1;
          break;
        case 'Digit3':
          this.weaponSlotRequest = 2;
          break;
        case 'Digit4':
          this.weaponSlotRequest = 3;
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      switch (e.code) {
        case 'Tab':
          this.state.scoreboard = false;
          break;
        case 'KeyW':
          this.state.forward = false;
          break;
        case 'KeyS':
          this.state.backward = false;
          break;
        case 'KeyA':
          this.state.left = false;
          break;
        case 'KeyD':
          this.state.right = false;
          break;
        case 'ArrowLeft':
          this.state.lookLeft = false;
          break;
        case 'ArrowRight':
          this.state.lookRight = false;
          break;
        case 'ArrowUp':
          this.state.lookUp = false;
          break;
        case 'ArrowDown':
          this.state.lookDown = false;
          break;
        case 'Space':
          this.state.jump = false;
          break;
        case 'ControlLeft':
        case 'ControlRight':
        case 'KeyC':
          this.state.crouch = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.state.walk = false;
          break;
        case 'KeyR':
          this.state.reload = false;
          break;
      }
    });

    window.addEventListener('blur', () => {
      this.clearAll();
    });
  }
}
