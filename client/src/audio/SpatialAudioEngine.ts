import type { GamePlayMode, HitQuality, ShotCategory, Vec3 } from '@aeroshuttle/shared';
import { BwfBlastAudioEngine } from './BwfBlastAudioEngine.js';

export type SpatialAudioEvent =
  | { type: 'hit'; pos: Vec3; quality: HitQuality; speedMs: number; shotCategory?: ShotCategory; contactKey?: string }
  | { type: 'whiff'; pos: Vec3 }
  | { type: 'squeak'; pos: Vec3; intensity: number }
  | { type: 'net'; pos: Vec3; kind: 'mesh' | 'net_cord' | 'post' }
  | { type: 'floor_drop'; pos: Vec3 }
  | { type: 'hawkeye_start' }
  | { type: 'point'; winnerIsMe: boolean }
  | { type: 'verdict'; inBounds: boolean }
  | { type: 'crowd_cheer'; intensity?: number };

const GENTLE_NET_CATEGORIES: ReadonlySet<ShotCategory> = new Set([
  'net_drop',
  'net_tumble',
  'cross_net',
  'soft_transition',
  'short_serve',
]);

export interface HitAcousticProfile {
  isFrameHit: boolean;
  isGentleNet: boolean;
  usesSineSweep: false;
  // Physical 3-band non-harmonic bandpass noise resonators (0.3 ms attack, 6–12 ms decay)
  resonatorBandsHz: [number, number, number];
  resonatorGains: [number, number, number];
  resonatorQs: [number, number, number];
  resonatorDecayMs: number;
  // Fixed low-freq cork body thump (155–220 Hz, 16–22 ms decay, zero pitch sweep)
  corkFreqHz: number;
  corkDecayMs: number;
  corkGain: number;
  // Feather high-frequency air rush (4.8–9.2 kHz, 4–40 ms) + swing airflow (300–850 Hz)
  featherRushGain: number;
  featherRushMs: number;
  whooshGain: number;
  whooshStartHz: number;
  whooshEndHz: number;
  // Hall IR metadata
  hallIrDurationSec: 0.85;
  earlyReflectionMs: readonly [11, 22, 36, 52];
  reverbSendGain: number;
  // Backward-compatible summary fields for acoustic contrast assertions
  crackGain: number;
  crackFreqHz: number;
  crackQ: number;
  pingGain: number;
  pingStartHz: number;
  pingEndHz: number;
  corkStartHz: number;
  corkEndHz: number;
}

export interface HallImpulseProfile {
  durationSec: number;
  earlyReflectionMs: readonly [number, number, number, number];
  tailLowpassHz: number;
}

export function buildHallImpulseProfile(): HallImpulseProfile {
  return {
    durationSec: 0.85,
    earlyReflectionMs: [11, 22, 36, 52],
    tailLowpassHz: 3200,
  };
}

export function computeSpatialWetMix(distanceM: number): number {
  const t = Math.max(0, Math.min(1, (distanceM - 2) / 14));
  return 0.16 + t * 0.16; // 16% near -> 32% far
}

/**
 * Computes physical non-harmonic 3-band resonator + fixed cork thump + feather air rush parameters.
 * Zero downward sine-sweep oscillators are used.
 */
