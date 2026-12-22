import {
  computeStringTensionModifiers,
  setActiveStringTensionLbs,
  type GamePlayMode,
  type HitQuality,
  type ShotCategory,
} from '@aeroshuttle/shared';

const STRING_TENSION_STORAGE_KEY = 'aeroshuttle.stringTensionLbs.v1';

export function loadStringTensionLbs(): number {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 26;
  }
  try {
    const raw = Number(window.localStorage.getItem(STRING_TENSION_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= 22 && raw <= 34) {
      return raw;
    }
  } catch {
    // ignore storage restriction
  }
  return 26;
}

export function saveStringTensionLbs(lbs: number): number {
  const clamped = Number.isFinite(lbs) ? Math.max(22, Math.min(34, lbs)) : 26;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STRING_TENSION_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage restriction
    }
  }
  return clamped;
}

export interface StringTensionAudioProfile {
  tensionLbs: number;
  effectivePitchScale: number;
  bodyShelfDb: number;
  crispHighDb: number;
  decayScale: number;
}

export const BWF_BG65_PITCH_SCALE = 0.94;
export const BWF_SUPER1000_REVERB_MIX = 0.18;
export const BWF_SUPER1000_HPF_HZ = 250;
export const BWF_SUPER1000_HPF_Q = 0.7;
export const BWF_SMASH_LOW_DECAY_MS = 65;
export const BWF_MAX_RESONANCE_Q = 1.8;
export const BWF_HIT_DEBOUNCE_MS = 100;

export type BwfShotSoundKey =
  | 'jump_smash'
  | 'stick_smash'
  | 'clear'
  | 'drive'
  | 'slice_drop'
  | 'block'
  | 'defensive_lift'
  | 'net_spin'
  | 'serve';

export interface BwfShotAudioProfile {
  key: BwfShotSoundKey;
  weight: number;
  pitchScale: number;
  wavUrl: string;
  bodyStartHz: number;
  bodyEndHz: number;
  decayMs: number;
  highpassHz?: number;
  brushMs?: number;
  brushBandHz?: [number, number];
  cutBandHz?: number;
  boostFreqHz?: number;
  boostQ?: number;
  boostGainDb?: number;
}

export const BWF_SHOT_PROFILES: Record<BwfShotSoundKey, BwfShotAudioProfile> = {
  jump_smash: {
    key: 'jump_smash',
    weight: 1.0,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_jump_smash_30lbs_exbolt63.wav',
    bodyStartHz: 260 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 115 * BWF_BG65_PITCH_SCALE,
    decayMs: BWF_SMASH_LOW_DECAY_MS,
  },
  stick_smash: {
    key: 'stick_smash',
    weight: 1.0,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_stick_smash_30lbs_exbolt63.wav',
    bodyStartHz: 275 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 120 * BWF_BG65_PITCH_SCALE,
    decayMs: 60,
  },
  clear: {
    key: 'clear',
    weight: 0.82,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_high_clear_30lbs_exbolt63.wav',
    bodyStartHz: 245 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 95 * BWF_BG65_PITCH_SCALE,
    decayMs: 62,
  },
  drive: {
    key: 'drive',
    weight: 0.82,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_flat_drive_30lbs_exbolt63.wav',
    bodyStartHz: 265 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 112 * BWF_BG65_PITCH_SCALE,
    decayMs: 48,
  },
  slice_drop: {
    key: 'slice_drop',
    weight: 0.7,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_slice_drop_30lbs_exbolt63.wav',
    bodyStartHz: 230 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 115 * BWF_BG65_PITCH_SCALE,
    decayMs: 55,
    highpassHz: 250,
    brushMs: 55,
    brushBandHz: [4000, 9000],
  },
  block: {
    key: 'block',
    weight: 0.5,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_backhand_snap_30lbs_exbolt63.wav',
    bodyStartHz: 200 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 105 * BWF_BG65_PITCH_SCALE,
    decayMs: 42,
  },
  defensive_lift: {
    key: 'defensive_lift',
    weight: 0.7,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_defensive_lift_30lbs_exbolt63.wav',
    bodyStartHz: 220 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 118 * BWF_BG65_PITCH_SCALE,
    decayMs: 52,
    cutBandHz: 350,
    boostFreqHz: 1900 * BWF_BG65_PITCH_SCALE,
    boostQ: 1.4,
    boostGainDb: 2.0,
  },
  net_spin: {
    key: 'net_spin',
    weight: 0.5,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_net_shot_30lbs_exbolt63.wav',
    bodyStartHz: 185 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 98 * BWF_BG65_PITCH_SCALE,
    decayMs: 40,
  },
  serve: {
    key: 'serve',
    weight: 0.6,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_net_shot_30lbs_exbolt63.wav',
    bodyStartHz: 210 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 102 * BWF_BG65_PITCH_SCALE,
    decayMs: 46,
  },
};

