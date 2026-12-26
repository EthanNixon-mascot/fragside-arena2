import './styles/main.css';
import * as THREE from 'three';
import { AssetManager } from './core/AssetManager';
import { AudioEngine, type SurfaceType } from './core/AudioEngine';
import { InputManager } from './core/InputManager';
import { loadSettings, saveSettings, type GameSettings } from './core/Settings';
import { CollisionWorld } from './physics/CollisionWorld';
import { buildArenaCrossroads, type ArenaData } from './world/ArenaCrossroads';
import { EffectsManager } from './world/EffectsManager';
import {
  WEAPON_DEFS,
  WEAPON_ORDER,
  sampleSprayPattern,
  type WeaponId,
} from './weapons/WeaponDefs';
import { ViewModel } from './weapons/ViewModel';
import { OperatorRegistry } from './characters/OperatorRegistry';
import type { HitZone } from './characters/OperatorRig';
import { PlayerController } from './player/PlayerController';
import { DuelBot } from './bot/DuelBot';
import { MatchManager } from './game/MatchManager';
import { UIManager } from './ui/UIManager';

const FIXED_DT = 1 / 128; // Competitive 128-tick simulation with full per-frame raw input & sub-tick interpolation

interface WeaponRuntimeState {
  mag: number;
  reserve: number;
  suppressed: boolean;
}

class ArenaGame {
  private readonly canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;

  private settings: GameSettings = loadSettings();
  private readonly assets = new AssetManager();
  private readonly audio = new AudioEngine();
  private readonly input = new InputManager(this.canvas, this.settings.keybinds);
  private readonly registry = new OperatorRegistry();
  private readonly match = new MatchManager();
  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpEyePos = new THREE.Vector3();

  private ui!: UIManager;
  private effects!: EffectsManager;
  private viewModel!: ViewModel;
  private arena!: ArenaData;
  private player!: PlayerController;
  private bot!: DuelBot;

  // Player combat state
  private playerHp = 100;
  private playerAlive = true;
  private currentWeapon: WeaponId = 'm4a1';
  private weaponStates: Record<WeaponId, WeaponRuntimeState> = {
    m4a1: { mag: 30, reserve: 90, suppressed: true },
    ak47: { mag: 30, reserve: 90, suppressed: false },
    awm: { mag: 5, reserve: 25, suppressed: false },
    p226: { mag: 12, reserve: 48, suppressed: false },
  };
  private fireCooldown = 0;
  private drawTimer = 0;
  private reloadTimer = 0;
  private reloadTotal = 0;
  private sprayIndex = 0;
  private recoilPunchPitch = 0;
  private recoilPunchYaw = 0;
  private fireBloomPx = 0;
  private scopeStage = 0; // 0 = hip, 1 = zoom1, 2 = zoom2
  private practiceRespawnTimer = 0;

  // Frame loop timing & FPS telemetry
  private accumulator = 0;
  private lastFrameTime = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private shadowAccum = 0;
  private lastMouseDX = 0;
  private lastMouseDY = 0;