export function computeHitAcousticProfile(
  quality: HitQuality,
  speedMs: number,
  shotCategory?: ShotCategory,
): HitAcousticProfile {
  const energy = Math.max(0.28, Math.min(1.25, speedMs / 75));
  const isGentle = Boolean(
    shotCategory && GENTLE_NET_CATEGORIES.has(shotCategory) && speedMs < 24,
  );
  const hall = buildHallImpulseProfile();

  if (quality === 'frame_hit') {
    return {
      isFrameHit: true,
      isGentleNet: false,
      usesSineSweep: false,
      resonatorBandsHz: [680, 2650, 4800],
      resonatorGains: [0.34, 0.56, 0.36],
      resonatorQs: [9.5, 9.5, 8.2],
      resonatorDecayMs: 9,
      corkFreqHz: 158,
      corkDecayMs: 16,
      corkGain: 0.14,
      featherRushGain: 0.08 * energy,
      featherRushMs: 12,
      whooshGain: 0.12 * energy,
      whooshStartHz: 320,
      whooshEndHz: 780,
      hallIrDurationSec: 0.85,
      earlyReflectionMs: hall.earlyReflectionMs as [11, 22, 36, 52],
      reverbSendGain: 0.16,
      crackGain: 0.36,
      crackFreqHz: 4800,
      crackQ: 9.5,
      pingGain: 0.42,
      pingStartHz: 2650,
      pingEndHz: 2650,
      corkStartHz: 158,
      corkEndHz: 158,
    };
  }

  if (isGentle) {
    return {
      isFrameHit: false,
      isGentleNet: true,
      usesSineSweep: false,
      resonatorBandsHz: [410, 1280, 3200],
      resonatorGains: [0.14, 0.22, 0.12],
      resonatorQs: [4.2, 5.4, 3.8],
      resonatorDecayMs: 6.5,
      corkFreqHz: 168,
      corkDecayMs: 17,
      corkGain: 0.18,
      featherRushGain: 0.04,
      featherRushMs: 5,
      whooshGain: 0.05,
      whooshStartHz: 300,
      whooshEndHz: 620,
      hallIrDurationSec: 0.85,
      earlyReflectionMs: hall.earlyReflectionMs as [11, 22, 36, 52],
      reverbSendGain: 0.16,
      crackGain: 0.22,
      crackFreqHz: 3200,
      crackQ: 3.8,
      pingGain: 0.14,
      pingStartHz: 1280,
      pingEndHz: 1280,
      corkStartHz: 168,
      corkEndHz: 168,
    };
  }

  const isHeavyAttack =
    shotCategory === 'smash' ||
    shotCategory === 'jump_smash' ||
    shotCategory === 'net_kill' ||
    speedMs >= 78;

  if (quality === 'sweet_spot') {
    const crackGain = Math.min(1.15, (isHeavyAttack ? 0.98 : 0.78) * Math.max(0.75, energy));
    const corkGain = Math.min(1.15, (isHeavyAttack ? 0.96 : 0.72) * Math.max(0.7, energy));
    const rushMs = Math.round(Math.max(8, Math.min(40, (speedMs / 105) * 36)));
    return {
      isFrameHit: false,
      isGentleNet: false,
      usesSineSweep: false,
      resonatorBandsHz: isHeavyAttack ? [430, 1380, 4450] : [420, 1340, 3850],
      resonatorGains: [0.46 * energy, 0.82 * energy, crackGain],
      resonatorQs: isHeavyAttack ? [5.5, 7.5, 4.2] : [4.8, 6.6, 3.8],
      resonatorDecayMs: isHeavyAttack ? 8.5 : 10.5,
      corkFreqHz: isHeavyAttack ? 210 : 186,
      corkDecayMs: isHeavyAttack ? 21 : 19,
      corkGain,
      featherRushGain: Math.min(0.42, (isHeavyAttack ? 0.34 : 0.22) * energy),
      featherRushMs: rushMs,
      whooshGain: Math.min(0.45, (isHeavyAttack ? 0.34 : 0.22) * energy),
      whooshStartHz: 310,
      whooshEndHz: isHeavyAttack ? 850 : 720,
      hallIrDurationSec: 0.85,
      earlyReflectionMs: hall.earlyReflectionMs as [11, 22, 36, 52],
      reverbSendGain: isHeavyAttack ? 0.28 : 0.2,
      crackGain,
      crackFreqHz: isHeavyAttack ? 4450 : 3850,
      crackQ: isHeavyAttack ? 4.2 : 3.8,
      pingGain: 0.42 * energy,
      pingStartHz: 1380,
      pingEndHz: 1380,
      corkStartHz: isHeavyAttack ? 210 : 186,
      corkEndHz: isHeavyAttack ? 210 : 186,
    };
  }

  // off_center: slightly damped upper band, wooden/dull mid-focus
  return {
    isFrameHit: false,
    isGentleNet: false,
    usesSineSweep: false,
    resonatorBandsHz: [390, 1180, 2900],
    resonatorGains: [0.32 * energy, 0.44 * energy, 0.28 * energy],
    resonatorQs: [3.6, 4.5, 3.0],
    resonatorDecayMs: 11.5,
    corkFreqHz: 175,
    corkDecayMs: 18,
    corkGain: 0.48 * energy,
    featherRushGain: 0.14 * energy,
    featherRushMs: 16,
    whooshGain: 0.18 * energy,
    whooshStartHz: 300,
    whooshEndHz: 680,
    hallIrDurationSec: 0.85,
    earlyReflectionMs: hall.earlyReflectionMs as [11, 22, 36, 52],
    reverbSendGain: 0.18,
    crackGain: 0.38 * energy,
    crackFreqHz: 2900,
    crackQ: 3.0,
    pingGain: 0.14,
    pingStartHz: 1180,
    pingEndHz: 1180,
    corkStartHz: 175,
    corkEndHz: 175,
  };
}