export const BWF_FRAME_MISHIT_WAV_URL = '/audio/shots/BWF_frame_mishit_30lbs_exbolt63.wav';

export const BWF_ALL_WAV_URLS: readonly string[] = Array.from(
  new Set([
    ...Object.values(BWF_SHOT_PROFILES).map((p) => p.wavUrl),
    BWF_FRAME_MISHIT_WAV_URL,
  ]),
);

export function mapShotToBwfSoundKey(
  shotCategory?: ShotCategory | 'drop' | 'serve',
): BwfShotSoundKey {
  switch (shotCategory) {
    case 'jump_smash':
      return 'jump_smash';
    case 'smash':
    case 'net_kill':
      return 'stick_smash';
    case 'clear':
    case 'attacking_clear':
      return 'clear';
    case 'drive':
      return 'drive';
    case 'slice_drop':
    case 'drop':
    case 'jump_drop':
      return 'slice_drop';
    case 'soft_transition':
      return 'block';
    case 'lift':
      return 'defensive_lift';
    case 'net_drop':
    case 'net_tumble':
    case 'cross_net':
      return 'net_spin';
    case 'serve':
    case 'short_serve':
    case 'flick_serve':
    case 'high_serve':
      return 'serve';
    default:
      return 'drive';
  }
}

/**
 * Verifies the buffer starts with standard ASCII "RIFF" header before calling decodeAudioData
 * so 404/SPA HTML responses never crash Safari/Chrome decoders.
 */
export function isValidRiffWavBuffer(buf: ArrayBuffer | null | undefined): boolean {
  if (!buf || buf.byteLength < 12) {
    return false;
  }
  const view = new Uint8Array(buf, 0, 4);
  return view[0] === 0x52 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x46;
}

export interface BwfSampleLoadStats {
  loaded: number;
  failed: number;
}

export class BwfBlastAudioEngine {
  public readonly pitchScale = BWF_BG65_PITCH_SCALE;
  public readonly reverbMix = BWF_SUPER1000_REVERB_MIX;
  public readonly reverbHpfHz = BWF_SUPER1000_HPF_HZ;
  public readonly reverbHpfQ = BWF_SUPER1000_HPF_Q;
  private acousticMode: GamePlayMode = 'ARCADE';

  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbHpf: BiquadFilterNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private readonly sampleCache = new Map<string, AudioBuffer>();
  private preloadPromise: Promise<BwfSampleLoadStats> | null = null;
  private unlockedSilentBuffer = false;
  private lastHitTriggerMs = -Infinity;
  private lastContactKey: string | null = null;
  private stringTensionLbs = loadStringTensionLbs();

  constructor() {
    setActiveStringTensionLbs(this.stringTensionLbs);
  }

  public setStringTensionLbs(lbs: number): StringTensionAudioProfile {
    const saved = saveStringTensionLbs(lbs);
    this.stringTensionLbs = saved;
    setActiveStringTensionLbs(saved);
    return this.getStringTensionAudioProfile();
  }

  public getStringTensionLbs(): number {
    return this.stringTensionLbs;
  }

