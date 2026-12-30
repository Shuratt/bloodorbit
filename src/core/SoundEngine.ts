import type { TeamId } from '../types/game';

const STORAGE_MUTED_KEY = 'bloodorbit.audio.muted';
const STORAGE_VOLUME_KEY = 'bloodorbit.audio.volume';
const MAX_ACTIVE_VOICES = 14;
const DEFAULT_VOLUME = 0.65;

export interface SoundSettings {
  muted: boolean;
  volume: number;
}

export interface BlockImpactSoundOptions {
  isHeavy?: boolean;
  fallDistance?: number;
}

type WindowWithWebkitAudio = Window & {
  webkitAudioContext?: typeof AudioContext;
};

/**
 * Motore audio procedurale Web Audio API 100% sintetico (zero file esterni).
 * - Sblocco lazy dell'AudioContext al primo gesto utente (`pointerdown`/`keydown`).
 * - Persistenza `muted` e `volume` in `localStorage` con fallback sicuro.
 * - Limitatore polifonia e throttle anti-clipping per evento.
 * - 10 micro-firme audio uniche mappate agli ID reali delle abilità di BloodOrbit.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted: boolean;
  private volume: number;
  private activeVoices = 0;
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly listeners = new Set<(settings: SoundSettings) => void>();
  private disposed = false;

  constructor() {
    this.muted = this.readMutedFromStorage();
    this.volume = this.readVolumeFromStorage();

    window.addEventListener('pointerdown', this.handleUserGesture, { passive: true });
    window.addEventListener('keydown', this.handleUserGesture, { passive: true });
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public getSettings(): SoundSettings {
    return { muted: this.muted, volume: this.volume };
  }

  public onChange(listener: (settings: SoundSettings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.persistMuted(muted);
    this.applyMasterGain();
    this.emitChange();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.playUiConfirm();
    }
    return this.muted;
  }

  public setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : DEFAULT_VOLUME));
    this.volume = clamped;
    this.persistVolume(clamped);
    this.applyMasterGain();
    this.emitChange();
  }

  /**
   * Inizializza e riprende l'AudioContext se bloccato dalla policy autoplay del browser.
   */
  public unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  private readonly handleUserGesture = (): void => {
    this.unlock();
  };

  private readMutedFromStorage(): boolean {
    try {
      const raw = window.localStorage.getItem(STORAGE_MUTED_KEY);
      return raw === '1' || raw === 'true';
    } catch {
      return false;
    }
  }

  private readVolumeFromStorage(): number {
    try {
      const raw = window.localStorage.getItem(STORAGE_VOLUME_KEY);
      if (raw === null) return DEFAULT_VOLUME;
      const parsed = Number.parseFloat(raw);
      if (!Number.isFinite(parsed)) return DEFAULT_VOLUME;
      return Math.max(0, Math.min(1, parsed));
    } catch {
      return DEFAULT_VOLUME;
    }
  }

  private persistMuted(muted: boolean): void {
    try {
      window.localStorage.setItem(STORAGE_MUTED_KEY, muted ? '1' : '0');
    } catch {
      // Ignora errori storage (es. modalità privata)
    }
  }

  private persistVolume(volume: number): void {
    try {
      window.localStorage.setItem(STORAGE_VOLUME_KEY, volume.toFixed(2));
    } catch {
      // Ignora errori storage
    }
  }

  private emitChange(): void {
    const snapshot = this.getSettings();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private getAudioContextConstructor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    const w = window as WindowWithWebkitAudio;
    return window.AudioContext ?? w.webkitAudioContext ?? null;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;
    const AudioCtx = this.getAudioContextConstructor();
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-12, ctx.currentTime);
      compressor.knee.setValueAtTime(16, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.005, ctx.currentTime);
      compressor.release.setValueAtTime(0.14, ctx.currentTime);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, ctx.currentTime);

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.noiseBuffer = this.createNoiseBuffer(ctx, 1.2);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      //leggero coloramento verso pink noise per impatti meno aspri
      data[i] = (lastOut + 0.25 * white) / 1.25;
      lastOut = data[i]!;
    }
    return buffer;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.015);
  }

  private acquireChannel(key: string, minIntervalMs: number): { ctx: AudioContext; out: GainNode } | null {
    if (this.disposed || this.muted || this.volume <= 0.001) return null;
    const nowMs = performance.now();
    const prev = this.lastPlayedAt.get(key) ?? -Infinity;
    if (nowMs - prev < minIntervalMs) return null;
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return null;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return null;

    this.lastPlayedAt.set(key, nowMs);
    return { ctx, out: this.masterGain };
  }

  private trackVoice(node: AudioScheduledSourceNode): void {
    this.activeVoices += 1;
    let released = false;
    node.onended = () => {
      if (!released) {
        released = true;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
    };
  }

  private playTone(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      type: OscillatorType;
      freqStart: number;
      freqEnd?: number;
      duration: number;
      delay?: number;
      gain: number;
      attack?: number;
      filterFreq?: number;
      filterType?: BiquadFilterType;
    },
  ): void {
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const tEnd = t0 + opts.duration;
    const attack = Math.min(opts.attack ?? 0.006, opts.duration * 0.45);

    const osc = ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), t0);
    if (opts.freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), tEnd);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(opts.gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    if (opts.filterFreq !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filterType ?? 'lowpass';
      filter.frequency.setValueAtTime(opts.filterFreq, t0);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(out);
    this.trackVoice(osc);
    osc.start(t0);
    osc.stop(tEnd + 0.02);
  }

  private playNoise(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      duration: number;
      delay?: number;
      gain: number;
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q?: number;
      attack?: number;
    },
  ): void {
    if (!this.noiseBuffer || this.activeVoices >= MAX_ACTIVE_VOICES) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const tEnd = t0 + opts.duration;
    const attack = Math.min(opts.attack ?? 0.005, opts.duration * 0.4);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.Q.setValueAtTime(opts.q ?? 1.2, t0);
    filter.frequency.setValueAtTime(Math.max(40, opts.freqStart), t0);
    if (opts.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.freqEnd), tEnd);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(opts.gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    src.connect(filter);
    filter.connect(env);
    env.connect(out);
    this.trackVoice(src);
    src.start(t0);
    src.stop(tEnd + 0.02);
  }

  // ==================== UI ====================

  public playUiClick(): void {
    const ch = this.acquireChannel('ui_click', 45);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 920,
      freqEnd: 520,
      duration: 0.055,
      gain: 0.09,
      attack: 0.003,
    });
  }

  public playUiConfirm(): void {
    const ch = this.acquireChannel('ui_confirm', 65);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 580,
      freqEnd: 880,
      duration: 0.08,
      gain: 0.11,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 880,
      freqEnd: 1170,
      duration: 0.1,
      delay: 0.045,
      gain: 0.075,
    });
  }

  public playUiArm(): void {
    const ch = this.acquireChannel('ui_arm', 65);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'square',
      freqStart: 360,
      freqEnd: 740,
      duration: 0.075,
      gain: 0.07,
      filterFreq: 1800,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 1080,
      duration: 0.06,
      delay: 0.04,
      gain: 0.08,
    });
  }

  public playUiCancel(): void {
    const ch = this.acquireChannel('ui_cancel', 70);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 520,
      freqEnd: 240,
      duration: 0.09,
      gain: 0.095,
    });
  }

  public playUiTab(): void {
    const ch = this.acquireChannel('ui_tab', 55);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 660,
      freqEnd: 990,
      duration: 0.055,
      gain: 0.075,
    });
  }

  // ==================== MOVIMENTO & ZONE ====================

  public playStep(): void {
    const ch = this.acquireChannel('step', 80);
    if (!ch) return;
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.055,
      gain: 0.07,
      filterType: 'bandpass',
      freqStart: 900,
      freqEnd: 420,
      q: 2.2,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 185,
      freqEnd: 95,
      duration: 0.05,
      gain: 0.07,
    });
  }

  public playSprint(): void {
    const ch = this.acquireChannel('sprint', 120);
    if (!ch) return;
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.28,
      gain: 0.16,
      filterType: 'bandpass',
      freqStart: 320,
      freqEnd: 2600,
      q: 1.4,
      attack: 0.02,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sawtooth',
      freqStart: 140,
      freqEnd: 520,
      duration: 0.24,
      gain: 0.07,
      filterFreq: 1400,
    });
  }

  public playJumpPad(): void {
    const ch = this.acquireChannel('jump_pad', 120);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 240,
      freqEnd: 1180,
      duration: 0.24,
      gain: 0.13,
      attack: 0.008,
    });
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.18,
      gain: 0.09,
      filterType: 'highpass',
      freqStart: 900,
      freqEnd: 3200,
    });
  }

  public playWarpConduit(): void {
    const ch = this.acquireChannel('warp', 140);
    if (!ch) return;
    const t0 = ch.ctx.currentTime;
    const osc = ch.ctx.createOscillator();
    const mod = ch.ctx.createOscillator();
    const modGain = ch.ctx.createGain();
    const env = ch.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, t0);
    osc.frequency.exponentialRampToValueAtTime(1450, t0 + 0.18);
    osc.frequency.exponentialRampToValueAtTime(340, t0 + 0.36);

    mod.type = 'triangle';
    mod.frequency.setValueAtTime(28, t0);
    mod.frequency.exponentialRampToValueAtTime(84, t0 + 0.34);
    modGain.gain.setValueAtTime(180, t0);
    modGain.gain.exponentialRampToValueAtTime(20, t0 + 0.36);

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.14, t0 + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);

    mod.connect(modGain);
    modGain.connect(osc.frequency);
    osc.connect(env);
    env.connect(ch.out);

    this.trackVoice(osc);
    this.trackVoice(mod);
    osc.start(t0);
    mod.start(t0);
    osc.stop(t0 + 0.4);
    mod.stop(t0 + 0.4);
  }

  public playArcaneNode(): void {
    const ch = this.acquireChannel('arcane_node', 160);
    if (!ch) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone(ch.ctx, ch.out, {
        type: 'sine',
        freqStart: freq,
        freqEnd: freq * 1.01,
        duration: 0.32,
        delay: idx * 0.055,
        gain: 0.085,
        attack: 0.01,
      });
    });
  }

  // ==================== COMBATTIMENTO ====================

  public playBlockImpact(options: BlockImpactSoundOptions = {}): void {
    const ch = this.acquireChannel('block_impact', 75);
    if (!ch) return;
    const fallBoost = Math.min(3, Math.max(0, options.fallDistance ?? 0)) * 0.04;
    const heavyScale = options.isHeavy ? 1.35 : 1.0;

    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: options.isHeavy ? 135 : 165,
      freqEnd: 38,
      duration: options.isHeavy ? 0.28 : 0.18,
      gain: Math.min(0.32, (0.2 + fallBoost) * heavyScale),
      attack: 0.004,
    });
    this.playNoise(ch.ctx, ch.out, {
      duration: options.isHeavy ? 0.2 : 0.12,
      gain: Math.min(0.28, (0.16 + fallBoost) * heavyScale),
      filterType: 'bandpass',
      freqStart: options.isHeavy ? 640 : 980,
      freqEnd: 180,
      q: 0.9,
    });
  }

  public playPlasmaHazard(): void {
    const ch = this.acquireChannel('plasma', 100);
    if (!ch) return;
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.18,
      gain: 0.17,
      filterType: 'highpass',
      freqStart: 2200,
      freqEnd: 4600,
      q: 2.0,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sawtooth',
      freqStart: 920,
      freqEnd: 190,
      duration: 0.14,
      gain: 0.08,
      filterFreq: 2600,
    });
  }

  public playDodge(): void {
    const ch = this.acquireChannel('dodge', 90);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 420,
      freqEnd: 1080,
      duration: 0.12,
      gain: 0.1,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 1240,
      freqEnd: 1620,
      duration: 0.08,
      delay: 0.03,
      gain: 0.06,
    });
  }

  public playKnockdown(): void {
    const ch = this.acquireChannel('knockdown', 110);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 145,
      freqEnd: 42,
      duration: 0.24,
      gain: 0.22,
    });
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.14,
      gain: 0.16,
      filterType: 'lowpass',
      freqStart: 560,
      freqEnd: 110,
    });
  }

  public playKO(): void {
    const ch = this.acquireChannel('ko', 160);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 120,
      freqEnd: 28,
      duration: 0.52,
      gain: 0.3,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sawtooth',
      freqStart: 220,
      freqEnd: 110,
      duration: 0.28,
      delay: 0.03,
      gain: 0.1,
      filterFreq: 880,
    });
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.3,
      gain: 0.2,
      filterType: 'bandpass',
      freqStart: 520,
      freqEnd: 120,
      q: 1.0,
    });
  }

  public playReactivePlating(): void {
    const ch = this.acquireChannel('reactive_plating', 90);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 1780,
      freqEnd: 1320,
      duration: 0.16,
      gain: 0.11,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 2420,
      freqEnd: 1980,
      duration: 0.11,
      gain: 0.06,
    });
  }

  // ==================== BANDIERE & MATCH ====================

  public playFlagPickup(): void {
    const ch = this.acquireChannel('flag_pickup', 120);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 523.25,
      duration: 0.11,
      gain: 0.12,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 783.99,
      duration: 0.16,
      delay: 0.065,
      gain: 0.12,
    });
  }

  public playFlagIntercept(): void {
    const ch = this.acquireChannel('flag_intercept', 120);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'square',
      freqStart: 740,
      freqEnd: 1110,
      duration: 0.11,
      gain: 0.09,
      filterFreq: 2400,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 1480,
      duration: 0.14,
      delay: 0.05,
      gain: 0.09,
    });
  }

  public playFlagPass(): void {
    const ch = this.acquireChannel('flag_pass', 110);
    if (!ch) return;
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.22,
      gain: 0.12,
      filterType: 'bandpass',
      freqStart: 600,
      freqEnd: 2100,
      q: 1.6,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'sine',
      freqStart: 420,
      freqEnd: 880,
      duration: 0.16,
      gain: 0.08,
    });
  }

  public playFlagBounce(): void {
    const ch = this.acquireChannel('flag_bounce', 100);
    if (!ch) return;
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 360,
      freqEnd: 140,
      duration: 0.12,
      gain: 0.11,
    });
    this.playTone(ch.ctx, ch.out, {
      type: 'triangle',
      freqStart: 270,
      freqEnd: 110,
      duration: 0.1,
      delay: 0.11,
      gain: 0.075,
    });
  }

  public playRoundScored(team: TeamId): void {
    const ch = this.acquireChannel('round_scored', 350);
    if (!ch) return;
    // Corno synth da cyber-stadio
    const root = team === 'PLAYER' ? 146.83 : 130.81; // D3 / C3
    const fifth = root * 1.5;
    const octave = root * 2;
    [root, fifth, octave].forEach((freq, idx) => {
      this.playTone(ch.ctx, ch.out, {
        type: 'sawtooth',
        freqStart: freq,
        freqEnd: freq * 1.005,
        duration: 0.88,
        delay: idx * 0.02,
        gain: 0.095,
        attack: 0.055,
        filterFreq: 1350,
      });
    });
    this.playNoise(ch.ctx, ch.out, {
      duration: 0.65,
      delay: 0.05,
      gain: 0.1,
      filterType: 'bandpass',
      freqStart: 700,
      freqEnd: 1600,
      q: 0.8,
      attack: 0.12,
    });
  }

  public playMatchOver(playerWon: boolean): void {
    const ch = this.acquireChannel('match_over', 500);
    if (!ch) return;
    if (playerWon) {
      // Fanfara ascendente eroica
      const melody = [261.63, 329.63, 392.0, 523.25];
      melody.forEach((freq, idx) => {
        this.playTone(ch.ctx, ch.out, {
          type: 'sawtooth',
          freqStart: freq,
          duration: idx === melody.length - 1 ? 0.95 : 0.24,
          delay: idx * 0.14,
          gain: 0.1,
          attack: 0.02,
          filterFreq: 1850,
        });
      });
      this.playTone(ch.ctx, ch.out, {
        type: 'sine',
        freqStart: 130.81,
        duration: 1.4,
        gain: 0.14,
        attack: 0.04,
      });
    } else {
      // Drone scuro discendente di sconfitta
      const chords = [196.0, 174.61, 146.83, 110.0];
      chords.forEach((freq, idx) => {
        this.playTone(ch.ctx, ch.out, {
          type: 'sawtooth',
          freqStart: freq,
          freqEnd: freq * 0.97,
          duration: 0.45,
          delay: idx * 0.18,
          gain: 0.085,
          attack: 0.03,
          filterFreq: 680,
        });
      });
    }
  }

  // ==================== 10 MICRO-FIRME ABILITÀ UNICHE ====================

  public playAbility(abilityId: string): void {
    const ch = this.acquireChannel(`ability_${abilityId}`, 110);
    if (!ch) return;

    switch (abilityId) {
      case 'hydraulic_slam':
        // Sfiato pneumatico + colpo pistone pesante
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.14,
          gain: 0.13,
          filterType: 'highpass',
          freqStart: 2600,
          freqEnd: 900,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 160,
          freqEnd: 34,
          duration: 0.34,
          delay: 0.08,
          gain: 0.28,
        });
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.22,
          delay: 0.08,
          gain: 0.2,
          filterType: 'lowpass',
          freqStart: 880,
          freqEnd: 160,
        });
        break;

      case 'seismic_stomp':
        // Rombo tettonico profondo + risonanza circolare
        this.playTone(ch.ctx, ch.out, {
          type: 'triangle',
          freqStart: 110,
          freqEnd: 30,
          duration: 0.46,
          gain: 0.28,
        });
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.38,
          gain: 0.22,
          filterType: 'bandpass',
          freqStart: 240,
          freqEnd: 90,
          q: 1.5,
        });
        break;

      case 'blink_skate':
        // Scatto olografico cristallino ascendente
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 640,
          freqEnd: 2400,
          duration: 0.18,
          gain: 0.12,
        });
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.15,
          gain: 0.11,
          filterType: 'highpass',
          freqStart: 1800,
          freqEnd: 5200,
        });
        break;

      case 'mirage_decoy':
        // Doppio shimmer olografico detuned + glitch tick
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 780,
          freqEnd: 1180,
          duration: 0.22,
          gain: 0.09,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'triangle',
          freqStart: 805,
          freqEnd: 1215,
          duration: 0.24,
          delay: 0.03,
          gain: 0.07,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'square',
          freqStart: 1920,
          duration: 0.045,
          delay: 0.09,
          gain: 0.05,
          filterFreq: 3400,
        });
        break;

      case 'tectonic_holo_block':
        // Accordo cristallino ascendente + aggancio meccanico
        this.playTone(ch.ctx, ch.out, {
          type: 'triangle',
          freqStart: 329.63,
          freqEnd: 440,
          duration: 0.22,
          gain: 0.11,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 659.25,
          freqEnd: 880,
          duration: 0.26,
          delay: 0.04,
          gain: 0.09,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'square',
          freqStart: 190,
          freqEnd: 95,
          duration: 0.11,
          delay: 0.12,
          gain: 0.08,
          filterFreq: 750,
        });
        break;

      case 'gravity_grapple':
        // Aggancio metallico + verricello magnetico discendente
        this.playTone(ch.ctx, ch.out, {
          type: 'square',
          freqStart: 1480,
          freqEnd: 920,
          duration: 0.07,
          gain: 0.09,
          filterFreq: 2800,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sawtooth',
          freqStart: 680,
          freqEnd: 165,
          duration: 0.28,
          delay: 0.05,
          gain: 0.1,
          filterFreq: 1600,
        });
        break;

      case 'sky_dive_tackle':
        // Jet thruster + picchiata rapida
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.34,
          gain: 0.19,
          filterType: 'bandpass',
          freqStart: 1900,
          freqEnd: 280,
          q: 1.1,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sawtooth',
          freqStart: 560,
          freqEnd: 82,
          duration: 0.32,
          gain: 0.12,
          filterFreq: 1700,
        });
        break;

      case 'photon_lance':
        // Scarica laser precisa + coda armonica
        this.playTone(ch.ctx, ch.out, {
          type: 'sawtooth',
          freqStart: 2400,
          freqEnd: 320,
          duration: 0.2,
          gain: 0.12,
          filterFreq: 3800,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 1180,
          freqEnd: 590,
          duration: 0.26,
          delay: 0.03,
          gain: 0.09,
        });
        break;

      case 'mag_cannon_pass':
        // Carica condensatore + colpo railgun
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 320,
          freqEnd: 1580,
          duration: 0.16,
          gain: 0.1,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'triangle',
          freqStart: 220,
          freqEnd: 55,
          duration: 0.2,
          delay: 0.13,
          gain: 0.22,
        });
        this.playNoise(ch.ctx, ch.out, {
          duration: 0.15,
          delay: 0.13,
          gain: 0.15,
          filterType: 'bandpass',
          freqStart: 1600,
          freqEnd: 400,
        });
        break;

      case 'phase_swap':
        // Doppio sweep invertito di teletrasporto quantico
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 320,
          freqEnd: 1420,
          duration: 0.22,
          gain: 0.11,
        });
        this.playTone(ch.ctx, ch.out, {
          type: 'sine',
          freqStart: 1420,
          freqEnd: 320,
          duration: 0.22,
          delay: 0.04,
          gain: 0.11,
        });
        break;

      default:
        this.playUiArm();
        break;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('pointerdown', this.handleUserGesture);
    window.removeEventListener('keydown', this.handleUserGesture);
    this.listeners.clear();
    this.lastPlayedAt.clear();
    this.noiseBuffer = null;
    this.masterGain = null;
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