/**
 * Physical Acoustic Badminton Audio Engine:
 * 1) 3 parallel high-Q bandpass noise resonators (430 Hz, 1380 Hz, 3.6-5.2 kHz; 0.3 ms attack, 6-12 ms decay, ±4% jitter)
 * 2) Ultra-short fixed low-freq cork thump (155-220 Hz, 16-22 ms, zero sine sweeps)
 * 3) Swing airflow whoosh (300-850 Hz) + feather air rush (4.8-9.2 kHz, 4-40 ms)
 * 4) Stereo/HRTF panning + distance air HF rolloff + 0.85 s dual-stage Hall IR (11/22/36/52 ms early reflections)
 */
export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.75;
  private muted = false;
  private acousticMode: GamePlayMode = 'ARCADE';
  private lastSqueakTimeMs = 0;
  private listenerPos: Vec3 = { x: 0, y: 1.65, z: -6.5 };
  public readonly bwfEngine = new BwfBlastAudioEngine();

  public unlock(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      const blastBus = this.bwfEngine.bindContext(this.ctx, this.ctx.destination);
      this.masterGain.connect(blastBus);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
      void this.bwfEngine.preloadSamples();

      try {
        const hallProfile = buildHallImpulseProfile();
        this.reverbNode = this.ctx.createConvolver();
        this.reverbNode.buffer = this.buildHallImpulseBuffer(this.ctx, hallProfile.durationSec);
        this.reverbWetGain = this.ctx.createGain();
        this.reverbWetGain.gain.value = this.bwfEngine.reverbMix;
        this.reverbNode.connect(this.reverbWetGain);
        this.reverbWetGain.connect(this.masterGain);
      } catch {
        this.reverbNode = null;
        this.reverbWetGain = null;
      }
    }
    this.bwfEngine.unlockSilentBuffer(this.ctx);
  }

  public suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.35);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private buildHallImpulseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const length = Math.max(256, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);
    const earlyMs = [11, 22, 36, 52];
    const earlyAmps = [0.68, 0.52, 0.38, 0.26];
    // 1-pole < 3.2 kHz lowpass RC coefficient for air absorption in hall tail
    const dt = 1 / sr;
    const rc = 1 / (2 * Math.PI * 3200);
    const lpAlpha = dt / (rc + dt);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lpState = 0;
      for (let i = 0; i < length; i++) {
        const tSec = i / sr;
        const decay = Math.exp(-4.6 * tSec);
        const white = (Math.random() * 2 - 1) * decay * 0.42;
        lpState = lpState + lpAlpha * (white - lpState);
        data[i] = tSec < 0.055 ? lpState * 0.35 : lpState;
      }
      // Inject 4 discrete indoor early reflections (floor 11 ms, side walls 22 ms, ceiling 36 ms, rear 52 ms)
      for (let e = 0; e < earlyMs.length; e++) {
        const jitterSamples = ch === 1 ? e * 7 - 5 : 0;
        const idx = Math.max(1, Math.min(length - 1, Math.round((earlyMs[e] / 1000) * sr) + jitterSamples));
        const sign = e % 2 === ch ? 1 : -1;
        data[idx] += sign * earlyAmps[e];
      }
    }
    return buffer;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setStringTensionLbs(lbs: number) {
    return this.bwfEngine.setStringTensionLbs(lbs);
  }

  public getStringTensionLbs(): number {
    return this.bwfEngine.getStringTensionLbs();
  }

  public setAcousticMode(mode: GamePlayMode): void {
    this.acousticMode = mode;
    this.bwfEngine.setAcousticMode(mode);
    if (this.reverbWetGain) {
      this.reverbWetGain.gain.value = mode === 'REALISTIC' ? 0.19 : this.bwfEngine.reverbMix;
    }
  }

  public getAcousticMode(): GamePlayMode {
    return this.acousticMode;
  }

  public playStringPluck(tensionLbs?: number): void {
    this.unlock();
    this.bwfEngine.playStringPluck(tensionLbs);
  }

  public updateListener(pos: Vec3, forward: Vec3, up: Vec3): void {
    this.listenerPos = { x: pos.x, y: pos.y, z: pos.z };
    if (!this.ctx || this.ctx.state !== 'running') {
      return;
    }
    const fLen = Math.hypot(forward.x, forward.y, forward.z) || 1;
    const uLen = Math.hypot(up.x, up.y, up.z) || 1;
    const listener = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setValueAtTime(pos.x, t);
      listener.positionY.setValueAtTime(pos.y, t);
      listener.positionZ.setValueAtTime(pos.z, t);
      listener.forwardX.setValueAtTime(forward.x / fLen, t);
      listener.forwardY.setValueAtTime(forward.y / fLen, t);
      listener.forwardZ.setValueAtTime(forward.z / fLen, t);
      listener.upX.setValueAtTime(up.x / uLen, t);
      listener.upY.setValueAtTime(up.y / uLen, t);
      listener.upZ.setValueAtTime(up.z / uLen, t);
    }
  }

  private createHrtfPanner(pos: Vec3, reverbSend = 0): AudioNode | null {
    if (!this.ctx || !this.masterGain) {
      return null;
    }
    const dist = Math.hypot(
      pos.x - this.listenerPos.x,
      pos.y - this.listenerPos.y,
      pos.z - this.listenerPos.z,
    );
    const dynamicWet = reverbSend > 0 ? computeSpatialWetMix(dist) * (reverbSend / 0.24) : 0;

    // Distance air absorption lowpass rolloff (20 kHz near -> 6.5 kHz far court)
    const airLp = this.ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = Math.max(6200, 19500 - dist * 850);

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.6;
    panner.maxDistance = 36;
    panner.rolloffFactor = 1.05;
    const t = this.ctx.currentTime;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(pos.x, t);
      panner.positionY.setValueAtTime(pos.y, t);
      panner.positionZ.setValueAtTime(pos.z, t);
    } else {
      panner.setPosition(pos.x, pos.y, pos.z);
    }
    airLp.connect(panner);
    panner.connect(this.masterGain);
    if (dynamicWet > 0 && this.reverbNode) {
      const sendGain = this.ctx.createGain();
      sendGain.gain.value = Math.min(0.45, Math.max(0.12, dynamicWet));
      panner.connect(sendGain);
      sendGain.connect(this.reverbNode);
    }
    return airLp;
  }

  public dispatchEvent(evt: SpatialAudioEvent): void {
    switch (evt.type) {
      case 'hit':
        this.playRacketHit(evt.pos, evt.quality, evt.speedMs, evt.shotCategory, evt.contactKey);
        break;
      case 'whiff':
        this.playWhiffWhoosh(evt.pos);
        break;
      case 'squeak':
        this.playShoeSqueak(evt.pos, evt.intensity);
        break;
      case 'net':
        this.playNetContact(evt.pos, evt.kind);
        break;
      case 'floor_drop':
        this.playFloorDrop(evt.pos);
        break;
      case 'hawkeye_start':
        this.playHawkEyeScanCue();
        break;
      case 'point':
        this.playPointCue(evt.winnerIsMe);
        break;
      case 'verdict':
        this.playVerdictCue(evt.inBounds);
        break;
      case 'crowd_cheer':
        this.playCrowdCheer(evt.intensity);
        break;
    }
  }

  /**
   * Physical Acoustic Racket Hit Synthesis (Zero downward sine-sweeps):
   *  - 3 parallel non-harmonic high-Q bandpass noise resonators (±4% jitter, 0.3 ms attack, 6–12 ms decay)
   *  - Ultra-short fixed low-frequency cork body thump (155–220 Hz, 16–22 ms decay)
   *  - Swing airflow (300–850 Hz) + high-speed feather air rush (4.8–9.2 kHz, 4–40 ms)
   */
  public playRacketHit(
    pos: Vec3,
    quality: HitQuality,
    speedMs: number,
    shotCategory?: ShotCategory,
    contactKey?: string,
  ): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.noiseBuffer) {
      return;
    }
    // Route exclusively through BwfBlastAudioEngine with contact debounce (zero duplicate reverb send)
    const outNode = this.createHrtfPanner(pos, 0);
    if (!outNode) return;
    this.bwfEngine.playHit(outNode, quality, speedMs, shotCategory, contactKey);
  }

  public playWhiffWhoosh(pos: Vec3): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.9;
    bp.frequency.setValueAtTime(950, now);
    bp.frequency.exponentialRampToValueAtTime(260, now + 0.14);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);

    const outNode = this.createHrtfPanner({ x: pos.x, y: pos.y + 1.4, z: pos.z }, 0.14);
    if (!outNode) return;
    src.connect(bp).connect(g).connect(outNode);
    src.start(now, Math.random() * 0.25);
    src.stop(now + 0.17);
  }

  public playFloorDrop(pos: Vec3): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.noiseBuffer) {
      return;
    }
    const outNode = this.createHrtfPanner({ x: pos.x, y: 0.02, z: pos.z }, 0.12);
    if (!outNode) return;
    const now = this.ctx.currentTime;
    // Realistic two-tap cork bounce on synthetic PVC court mat
    const taps = [
      { delay: 0, freq: 290, amp: 0.22, dur: 0.028 },
      { delay: 0.095, freq: 340, amp: 0.11, dur: 0.022 },
    ];
    for (const tap of taps) {
      const start = now + tap.delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(tap.freq, start);
      bp.Q.value = 2.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(tap.amp, start + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0008, start + tap.dur);
      src.connect(bp).connect(g).connect(outNode);
      src.start(start);
      src.stop(start + tap.dur + 0.006);
    }
  }

  /**
   * High-frequency PU court shoe friction squeak (2.2 - 4.2 kHz narrowband) on sharp deceleration.
   */
  public playShoeSqueak(pos: Vec3, intensity = 0.7): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.noiseBuffer) {
      return;
    }
    const nowMs = performance.now();
    const cooldownMs = this.acousticMode === 'REALISTIC' ? 160 : 220;
    if (nowMs - this.lastSqueakTimeMs < cooldownMs) {
      return;
    }
    this.lastSqueakTimeMs = nowMs;

    const revSend = this.acousticMode === 'REALISTIC' ? 0.14 : 0.06;
    const panner = this.createHrtfPanner({ x: pos.x, y: 0.05, z: pos.z }, revSend);
    if (!panner) return;

    const now = this.ctx.currentTime;
    const isReal = this.acousticMode === 'REALISTIC';
    const clampedInt = Math.max(0.2, Math.min(1.0, intensity));

    // Layer 1: Primary PU court sole friction chirp
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2150 + clampedInt * 650, now);
    bp.Q.value = isReal ? 2.8 : 2.2;
    const gain = this.ctx.createGain();
    const peak = Math.max(0.03, Math.min(isReal ? 0.14 : 0.1, clampedInt * (isReal ? 0.13 : 0.095)));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (isReal ? 0.065 : 0.045));
    noise.connect(bp).connect(gain).connect(panner);
    noise.start(now, Math.random() * 0.08);
    noise.stop(now + (isReal ? 0.072 : 0.052));

    // Layer 2 (REALISTIC): subtle secondary rubber chirp for authentic arena squeak
    if (isReal && clampedInt > 0.45) {
      const noise2 = this.ctx.createBufferSource();
      noise2.buffer = this.noiseBuffer;
      const bp2 = this.ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.frequency.setValueAtTime(3550 + clampedInt * 480, now + 0.048);
      bp2.Q.value = 3.0;
      const g2 = this.ctx.createGain();
      g2.gain.setValueAtTime(0.001, now + 0.048);
      g2.gain.linearRampToValueAtTime(peak * 0.55, now + 0.054);
      g2.gain.exponentialRampToValueAtTime(0.0008, now + 0.105);
      noise2.connect(bp2).connect(g2).connect(panner);
      noise2.start(now + 0.048, Math.random() * 0.08);
      noise2.stop(now + 0.112);
    }
  }

  /**
   * Net cord vibration / mesh swish (120 - 400 Hz damped oscillation + nylon brush) / post clang.
   */
  public playNetContact(pos: Vec3, kind: 'mesh' | 'net_cord' | 'post'): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.noiseBuffer) {
      return;
    }
    const panner = this.createHrtfPanner(pos, 0.1);
    if (!panner) return;

    const now = this.ctx.currentTime;
    if (kind === 'post') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(860, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.34, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain).connect(panner);
      osc.start(now);
      osc.stop(now + 0.24);
      return;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const cordBp = this.ctx.createBiquadFilter();
    cordBp.type = 'bandpass';
    cordBp.frequency.value = kind === 'net_cord' ? 320 : 195;
    cordBp.Q.value = 2.2;
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.001, now);
    og.gain.linearRampToValueAtTime(0.32, now + 0.001);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    noise.connect(cordBp).connect(og).connect(panner);

    const meshNoise = this.ctx.createBufferSource();
    meshNoise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1650;
    bp.Q.value = 1.8;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    meshNoise.connect(bp).connect(ng).connect(panner);

    noise.start(now);
    noise.stop(now + 0.085);
    meshNoise.start(now, 0.02);
    meshNoise.stop(now + 0.075);
  }

  public playHawkEyeScanCue(): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    // Crisp broadcast camera shutter / studio relay click-pulse (zero sci-fi rising sweep)
    const click = this.ctx.createBufferSource();
    click.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1420;
    bp.Q.value = 1.6;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.001, now);
    cg.gain.linearRampToValueAtTime(0.14, now + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
    click.connect(bp).connect(cg).connect(this.masterGain);
    click.start(now);
    click.stop(now + 0.038);

    const pulse = this.ctx.createOscillator();
    pulse.type = 'triangle';
    pulse.frequency.setValueAtTime(260, now + 0.04);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 900;
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.001, now + 0.04);
    pg.gain.linearRampToValueAtTime(0.09, now + 0.046);
    pg.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    pulse.connect(lpf).connect(pg).connect(this.masterGain);
    pulse.start(now + 0.04);
    pulse.stop(now + 0.15);
  }

  public playPointCue(winnerIsMe: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    // Sober, crisp broadcast acoustic tap (zero chat-bubble "du-ru" arpeggio)
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(winnerIsMe ? 310 : 240, now);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 1100;
    lpf.Q.value = 0.7;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(winnerIsMe ? 0.08 : 0.06, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.052);
    osc.connect(lpf).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);

    if (this.acousticMode === 'ARCADE') {
      // Warm stadium applause & cheer bed controlled strictly by master volume & mute
      this.playCrowdCheer(winnerIsMe ? 0.68 : 0.36);
    } else if (winnerIsMe && this.noiseBuffer) {
      const crowd = this.ctx.createBufferSource();
      crowd.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 980;
      bp.Q.value = 0.8;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.001, now + 0.03);
      cg.gain.linearRampToValueAtTime(0.028, now + 0.08);
      cg.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
      crowd.connect(bp).connect(cg).connect(this.masterGain);
      crowd.start(now + 0.03);
      crowd.stop(now + 0.26);
    }
  }

  public playVerdictCue(inBounds: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    // Calm, grounded tournament verdict tone (lowpass damped triangle)
    const notes = inBounds ? [392, 523.25] : [311.13, 246.94];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.085;
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      const lpf = this.ctx!.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 1600;
      lpf.Q.value = 0.7;
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.16);
      osc.connect(lpf).connect(gain).connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  }

  public playCrowdCheer(intensity = 0.85): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1.0, intensity));

    // Layer 1: Warm arena crowd roar swell (~1.2 s natural envelope)
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    roar.loop = true;
    const roarBp = this.ctx.createBiquadFilter();
    roarBp.type = 'bandpass';
    roarBp.frequency.setValueAtTime(680, now);
    roarBp.frequency.linearRampToValueAtTime(920, now + 0.25);
    roarBp.frequency.linearRampToValueAtTime(560, now + 1.18);
    roarBp.Q.value = 0.7;
    const roarGain = this.ctx.createGain();
    roarGain.gain.setValueAtTime(0.0008, now);
    roarGain.gain.linearRampToValueAtTime(0.09 * clamped, now + 0.14);
    roarGain.gain.exponentialRampToValueAtTime(0.0008, now + 1.2);
    roar.connect(roarBp).connect(roarGain).connect(this.masterGain);
    roar.start(now, Math.random() * 0.1);
    roar.stop(now + 1.24);

    // Layer 2: Soft stadium applause shimmer (1.6 kHz high-damped)
    const clap = this.ctx.createBufferSource();
    clap.buffer = this.noiseBuffer;
    clap.loop = true;
    const clapBp = this.ctx.createBiquadFilter();
    clapBp.type = 'bandpass';
    clapBp.frequency.setValueAtTime(1650, now);
    clapBp.Q.value = 0.9;
    const clapGain = this.ctx.createGain();
    clapGain.gain.setValueAtTime(0.0008, now + 0.03);
    clapGain.gain.linearRampToValueAtTime(0.055 * clamped, now + 0.2);
    clapGain.gain.exponentialRampToValueAtTime(0.0008, now + 1.12);
    clap.connect(clapBp).connect(clapGain).connect(this.masterGain);
    clap.start(now + 0.03, Math.random() * 0.12);
    clap.stop(now + 1.16);
  }

  public dispose(): void {
    this.bwfEngine.dispose();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.reverbNode = null;
      this.reverbWetGain = null;
      this.noiseBuffer = null;
    }
  }
}