  public setAcousticMode(mode: GamePlayMode): void {
    this.acousticMode = mode;
    if (this.reverbWetGain) {
      this.reverbWetGain.gain.value = mode === 'REALISTIC' ? 0.19 : BWF_SUPER1000_REVERB_MIX;
    }
    if (this.reverbHpf) {
      // Strictly preserve 250 Hz high-pass protection in both modes
      this.reverbHpf.frequency.value = BWF_SUPER1000_HPF_HZ;
    }
  }

  public getAcousticMode(): GamePlayMode {
    return this.acousticMode;
  }

  /**
   * Short crisp tension-scaled string-bed pluck sound for Workshop inspection.
   */
  public playStringPluck(tensionLbs: number = this.stringTensionLbs): void {
    const safeLbs = Number.isFinite(tensionLbs) ? Math.max(22, Math.min(34, tensionLbs)) : 26;
    if (!this.ctx || this.ctx.state !== 'running' || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    const mod = computeStringTensionModifiers(safeLbs);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const baseHz = 520 * mod.acousticPitchMult;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.96, now + 0.14);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1480 * mod.acousticPitchMult;
    bp.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.14, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.025);

    osc.connect(g).connect(this.masterGain);
    noise.connect(bp).connect(ng).connect(this.masterGain);
    if (this.reverbHpf) {
      const send = this.ctx.createGain();
      send.gain.value = 0.14;
      g.connect(send);
      send.connect(this.reverbHpf);
    }

