import type { HitQuality, ShotCategory } from '@aeroshuttle/shared';

export const BWF_BG65_PITCH_SCALE = 0.94;
export const BWF_SUPER1000_REVERB_MIX = 0.18;
export const BWF_SUPER1000_HPF_HZ = 250;
export const BWF_SUPER1000_HPF_Q = 0.7;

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
    bodyEndHz: 82 * BWF_BG65_PITCH_SCALE,
    decayMs: 75,
  },
  stick_smash: {
    key: 'stick_smash',
    weight: 1.0,
    pitchScale: BWF_BG65_PITCH_SCALE,
    wavUrl: '/audio/shots/BWF_stick_smash_30lbs_exbolt63.wav',
    bodyStartHz: 275 * BWF_BG65_PITCH_SCALE,
    bodyEndHz: 92 * BWF_BG65_PITCH_SCALE,
    decayMs: 65,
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
    bodyEndHz: 108 * BWF_BG65_PITCH_SCALE,
    decayMs: 58,
    cutBandHz: 350,
    boostFreqHz: 1900 * BWF_BG65_PITCH_SCALE,
    boostQ: 4.5,
    boostGainDb: 9,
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
  ): { soundKey: BwfShotSoundKey; usedSample: boolean } {
    const soundKey = mapShotToBwfSoundKey(shotCategory);
    if (!this.ctx || this.ctx.state !== 'running') {
      return { soundKey, usedSample: false };
    }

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
    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    // Lock BG65 pitch character (0.94x) with subtle +-2% human micro-variation
    src.playbackRate.value = prof.pitchScale * (0.985 + Math.random() * 0.03);

    let chain: AudioNode = src;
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
      peak.Q.value = prof.boostQ ?? 4.5;
      peak.gain.value = prof.boostGainDb ?? 9;
      chain.connect(peak);
      chain = peak;
    }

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
    const decaySec = prof.decayMs / 1000;

    // 1. Thick BG65 stringbed body thump
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = quality === 'frame_hit' ? 'square' : 'triangle';
    bodyOsc.frequency.setValueAtTime(prof.bodyStartHz, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(40, prof.bodyEndHz), now + decaySec);

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(Math.max(0.04, gainScale * 0.72), now + 0.0015);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + decaySec);

    let bodyOut: AudioNode = bodyGain;
    if (prof.boostFreqHz) {
      const pk = this.ctx.createBiquadFilter();
      pk.type = 'peaking';
      pk.frequency.value = prof.boostFreqHz;
      pk.Q.value = prof.boostQ ?? 4.5;
      pk.gain.value = prof.boostGainDb ?? 9;
      bodyGain.connect(pk);
      bodyOut = pk;
    }
    bodyOsc.connect(bodyGain);
    bodyOut.connect(targetBus);
    bodyOsc.start(now);
    bodyOsc.stop(now + decaySec + 0.012);

    // 2. Crisp BG65 transient crack + optional brush noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = prof.highpassHz ? 'highpass' : 'bandpass';
    bp.frequency.setValueAtTime(
      prof.highpassHz ?? (quality === 'frame_hit' ? 2850 : 1850 * prof.pitchScale),
      now,
    );
    bp.Q.value = prof.highpassHz ? 0.8 : 2.8;

    const nGain = this.ctx.createGain();
    const brushDur = prof.brushMs ? prof.brushMs / 1000 : Math.min(0.045, decaySec * 0.7);
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(Math.max(0.03, gainScale * 0.56), now + 0.0008);
    nGain.gain.exponentialRampToValueAtTime(0.0008, now + brushDur);

    noise.connect(bp).connect(nGain).connect(targetBus);
    if (this.reverbHpf) {
      const send = this.ctx.createGain();
      send.gain.value = BWF_SUPER1000_REVERB_MIX;
      nGain.connect(send);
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
    const durationSec = 0.75;
    const length = Math.max(256, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.exp(-5.4 * t);
        data[i] = (Math.random() * 2 - 1) * env * 0.45;
      }
    }
    return buffer;
  }

  public dispose(): void {
    this.sampleCache.clear();
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.reverbConvolver = null;
    this.reverbHpf = null;
    this.reverbWetGain = null;
    this.noiseBuffer = null;
  }
}
