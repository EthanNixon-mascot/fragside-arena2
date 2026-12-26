import type { WeaponId } from '../weapons/WeaponDefs';

export type SurfaceType = 'concrete' | 'metal' | 'wood' | 'dirt' | 'flesh' | 'head';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private rawBuffers = new Map<string, ArrayBuffer>();
  private volume = 0.72;
  private noiseBuffer: AudioBuffer | null = null;
  private decoded = false;
  private prefetched = false;

  async prefetchRawAudio(): Promise<void> {
    if (this.prefetched) return;
    this.prefetched = true;
    const files: Record<string, string> = {
      m4: './assets/audio/m4_shot.wav',
      ak47: './assets/audio/ak47_shot.wav',
      sniper: './assets/audio/sniper_shot.wav',
      pistol: './assets/audio/pistol_shot.wav',
      m4_dist: './assets/audio/m4_distant.wav',
      ak47_dist: './assets/audio/ak47_distant.wav',
    };
    await Promise.all(
      Object.entries(files).map(async ([key, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          this.rawBuffers.set(key, arr);
        } catch {
          // Graceful fallback to synth if file missing
        }
      }),
    );
  }

  async init(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.5);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (!this.decoded) {
      this.decoded = true;
      await this.prefetchRawAudio();
      await this.decodePrefetched();
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  private async decodePrefetched(): Promise<void> {
    if (!this.ctx) return;
    await Promise.all(
      Array.from(this.rawBuffers.entries()).map(async ([key, raw]) => {
        try {
          if (this.ctx) {
            const buf = await this.ctx.decodeAudioData(raw.slice(0));
            this.buffers.set(key, buf);
          }
        } catch {
          // Fallback to synth
        }
      }),
    );
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  playShot(weaponId: WeaponId, suppressed = false, distance = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const isDistant = distance > 8;
    let key = 'm4';
    if (weaponId === 'ak47') key = isDistant ? 'ak47_dist' : 'ak47';
    else if (weaponId === 'm4a1') key = isDistant ? 'm4_dist' : 'm4';
    else if (weaponId === 'awm') key = 'sniper';
    else key = 'pistol';

    const buf = this.buffers.get(key) ?? this.buffers.get('m4');
    const gain = this.ctx.createGain();
    const atten = isDistant ? Math.max(0.18, 1 / (1 + distance * 0.045)) : 1.0;

    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      // Subtle pitch variance keeps full-auto bursts organic (no robotic phasing)
      src.playbackRate.value = (suppressed ? 1.18 : 1.0) + (Math.random() - 0.5) * 0.05;

      if (suppressed) {
        // SOCOM 2 M4A1-SD suppressed pneumatic punch + dampened highs
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1650, now);
        lp.Q.value = 1.2;

        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(170, now);

        gain.gain.setValueAtTime(0.62 * atten, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.16);

        src.connect(lp);
        lp.connect(hp);
        hp.connect(gain);
        gain.connect(this.masterGain);
        src.start(now);
        src.stop(now + 0.18);
        this.playMechanicalBoltClick(0.24 * atten, 0.015);
      } else {
        const baseGain = weaponId === 'awm' ? 0.92 : weaponId === 'ak47' ? 0.78 : 0.68;
        gain.gain.setValueAtTime(baseGain * atten, now);
        src.connect(gain);
        gain.connect(this.masterGain);
        src.start(now);
      }
    } else {
      this.playSynthShot(suppressed ? 0.12 : 0.28, atten);
    }
  }

  private playSynthShot(duration: number, atten: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.6 * atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + duration);
  }

  playMechanicalBoltClick(level = 0.25, delay = 0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3600, now);
    bp.Q.value = 4.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.05);
  }

  playBoltCycle(): void {
    this.playMechanicalBoltClick(0.28, 0.22);
    this.playMechanicalBoltClick(0.22, 0.42);
    this.playMechanicalBoltClick(0.30, 0.62);
  }

  playReload(durationSec: number): void {
    // Mag release -> mag out -> mag seat -> bolt rack
    this.playMechanicalBoltClick(0.22, 0.14);
    this.playMechanicalBoltClick(0.18, durationSec * 0.36);
    this.playMechanicalBoltClick(0.32, durationSec * 0.68);
    this.playMechanicalBoltClick(0.28, durationSec * 0.86);
  }

  playDryFire(): void {
    this.playMechanicalBoltClick(0.26, 0);
  }

  playEquip(): void {
    this.playMechanicalBoltClick(0.16, 0.04);
    this.playMechanicalBoltClick(0.14, 0.14);
  }

  playHeadshotDink(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Iconic CS metallic Kevlar helmet dink + crisp crack
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(2150, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.09);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(3420, now);
    osc2.frequency.exponentialRampToValueAtTime(2800, now + 0.07);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(g);
    osc2.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.12);
    osc2.stop(now + 0.12);
  }

  playBodyHit(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(750, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.08);
  }

  playImpact(surface: SurfaceType, distance: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const atten = Math.max(0.06, 0.35 / (1 + distance * 0.08));
    const now = this.ctx.currentTime;

    if (surface === 'metal') {
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1600 + Math.random() * 900, now);
      osc.frequency.exponentialRampToValueAtTime(700, now + 0.08);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(atten * 0.5, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.1);
      return;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(surface === 'wood' ? 680 : 1250, now);
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.08);
  }

  playFootstep(volumeScale = 1.0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(280 + Math.random() * 140, now);
    lp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.16 * volumeScale, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.09);
  }

  playShellCasing(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + 0.28 + Math.random() * 0.12;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(5200 + Math.random() * 1400, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.035, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.04);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playRadioBeep(type: 'round_start' | 'round_win' | 'round_loss'): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs =
      type === 'round_start' ? [880, 1175] : type === 'round_win' ? [660, 880, 1320] : [440, 330];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.12, now + idx * 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.09);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.1);
    });
  }
}