    osc.start(now);
    osc.stop(now + 0.18);
    noise.start(now, 0);
    noise.stop(now + 0.03);
  }

  public getStringTensionAudioProfile(): StringTensionAudioProfile {
    const mod = computeStringTensionModifiers(this.stringTensionLbs);
    return {
      tensionLbs: mod.tensionLbs,
      effectivePitchScale: this.pitchScale * mod.acousticPitchMult,
      bodyShelfDb: mod.acousticBodyShelfDb,
      crispHighDb: mod.acousticCrispHighDb,
      decayScale: mod.acousticDecayScale,
    };
  }

  public bindContext(ctx: AudioContext, destination: AudioNode): AudioNode {
    if (this.ctx === ctx && this.masterGain) {
      return this.masterGain;
    }
    this.ctx = ctx;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.12;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1.0;
    this.masterGain.connect(this.compressor);
    this.compressor.connect(destination);

    this.noiseBuffer = this.buildNoiseBuffer(ctx);

    try {
      this.reverbHpf = ctx.createBiquadFilter();
      this.reverbHpf.type = 'highpass';
      this.reverbHpf.frequency.value = BWF_SUPER1000_HPF_HZ;
      this.reverbHpf.Q.value = BWF_SUPER1000_HPF_Q;

      this.reverbConvolver = ctx.createConvolver();
      this.reverbConvolver.buffer = this.buildSuper1000Impulse(ctx);

      this.reverbWetGain = ctx.createGain();
      this.reverbWetGain.gain.value = BWF_SUPER1000_REVERB_MIX;

      this.reverbHpf.connect(this.reverbConvolver);
      this.reverbConvolver.connect(this.reverbWetGain);
      this.reverbWetGain.connect(this.compressor);
    } catch {
      this.reverbHpf = null;
      this.reverbConvolver = null;
      this.reverbWetGain = null;
    }

    return this.masterGain;
  }

  public unlockSilentBuffer(ctx: AudioContext): void {
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (!this.unlockedSilentBuffer || ctx.state !== 'running') {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
        this.unlockedSilentBuffer = true;
      }
    } catch {
      // ignore unlock errors in headless or restricted contexts
    }
  }

  public preloadSamples(
    fetchImpl: typeof fetch | undefined = typeof fetch !== 'undefined' ? fetch : undefined,
  ): Promise<BwfSampleLoadStats> {
    if (this.preloadPromise) {
      return this.preloadPromise;
    }
    if (!fetchImpl || !this.ctx) {
      return Promise.resolve({ loaded: 0, failed: 0 });
    }
    const ctx = this.ctx;
    this.preloadPromise = (async () => {
      let loaded = 0;
      let failed = 0;
      await Promise.all(
        BWF_ALL_WAV_URLS.map(async (url) => {
          try {
            const res = await fetchImpl(url);
            if (!res.ok) {
              failed += 1;
              return;
            }
            const ab = await res.arrayBuffer();
            if (!isValidRiffWavBuffer(ab)) {
              failed += 1;
              return;
            }
            const decoded = await ctx.decodeAudioData(ab.slice(0));
            this.sampleCache.set(url, decoded);
            loaded += 1;
          } catch {
            failed += 1;
          }
        }),
      );
      return { loaded, failed };
    })();
    return this.preloadPromise;
  }

  public getLoadedSampleCount(): number {
    return this.sampleCache.size;
  }

  public resetDebounce(): void {
    this.lastHitTriggerMs = -Infinity;
    this.lastContactKey = null;
  }

  public getAudioPathDiagnostics(): {
    loadedCount: number;
    expectedCount: number;
    usingSamples: boolean;
    reverbMix: number;
    reverbHpfHz: number;
    reverbHpfQ: number;
    pitchScale: number;
  } {
    return {
      loadedCount: this.sampleCache.size,
      expectedCount: BWF_ALL_WAV_URLS.length,
      usingSamples: this.sampleCache.size > 0,
      reverbMix: this.reverbMix,
      reverbHpfHz: this.reverbHpfHz,
      reverbHpfQ: this.reverbHpfQ,
      pitchScale: this.pitchScale,
    };
  }

  public getInputBus(): AudioNode | null {
    return this.masterGain;
  }

  public getReverbSendNode(): AudioNode | null {
    return this.reverbHpf;
  }

  public playHit(
    targetBus: AudioNode,
    quality: HitQuality,
    speedMs: number,
    shotCategory?: ShotCategory,
    contactKey?: string,
    nowMs?: number,
  ): { soundKey: BwfShotSoundKey; usedSample: boolean; debounced?: boolean } {
    const soundKey = mapShotToBwfSoundKey(shotCategory);
    const ts =
      nowMs ??
      (typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now());
    if (
      (contactKey && contactKey === this.lastContactKey) ||
      ts - this.lastHitTriggerMs < BWF_HIT_DEBOUNCE_MS
    ) {
      return { soundKey, usedSample: false, debounced: true };
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      return { soundKey, usedSample: false };
    }

    this.lastHitTriggerMs = ts;
    this.lastContactKey = contactKey ?? null;

    const prof = BWF_SHOT_PROFILES[soundKey];
    const speedEnergy = Math.max(0.45, Math.min(1.18, speedMs / 82));
    const gainScale = prof.weight * (quality === 'sweet_spot' ? 1.0 : quality === 'off_center' ? 0.72 : 0.45);
    const wavUrl = quality === 'frame_hit' ? BWF_FRAME_MISHIT_WAV_URL : prof.wavUrl;
    const sample = this.sampleCache.get(wavUrl);

    if (sample) {
      this.triggerSamplePlayback(targetBus, sample, prof, gainScale);
      return { soundKey, usedSample: true };
    }

    this.triggerBg65Synth(targetBus, prof, gainScale * speedEnergy, quality);
    return { soundKey, usedSample: false };
  }

  private triggerSamplePlayback(
    targetBus: AudioNode,
    sample: AudioBuffer,
    prof: BwfShotAudioProfile,
    gainScale: number,
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const tensionMod = computeStringTensionModifiers(this.stringTensionLbs);
    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    // Lock BG65 pitch character (0.94x) coupled with live 24-30 lbs string tension & subtle +-2% variation
    src.playbackRate.value =
      prof.pitchScale * tensionMod.acousticPitchMult * (0.985 + Math.random() * 0.03);

    let chain: AudioNode = src;
    if (Math.abs(tensionMod.acousticBodyShelfDb) > 0.05) {
      const bodyShelf = this.ctx.createBiquadFilter();
      bodyShelf.type = 'lowshelf';
      bodyShelf.frequency.value = 300;
      bodyShelf.gain.value = tensionMod.acousticBodyShelfDb;
      chain.connect(bodyShelf);
      chain = bodyShelf;
    }
    if (Math.abs(tensionMod.acousticCrispHighDb) > 0.05) {
      const crispShelf = this.ctx.createBiquadFilter();
      crispShelf.type = 'highshelf';
      crispShelf.frequency.value = 3200;
      crispShelf.gain.value = tensionMod.acousticCrispHighDb;
      chain.connect(crispShelf);
      chain = crispShelf;
    }
    if (prof.highpassHz) {
      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = prof.highpassHz;
      hpf.Q.value = 0.75;
      chain.connect(hpf);
      chain = hpf;
    }
    if (prof.cutBandHz) {
      const notch = this.ctx.createBiquadFilter();
      notch.type = 'peaking';
      notch.frequency.value = prof.cutBandHz;
      notch.Q.value = 1.4;
      notch.gain.value = -7.5;
      chain.connect(notch);
      chain = notch;
    }
    if (prof.boostFreqHz) {
      const peak = this.ctx.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = prof.boostFreqHz;
      peak.Q.value = Math.min(
        prof.key === 'defensive_lift' ? 1.6 : BWF_MAX_RESONANCE_Q,
        prof.boostQ ?? 1.4,
      );
      peak.gain.value = Math.min(2.5, prof.boostGainDb ?? 2.0);
      chain.connect(peak);
      chain = peak;
    }

    // Tighten smash sub-220 Hz tail within <= 65 ms so heavy cannon rumble turns into crisp string crack
    if (prof.key === 'jump_smash' || prof.key === 'stick_smash') {
      const subTrim = this.ctx.createBiquadFilter();
      subTrim.type = 'lowshelf';
      subTrim.frequency.value = 220;
      subTrim.gain.setValueAtTime(-2.5, now);
      subTrim.gain.linearRampToValueAtTime(-14.0, now + BWF_SMASH_LOW_DECAY_MS / 1000);
      chain.connect(subTrim);
      chain = subTrim;
    }

    // Gentle upper-band tame LPF eliminates sporadic metallic whistle tail
    const tameLp = this.ctx.createBiquadFilter();
    tameLp.type = 'lowpass';
    tameLp.frequency.value = 6800;
    tameLp.Q.value = 0.7;
    chain.connect(tameLp);
    chain = tameLp;

    const outGain = this.ctx.createGain();
    outGain.gain.setValueAtTime(Math.max(0.05, Math.min(1.25, gainScale)), now);
    chain.connect(outGain);
    outGain.connect(targetBus);

    if (this.reverbHpf) {
      const revSend = this.ctx.createGain();
      revSend.gain.value = BWF_SUPER1000_REVERB_MIX;
      outGain.connect(revSend);
      revSend.connect(this.reverbHpf);
    }

    src.start(now);
  }

  private triggerBg65Synth(
    targetBus: AudioNode,
    prof: BwfShotAudioProfile,
    gainScale: number,
    quality: HitQuality,
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const tensionMod = computeStringTensionModifiers(this.stringTensionLbs);
    const decaySec = Math.min(
      BWF_SMASH_LOW_DECAY_MS / 1000,
      (prof.decayMs / 1000) * tensionMod.acousticDecayScale,
    );

    // 1. Damped broadband cork/stringbed membrane impulse (NO resonant sine-sweep or sharp electronic whistle)
    const bodyNoise = this.ctx.createBufferSource();
    bodyNoise.buffer = this.noiseBuffer;
    const bodyBp = this.ctx.createBiquadFilter();
    bodyBp.type = 'bandpass';
    bodyBp.frequency.setValueAtTime(
      quality === 'frame_hit'
        ? 620 * tensionMod.acousticPitchMult
        : Math.min(360, Math.max(185, prof.bodyStartHz * tensionMod.acousticPitchMult)),
      now,
    );
    bodyBp.Q.value = 1.25;

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(Math.max(0.04, gainScale * 0.52), now + 0.0012);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + decaySec);

    let bodyOut: AudioNode = bodyGain;
    if (prof.boostFreqHz) {
      const pk = this.ctx.createBiquadFilter();
      pk.type = 'peaking';
      pk.frequency.value = prof.boostFreqHz * tensionMod.acousticPitchMult;
      pk.Q.value = Math.min(
        prof.key === 'defensive_lift' ? 1.6 : BWF_MAX_RESONANCE_Q,
        prof.boostQ ?? 1.4,
      );
      pk.gain.value = Math.min(2.5, prof.boostGainDb ?? 2.0);
      bodyGain.connect(pk);
      bodyOut = pk;
    }
    bodyNoise.connect(bodyBp).connect(bodyGain);
    bodyOut.connect(targetBus);
    bodyNoise.start(now, Math.random() * 0.04);
    bodyNoise.stop(now + decaySec + 0.01);

    // 2. Crisp BG65 transient string crack + optional slice brush noise (Q <= 1.8, zero ping artifacts)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = prof.highpassHz ? 'highpass' : 'bandpass';
    bp.frequency.setValueAtTime(
      prof.highpassHz ??
        (quality === 'frame_hit' ? 2650 : 1750 * prof.pitchScale) * tensionMod.acousticPitchMult,
      now,
    );
    bp.Q.value = prof.highpassHz ? 0.75 : 1.6;

    const nGain = this.ctx.createGain();
    const brushDur = prof.brushMs ? Math.min(0.055, prof.brushMs / 1000) : Math.min(0.042, decaySec * 0.65);
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(Math.max(0.03, gainScale * 0.64), now + 0.0008);
    nGain.gain.exponentialRampToValueAtTime(0.0008, now + brushDur);

    let noiseOut: AudioNode = nGain;
    if (Math.abs(tensionMod.acousticBodyShelfDb) > 0.05) {
      const lowShelf = this.ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 300;
      lowShelf.gain.value = tensionMod.acousticBodyShelfDb;
      noiseOut.connect(lowShelf);
      noiseOut = lowShelf;
    }
    if (Math.abs(tensionMod.acousticCrispHighDb) > 0.05) {
      const highShelf = this.ctx.createBiquadFilter();
      highShelf.type = 'highshelf';
      highShelf.frequency.value = 3200;
      highShelf.gain.value = tensionMod.acousticCrispHighDb;
      noiseOut.connect(highShelf);
      noiseOut = highShelf;
    }

    // Gentle upper-band tame LPF eliminates high-frequency metallic whistle overtones
    const tameLp = this.ctx.createBiquadFilter();
    tameLp.type = 'lowpass';
    tameLp.frequency.value = 6800;
    tameLp.Q.value = 0.7;
    noiseOut.connect(tameLp);
    noiseOut = tameLp;

    noise.connect(bp).connect(nGain);
    noiseOut.connect(targetBus);
    if (this.reverbHpf) {
      const send = this.ctx.createGain();
      send.gain.value = BWF_SUPER1000_REVERB_MIX;
      noiseOut.connect(send);
      send.connect(this.reverbHpf);
    }
    noise.start(now, Math.random() * 0.04);
    noise.stop(now + brushDur + 0.01);
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(128, Math.floor((ctx.sampleRate || 44100) * 0.25));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate || 44100);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private buildSuper1000Impulse(ctx: AudioContext): AudioBuffer {
    const sr = ctx.sampleRate || 44100;
    // Short, warm arena impulse (0.42 s, steep decay, 1-pole ~2.4 kHz LPF) removing warehouse cannon echo
    const durationSec = 0.42;
    const length = Math.max(256, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);
    const dt = 1 / sr;
    const rc = 1 / (2 * Math.PI * 2400);
    const lpAlpha = dt / (rc + dt);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lpState = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.exp(-8.2 * t);
        const white = (Math.random() * 2 - 1) * env * 0.42;
        lpState = lpState + lpAlpha * (white - lpState);
        data[i] = lpState;
      }
    }
    return buffer;
  }

  public dispose(): void {
    this.sampleCache.clear();
    this.resetDebounce();
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.reverbConvolver = null;
    this.reverbHpf = null;
    this.reverbWetGain = null;
    this.noiseBuffer = null;
  }
}