  private isSoftwareGpu = false;
  private menuRenderedOnce = false;
  private stillPreviewMode = false;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.assets.setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    // Detect software WebGL renderers (e.g. SwiftShader / llvmpipe) to keep frame pacing responsive
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpuStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      this.isSoftwareGpu = /swiftshader|llvmpipe|software/i.test(gpuStr);
    } catch {
      this.isSoftwareGpu = false;
    }

    this.camera = new THREE.PerspectiveCamera(this.settings.fov, window.innerWidth / window.innerHeight, 0.05, 180);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // SOCOM 2 atmospheric distance haze & gritty late-afternoon military palette
    this.scene.background = new THREE.Color(0x888174);
    this.scene.fog = new THREE.FogExp2(0x8f8778, 0.0145);

    const hemi = new THREE.HemisphereLight(0xa3aeb5, 0x5c5344, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffdfb5, 2.55);
    this.sunLight.position.set(22, 30, 16);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.left = -28;
    this.sunLight.shadow.camera.right = 28;
    this.sunLight.shadow.camera.top = 28;
    this.sunLight.shadow.camera.bottom = -28;
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 90;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    this.applyGraphicsSettings();
    window.addEventListener('resize', () => this.onResize());
  }

  async boot(): Promise<void> {
    this.ui = new UIManager(this.assets, this.registry, this.settings, {
      onResumePlay: () => {
        this.input.requestPointerLock();
        void this.audio.init();
        this.audio.setVolume(this.settings.masterVolume);
        this.input.setGameplayActive(true);
        window.focus();
      },
      onStartNewMatch: (mode, difficulty) => {
        this.input.requestPointerLock();
        this.settings.gameMode = mode;
        this.settings.botDifficulty = difficulty;
        saveSettings(this.settings);
        void this.audio.init();
        this.startNewMatch();
        this.input.setGameplayActive(true);
        window.focus();
      },
      onExitToMainMenu: () => {
        if (this.input.isLocked()) {
          this.input.exitPointerLock();
        }
        this.input.setGameplayActive(false);
        this.setScopeStage(0);
        this.startNewMatch();
      },
      onSettingsChanged: (next) => {
        this.settings = next;
        saveSettings(next);
        this.input.setBindings(next.keybinds);
        this.applyGraphicsSettings();
        this.audio.setVolume(next.masterVolume);
        this.updateCameraFov();
      },
      onSelectPlayerOperator: () => {
        // Player operator metadata updates immediately (visible in HUD/scoreboard & Phase 2 multiplayer)
      },
      onSelectBotOperator: (entry) => {
        void this.bot.setOperator(entry);
      },
      onCustomModelUploaded: async (file) => {
        const entry = this.registry.registerCustomUpload(file);
        return entry;
      },
      onOpenMenu: () => {
        if (this.input.isLocked()) {
          this.input.exitPointerLock();
        }
        this.input.setGameplayActive(false);
        this.ui.openMenu('deploy');
      },
      onOpenOperators: () => {
        if (this.input.isLocked()) {
          this.input.exitPointerLock();
        }
        this.input.setGameplayActive(false);
        this.ui.openMenu('operators');
      },
      onSetKeybindCapture: (capturing) => {
        this.input.setCaptureMode(capturing);
      },
    });

    try {
      this.ui.setLoadingProgress(12, 'INITIALIZING 64-TICK COLLISION SOLVER...');
      const collisionWorld = new CollisionWorld();

      this.ui.setLoadingProgress(25, 'LOADING SOCOM 2 SKYBOX & IBL...');
      try {
        const envTex = await this.assets.loadHDRI('./assets/hdri/industrial_sunset_02_puresky_1k.hdr', this.renderer);
        this.scene.environment = envTex;
        this.scene.background = envTex;
        this.scene.backgroundBlurriness = 0.08;
        this.scene.backgroundIntensity = 0.86;
      } catch {
        // Fallback background color already set
      }

      this.ui.setLoadingProgress(45, 'CONSTRUCTING ARENA_CROSSROADS & CC0 PROPS...');
      this.effects = new EffectsManager(this.scene);
      this.arena = await buildArenaCrossroads(this.scene, this.assets, collisionWorld);

      this.ui.setLoadingProgress(68, 'LOADING REALISTIC GLOVED-ARM WEAPONS...');
      this.viewModel = new ViewModel(this.camera);
      await this.viewModel.loadAll(this.assets);
      this.viewModel.setSuppressorVisible(this.weaponStates.m4a1.suppressed);

      this.ui.setLoadingProgress(84, 'LOADING TACTICAL OPERATOR ROSTER & AUDIO...');
      await Promise.all([
        this.registry.loadManifest(),
        this.assets.loadGLTF('./assets/models/operators/soldier_tac.glb').catch(() => null),
        this.assets.loadGLTF('./assets/models/operators/soldier_bamen.glb').catch(() => null),
        this.assets.loadGLTF('./assets/models/weapons/world_m4a1.glb').catch(() => null),
        this.assets.loadGLTF('./assets/models/weapons/world_ak47.glb').catch(() => null),
        this.audio.prefetchRawAudio(),
      ]);
      this.player = new PlayerController(collisionWorld);
      this.bot = new DuelBot(this.scene, this.assets, collisionWorld);
      this.bot.setWaypoints(this.arena.botWaypoints);
      const botOp = this.registry.getById(this.settings.botOperatorId);
      await this.bot.setOperator(botOp).catch(() => {});

      // Wire input menu/inspect hooks
      this.input.setCallbacks({
        onPointerLockLost: () => {
          if (!this.ui.isMenuOpen()) {
            this.input.setGameplayActive(false);
            this.ui.openMenu('deploy');
          }
        },
        onPauseToggle: () => {
          if (this.ui.isMenuOpen()) {
            this.ui.closeMenu();
            this.input.setGameplayActive(true);
            window.focus();
            this.input.requestPointerLock();
          } else {
            this.input.setGameplayActive(false);
            this.ui.openMenu('deploy');
          }
        },
        onQuickOperatorMenu: () => {
          if (this.input.isLocked()) {
            this.input.exitPointerLock();
          }
          this.input.setGameplayActive(false);
          this.ui.openMenu('operators');
        },
        onInspect: () => {
          if (this.playerAlive && this.reloadTimer <= 0 && this.scopeStage === 0) {
            this.viewModel.triggerInspect();
          }
        },
      });

      this.ui.setLoadingProgress(100, 'READY FOR DEPLOYMENT');
      this.startNewMatch();
      this.ui.finishLoading();

      const params = new URLSearchParams(window.location.search);
      this.stillPreviewMode = params.get('still') === '1';
      const reqWeapon = params.get('weapon') as WeaponId | null;
      if (reqWeapon && WEAPON_ORDER.includes(reqWeapon)) {
        this.equipWeapon(reqWeapon);
        this.drawTimer = 0;
      }
      if (params.get('deploy') === '1') {
        this.ui.closeMenu();
        this.input.setGameplayActive(true);
        this.match.phase = 'live';
        this.match.phaseTimer = 0;
      }

      this.lastFrameTime = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.ui.setLoadingProgress(100, `BOOT ERROR: ${msg}`);
      console.error('[Arena2 Boot Error]', err);
    }
  }

  private applyGraphicsSettings(): void {
    const q = this.settings.graphicsQuality;
    const maxDpr = this.isSoftwareGpu
      ? 1.0
      : q === 'high'
        ? Math.min(window.devicePixelRatio, 1.5)
        : q === 'medium'
          ? 1.0
          : 0.85;
    this.renderer.setPixelRatio(maxDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    const shadowSize = this.isSoftwareGpu ? 512 : q === 'high' ? 1536 : q === 'medium' ? 1024 : 512;
    // Update shadows on demand (~30Hz in loop) instead of every 240-500Hz render frame!
    this.renderer.shadowMap.autoUpdate = false;
    if (this.sunLight.shadow.mapSize.width !== shadowSize) {
      this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.menuRenderedOnce = false;
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.applyGraphicsSettings();
  }

  private startNewMatch(): void {
    this.effects.clearDecals();
    this.match.resetMatch(this.settings.gameMode);
    this.resetRoundEntities();
  }

  private resetRoundEntities(): void {
    this.playerHp = 100;
    this.playerAlive = true;
    this.sprayIndex = 0;
    this.recoilPunchPitch = 0;
    this.recoilPunchYaw = 0;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.setScopeStage(0);

    // Refill magazines for fresh round
    for (const id of WEAPON_ORDER) {
      this.weaponStates[id].mag = WEAPON_DEFS[id].magSize;
      this.weaponStates[id].reserve = WEAPON_DEFS[id].reserveAmmo;
    }

    this.player.teleport(this.arena.sealSpawn.position, this.arena.sealSpawn.yaw);

    if (this.settings.gameMode === 'aim_practice') {
      this.bot.spawnAt(new THREE.Vector3(0, 0, -4.5), 0, this.arena.botCoverNodes);
    } else {
      this.bot.spawnAt(this.arena.opforSpawn.position, this.arena.opforSpawn.yaw, this.arena.botCoverNodes);
    }
  }

  private equipWeapon(id: WeaponId): void {
    if (id === this.currentWeapon) return;
    this.currentWeapon = id;
    this.reloadTimer = 0;
    this.sprayIndex = 0;
    this.setScopeStage(0);
    this.drawTimer = WEAPON_DEFS[id].drawTime;
    this.viewModel.equip(id, true);
    if (id === 'm4a1') {
      this.viewModel.setSuppressorVisible(this.weaponStates.m4a1.suppressed);
    }
    this.audio.playEquip();
  }

  private setScopeStage(stage: number): void {
    const def = WEAPON_DEFS[this.currentWeapon];
    const maxStages = def.scopeZooms ? def.scopeZooms.length : 0;
    this.scopeStage = Math.max(0, Math.min(maxStages, stage));
    this.viewModel.setScoped(this.scopeStage > 0);
    this.updateCameraFov();
  }

  private getCurrentZoom(): number {
    const def = WEAPON_DEFS[this.currentWeapon];
    if (!def.scopeZooms || this.scopeStage === 0) return 1.0;
    return def.scopeZooms[this.scopeStage - 1] ?? 1.0;
  }

  private updateCameraFov(): void {
    const zoom = this.getCurrentZoom();
    this.camera.fov = this.settings.fov / zoom;
    this.camera.updateProjectionMatrix();
  }

  private computeCurrentSpreadDeg(): number {
    const def = WEAPON_DEFS[this.currentWeapon];
    const speedRatio = Math.min(1.15, this.player.getHorizontalSpeedUnits() / def.moveSpeedUnits);
    if (!this.player.grounded) {
      return def.airSpreadDeg;
    }
    // Counter-strafed threshold: zero movement penalty below 52 u/s!
    const base = this.player.crouching ? def.crouchSpreadDeg : def.standingSpreadDeg;
    const unscopedSniperPenalty = this.currentWeapon === 'awm' && this.scopeStage === 0 ? 4.8 : 0;
    if (this.player.isCounterStrafed()) {
      return base + unscopedSniperPenalty;
    }
    const effectiveMove = Math.max(0, (speedRatio - 0.22) / 0.78);
    return base + unscopedSniperPenalty + effectiveMove * effectiveMove * def.moveSpreadDeg;
  }

  private startReload(): void {
    const def = WEAPON_DEFS[this.currentWeapon];
    const st = this.weaponStates[this.currentWeapon];
    if (this.reloadTimer > 0 || st.mag >= def.magSize || st.reserve <= 0) return;
    this.setScopeStage(0);
    this.reloadTotal = def.reloadTime;
    this.reloadTimer = def.reloadTime;
    this.sprayIndex = 0;
    this.audio.playReload(def.reloadTime);
  }

  private firePlayerWeapon(): void {
    const def = WEAPON_DEFS[this.currentWeapon];
    const st = this.weaponStates[this.currentWeapon];

    if (st.mag <= 0) {
      this.audio.playDryFire();
      this.fireCooldown = 0.22;
      if (st.reserve > 0) this.startReload();
      return;
    }

    st.mag--;
    this.fireCooldown = 60 / def.rpm;
    this.match.recordPlayerShot();

    // Sample deterministic CS spray pattern BEFORE incrementing index
    const prevPt = sampleSprayPattern(def, Math.max(0, this.sprayIndex - 1));
    const curPt = sampleSprayPattern(def, this.sprayIndex);
    const spreadDeg = this.computeCurrentSpreadDeg();

    // Advance deterministic recoil index
    this.sprayIndex = Math.min(def.sprayPattern.length - 1, this.sprayIndex + 1);

    // Visual camera recoil kick + crisp crosshair firing bloom
    const dPitch = Math.max(0.26, curPt.pitch - prevPt.pitch);
    const dYaw = curPt.yaw - prevPt.yaw;
    this.recoilPunchPitch = Math.min(9.5, this.recoilPunchPitch + dPitch * def.cameraKickScale);
    this.recoilPunchYaw += dYaw * def.cameraKickScale * 0.65;
    this.fireBloomPx = Math.min(24, this.fireBloomPx + (def.automatic ? 7.5 : 9.5));

    // Compute exact hitscan bullet direction from eye + deterministic spray + tiny spread
    const eyePos = this.player.getEyePosition();
    const totalPitchRad = ((curPt.pitch + (Math.random() - 0.5) * 2 * spreadDeg) * Math.PI) / 180;
    const totalYawRad = ((curPt.yaw + (Math.random() - 0.5) * 2 * spreadDeg) * Math.PI) / 180;

    const euler = new THREE.Euler(
      this.player.pitch + totalPitchRad,
      this.player.yaw + totalYawRad,
      0,
      'YXZ',
    );
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(euler).normalize();

    // Raycast against world geometry AND bot anatomical hitboxes
    this.raycaster.set(eyePos, dir);
    this.raycaster.far = 140;

    const worldHits = this.raycaster.intersectObjects(this.arena.shootableMeshes, false);
    const botHits = this.bot.alive
      ? this.raycaster.intersectObjects(this.bot.getHitboxes(), false)
      : [];

    const firstWorld = worldHits[0];
    const firstBot = botHits[0];

    const muzzlePos = this.viewModel.getMuzzleWorldPosition();
    const suppressed = Boolean(def.hasSuppressorToggle && st.suppressed);

    // Audio & ViewModel feedback
    this.audio.playShot(this.currentWeapon, suppressed, 0);
    if (this.currentWeapon === 'awm') {
      this.audio.playBoltCycle();
      // Unscope briefly during bolt cycle (classic CS AWP rhythm!)
      if (this.scopeStage > 0) this.setScopeStage(0);
    } else {
      this.audio.playShellCasing();
    }

    this.viewModel.triggerFire(this.currentWeapon === 'awm' ? 1.8 : this.currentWeapon === 'ak47' ? 1.25 : 0.95, suppressed);
    this.effects.flashMuzzleLight(muzzlePos, suppressed);

    // Eject physical spinning brass casing
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    if (this.scopeStage === 0) {
      this.effects.spawnShellCasing(this.viewModel.getEjectionWorldPosition(), rightVec, upVec);
    }

    const hitBot = firstBot && (!firstWorld || firstBot.distance < firstWorld.distance);

    if (hitBot && firstBot) {
      const zone = (firstBot.object.userData.hitZone as HitZone) ?? 'chest';
      const mult =
        zone === 'head'
          ? def.headMultiplier
          : zone === 'stomach'
            ? def.stomachMultiplier
            : zone === 'limbs'
              ? def.limbMultiplier
              : 1.0;
      const damage = Math.round(def.damageBody * mult);
      const isHead = zone === 'head';

      this.effects.spawnTracer(muzzlePos, firstBot.point, false);
      const hitNormal = dir.clone().negate();
      this.effects.spawnImpact(firstBot.point, hitNormal, isHead ? 'head' : 'flesh');

      this.match.recordPlayerHit(damage);
      this.ui.triggerHitmarker(isHead);
      if (isHead) this.audio.playHeadshotDink();
      else this.audio.playBodyHit();

      const res = this.bot.applyDamage(damage, zone);
      if (res.killed) {
        const playerOp = this.registry.getById(this.settings.playerOperatorId);
        const botOp = this.registry.getById(this.settings.botOperatorId);
        this.match.endRound('player', def.shortName, isHead, playerOp.name, botOp.name);
        if (this.settings.gameMode === 'aim_practice') {
          this.practiceRespawnTimer = 1.1;
        } else {
          this.audio.playRadioBeep('round_win');
        }
      }
    } else if (firstWorld) {
      const surface = (firstWorld.object.userData.surface as SurfaceType) ?? 'concrete';
      const normal = firstWorld.face
        ? firstWorld.face.normal.clone().transformDirection(firstWorld.object.matrixWorld).normalize()
        : dir.clone().negate();
      this.effects.spawnTracer(muzzlePos, firstWorld.point, false);
      this.effects.spawnImpact(firstWorld.point, normal, surface);
      this.audio.playImpact(surface, firstWorld.distance);
    } else {
      const farPt = eyePos.clone().addScaledVector(dir, 90);
      this.effects.spawnTracer(muzzlePos, farPt, false);
    }
  }

  private stepFixed(dt: number): void {
    const active = !this.ui.isMenuOpen();
    this.input.setGameplayActive(active);
    const frozen = this.match.phase === 'freeze' || !this.playerAlive;

    // 1. Round lifecycle progression
    const roundEvent = this.match.update(dt);
    if (roundEvent === 'go_live') {
      this.audio.playRadioBeep('round_start');
    } else if (roundEvent === 'next_round' || roundEvent === 'restart_match') {
      this.resetRoundEntities();
    }

    // Practice mode continuous target respawn
    if (this.practiceRespawnTimer > 0) {
      this.practiceRespawnTimer -= dt;
      if (this.practiceRespawnTimer <= 0 && this.settings.gameMode === 'aim_practice') {
        const rx = (Math.random() - 0.5) * 10;
        const rz = -3 - Math.random() * 6;
        this.bot.spawnAt(new THREE.Vector3(rx, 0, rz), 0, this.arena.botCoverNodes);
      }
    }

    // 2. Weapon switching (processed at 128-tick; raw mouse-look runs per render frame in loop() for 0-lag aim!)
    if (active) {
      const slotReq = this.input.consumeWeaponSlot();
      if (slotReq !== null && WEAPON_ORDER[slotReq]) {
        this.equipWeapon(WEAPON_ORDER[slotReq]);
      }
      const wheel = this.input.consumeWheelStep();
      if (wheel !== 0) {
        const curIdx = WEAPON_ORDER.indexOf(this.currentWeapon);
        const nextIdx = (curIdx + wheel + WEAPON_ORDER.length) % WEAPON_ORDER.length;
        this.equipWeapon(WEAPON_ORDER[nextIdx]);
      }
    }

    const def = WEAPON_DEFS[this.currentWeapon];
    const jumpPressed = active ? this.input.consumeJumpBuffer() : false;
    const emitFootstep = this.player.step(dt, this.input.state, jumpPressed, def.moveSpeedUnits, frozen || !active);
    if (emitFootstep) {
      this.audio.playFootstep(1.0);
    }

    // 3. Weapon timers, reload, alt-fire, and deterministic firing
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.drawTimer > 0) this.drawTimer = Math.max(0, this.drawTimer - dt);

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const st = this.weaponStates[this.currentWeapon];
        const needed = def.magSize - st.mag;
        const load = Math.min(needed, st.reserve);
        st.mag += load;
        if (this.settings.gameMode !== 'aim_practice') {
          st.reserve -= load;
        }
      }
    }

    // Smooth deterministic recoil, camera punch & crosshair bloom recovery
    const holdingFire = active && this.input.state.fire && def.automatic && this.playerAlive && !frozen;
    if (!holdingFire && this.fireCooldown <= 0.02) {
      this.sprayIndex = Math.max(0, this.sprayIndex - def.recoveryRate * dt);
    }
    const punchDecay = Math.exp((holdingFire ? -8.5 : -12.5) * dt);
    this.recoilPunchPitch *= punchDecay;
    this.recoilPunchYaw *= punchDecay;
    this.fireBloomPx *= Math.exp(-9.5 * dt);
    if (this.fireBloomPx < 0.05) this.fireBloomPx = 0;

    if (active && this.playerAlive) {
      if (this.input.consumeReloadJustPressed()) {
        this.startReload();
      }
      if (this.input.consumeAltFireJustPressed() && this.drawTimer <= 0 && this.reloadTimer <= 0) {
        if (def.scopeZooms) {
          this.setScopeStage((this.scopeStage + 1) % (def.scopeZooms.length + 1));
          this.audio.playMechanicalBoltClick(0.2, 0);
        } else if (def.hasSuppressorToggle) {
          const st = this.weaponStates[this.currentWeapon];
          st.suppressed = !st.suppressed;
          this.viewModel.setSuppressorVisible(st.suppressed);
          this.audio.playMechanicalBoltClick(0.25, 0);
        }
      }

      const fireJustPressed = this.input.consumeFireJustPressed();
      const wantsFire = def.automatic ? this.input.state.fire : fireJustPressed;
      if (wantsFire && !frozen && this.drawTimer <= 0 && this.reloadTimer <= 0 && this.fireCooldown <= 0) {
        this.firePlayerWeapon();
      }
    }

    // 4. Bot update & enemy fire resolution (hard-blocked against solid walls!)
    const botShot = this.bot.update(
      dt,
      this.match.phase === 'freeze',
      this.settings.gameMode,
      this.settings.botDifficulty,
      this.player.getEyePosition(this.tmpEyePos),
      this.playerAlive,
      this.arena.shootableMeshes,
      this.arena.botCoverNodes,
      this.arena.arenaBounds,
    );

    if (botShot && this.playerAlive) {
      const dist = botShot.origin.distanceTo(this.player.getEyePosition(this.tmpEyePos));
      this.audio.playShot('ak47', false, dist);
      this.effects.spawnTracer(botShot.origin, botShot.targetPoint, true);
      if (botShot.wallNormal) {
        // Bullet hit solid cover in front of the player
        this.effects.spawnImpact(botShot.targetPoint, botShot.wallNormal, 'concrete');
        this.audio.playImpact('concrete', botShot.targetPoint.distanceTo(this.tmpEyePos));
      } else if (botShot.hitPlayer) {
        this.playerHp = Math.max(0, this.playerHp - botShot.damage);
        this.match.recordPlayerDamaged(botShot.damage);
        this.ui.triggerDamageFlash(botShot.headshot ? 1.0 : 0.68);
        this.recoilPunchPitch += botShot.headshot ? 2.4 : 1.0; // aim-punch feedback
        if (botShot.headshot) this.audio.playHeadshotDink();
        else this.audio.playBodyHit();

        if (this.playerHp <= 0) {
          this.playerAlive = false;
          this.setScopeStage(0);
          const playerOp = this.registry.getById(this.settings.playerOperatorId);
          const botOp = this.registry.getById(this.settings.botOperatorId);
          this.match.endRound('bot', 'AK-47', botShot.headshot, playerOp.name, botOp.name);
          this.audio.playRadioBeep('round_loss');
        }
      }
    }

    this.effects.update(dt);
  }

  private stillFramesRendered = 0;

  private loop(now: number): void {
    const frameDt = Math.min(0.05, Math.max(0.0005, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (!this.stillPreviewMode || this.ui.isMenuOpen() || this.stillFramesRendered < 3) {
      requestAnimationFrame((t) => this.loop(t));
    }

    // While menu or Operator Select is open, pause gameplay and render one crisp backdrop frame
    if (this.ui.isMenuOpen()) {
      if (!this.menuRenderedOnce) {
        const eye = this.player.getEyePosition(this.tmpEyePos);
        this.camera.position.copy(eye);
        this.camera.rotation.set(this.player.pitch, this.player.yaw, 0, 'YXZ');
        this.viewModel.update(0.016, 0, true, 0, 0, 0);
        this.renderer.shadowMap.needsUpdate = true;
        this.renderer.render(this.scene, this.camera);
        this.menuRenderedOnce = true;
      }
      this.accumulator = 0;
      return;
    }
    this.menuRenderedOnce = false;

    if (this.stillPreviewMode) {
      this.stillFramesRendered++;
      const camParam = new URLSearchParams(window.location.search).get('cam');
      if (camParam === 'spawn') {
        this.player.teleport(new THREE.Vector3(0, 0, 18.8), 0.14);
        this.bot.position.set(0, 0, -18.8);
        this.bot.prevPosition.set(0, 0, -18.8);
      } else {
        this.player.teleport(new THREE.Vector3(-2.0, 0, 10.6), 0.045);
        this.bot.position.set(-2.6, 0, -2.2);
        this.bot.prevPosition.set(-2.6, 0, -2.2);
      }
      this.bot.yaw = 0;
      this.bot.prevYaw = 0;
      this.drawTimer = 0;
    }

    // FPS telemetry
    this.fpsFrames++;
    this.fpsAccum += frameDt;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    // 0-latency per-frame raw mouse look (runs at full monitor refresh rate: 60Hz–500Hz!)
    const { dx, dy } = this.input.consumeMouseDelta();
    const keyLookSpeed = 165 * frameDt;
    const keyDX = (this.input.state.lookRight ? keyLookSpeed : 0) - (this.input.state.lookLeft ? keyLookSpeed : 0);
    const keyDY = (this.input.state.lookDown ? keyLookSpeed : 0) - (this.input.state.lookUp ? keyLookSpeed : 0);
    const edgeDX = this.input.getEdgeTurnYawRate() * 230 * frameDt;
    const totalDX = dx + keyDX + edgeDX;
    const totalDY = dy + keyDY;
    this.lastMouseDX = totalDX;
    this.lastMouseDY = totalDY;

    const zoom = this.getCurrentZoom();
    const zoomFactor = zoom > 1 ? (1 / zoom) * this.settings.zoomSensitivity : 1.0;
    this.player.applyLookDelta(totalDX, totalDY, this.settings.sensitivity, zoomFactor);

    // Fixed 128-tick physics & gameplay step
    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 10) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (this.accumulator > FIXED_DT) {
      this.accumulator = FIXED_DT;
    }

    // Sub-tick interpolation factor (eliminates 64Hz/128Hz beat stutter on 60Hz/144Hz/240Hz/360Hz/500Hz monitors!)
    const alpha = this.stillPreviewMode ? 1 : this.accumulator / FIXED_DT;

    // Update bot visuals smoothly with sub-tick interpolation
    this.bot.applyInterpolatedVisuals(alpha, frameDt);

    // Update camera transform with sub-tick interpolated eye position + smooth recoil kick
    const eye = this.player.getInterpolatedEyePosition(alpha, this.tmpEyePos);
    if (!this.playerAlive) {
      eye.y = Math.max(0.45, eye.y - 0.85);
    }
    this.camera.position.copy(eye);
    this.camera.rotation.set(
      this.player.pitch + (this.recoilPunchPitch * Math.PI) / 180,
      this.player.yaw + (this.recoilPunchYaw * Math.PI) / 180,
      this.playerAlive ? 0 : 0.35,
      'YXZ',
    );

    // Update ViewModel
    const def = WEAPON_DEFS[this.currentWeapon];
    const speedRatio = Math.min(1, this.player.getHorizontalSpeedUnits() / def.moveSpeedUnits);
    const reloadProgress =
      this.reloadTimer > 0 && this.reloadTotal > 0 ? 1 - this.reloadTimer / this.reloadTotal : 0;
    this.viewModel.update(
      frameDt,
      speedRatio,
      this.player.grounded,
      this.lastMouseDX,
      this.lastMouseDY,
      reloadProgress,
    );

    // Throttle dynamic shadow-map updates to 30Hz (static sun + arena, only bot moves) for ultra-high FPS
    this.shadowAccum += frameDt;
    if (this.stillPreviewMode || (!this.isSoftwareGpu && this.shadowAccum >= 1 / 30)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowAccum = 0;
    }

    // Render 3D scene
    this.renderer.render(this.scene, this.camera);

    // Update HUD (with live recoil-following crosshair projection + dynamic firing bloom)
    const st = this.weaponStates[this.currentWeapon];
    const spreadDeg = this.computeCurrentSpreadDeg();
    const crosshairSpreadPx = spreadDeg * 7.8 + this.fireBloomPx + this.sprayIndex * 0.85;

    // Project active spray pattern angle difference relative to camera punch into exact screen pixels
    const activeSpray = sampleSprayPattern(def, this.sprayIndex);
    const fovRad = (this.camera.fov * Math.PI) / 180;
    const pxPerRad = (window.innerHeight * 0.5) / Math.tan(fovRad * 0.5);
    const netPitchDeg = activeSpray.pitch * 0.85 + this.recoilPunchPitch * 0.35;
    const netYawDeg = activeSpray.yaw * 0.85 + this.recoilPunchYaw * 0.35;
    const crosshairRecoilY = -Math.tan((netPitchDeg * Math.PI) / 180) * pxPerRad;
    const crosshairRecoilX = -Math.tan((netYawDeg * Math.PI) / 180) * pxPerRad;

    const playerOp = this.registry.getById(this.settings.playerOperatorId);
    const botOp = this.registry.getById(this.settings.botOperatorId);

    this.ui.updateHud(
      {
        hp: this.playerHp,
        maxHp: 100,
        weaponId: this.currentWeapon,
        mag: st.mag,
        reserve: st.reserve,
        reloading: this.reloadTimer > 0,
        suppressed: st.suppressed,
        scopeZoom: this.getCurrentZoom(),
        speedUnits: this.player.getHorizontalSpeedUnits(),
        counterStrafed: this.player.isCounterStrafed(),
        stance: !this.player.grounded
          ? 'AIR'
          : this.player.crouching
            ? 'CROUCH'
            : this.player.walking
              ? 'WALK'
              : 'STAND',
        crosshairSpreadPx,
        crosshairRecoilX,
        crosshairRecoilY,
        phase: this.match.phase,
        phaseTimer: this.match.phaseTimer,
        roundTimer: this.match.roundTimer,
        bannerTitle: this.match.lastBannerTitle,
        bannerSub: this.match.lastBannerSubtitle,
        stats: this.match.stats,
        killFeed: this.match.killFeed,
        fps: this.currentFps,
        showScoreboard: this.input.state.scoreboard,
        playerOpName: playerOp.name,
        botOpName: botOp.name,
        pointerLocked: this.input.isLocked(),
        pointerLockBlocked: this.input.isPointerLockBlocked(),
      },
      frameDt,
    );
  }
}

const game = new ArenaGame();
void game.boot();
