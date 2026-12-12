import type { HitQuality, ShotCategory, Vec3 } from '@aeroshuttle/shared';

export type SpatialAudioEvent =
  | { type: 'hit'; pos: Vec3; quality: HitQuality; speedMs: number; shotCategory?: ShotCategory }
  | { type: 'squeak'; pos: Vec3; intensity: number }
  | { type: 'net'; pos: Vec3; kind: 'mesh' | 'net_cord' | 'post' }
  | { type: 'hawkeye_start' }
  | { type: 'point'; winnerIsMe: boolean }
  | { type: 'verdict'; inBounds: boolean };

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
  // Layer 1: High-tension string crack + downward string ping (0–20 ms)
  crackGain: number;
  crackFreqHz: number;
  crackQ: number;
  pingGain: number;
  pingStartHz: number;
  pingEndHz: number;
  // Layer 2: Cork low-frequency punch (0–38 ms)
  corkGain: number;
  corkStartHz: number;
  corkEndHz: number;
  // Layer 3: Swing aerodynamic whoosh (350–1500 Hz sweep)
  whooshGain: number;
  whooshStartHz: number;
  whooshEndHz: number;
  // Layer 4: Indoor hall reverb wet send ratio
  reverbSendGain: number;
}

/**
 * Computes deterministic 4-layer acoustic synthesis parameters so heavy smashes,
 * clears, gentle net touches, off-center hits, and frame mishits differ unmistakably.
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

  if (quality === 'frame_hit') {
    return {
      isFrameHit: true,
      isGentleNet: false,
      crackGain: 0.36,
      crackFreqHz: 3900,
      crackQ: 8.5,
      pingGain: 0.42,
      pingStartHz: 2650,
      pingEndHz: 1850,
      corkGain: 0.14,
      corkStartHz: 150,
      corkEndHz: 75,
      whooshGain: 0.12 * energy,
      whooshStartHz: 320,
      whooshEndHz: 920,
      reverbSendGain: 0.12,
    };
  }

  if (isGentle) {
    return {
      isFrameHit: false,
      isGentleNet: true,
      crackGain: 0.24,
      crackFreqHz: 2450,
      crackQ: 2.8,
      pingGain: 0.16,
      pingStartHz: 780,
      pingEndHz: 420,
      corkGain: 0.18,
      corkStartHz: 165,
      corkEndHz: 85,
      whooshGain: 0.05,
      whooshStartHz: 320,
      whooshEndHz: 680,
      reverbSendGain: 0.08,
    };
  }

  const isHeavyAttack =
    shotCategory === 'smash' ||
    shotCategory === 'jump_smash' ||
    shotCategory === 'net_kill' ||
    speedMs >= 78;

  if (quality === 'sweet_spot') {
    return {
      isFrameHit: false,
      isGentleNet: false,
      crackGain: Math.min(1.15, (isHeavyAttack ? 0.98 : 0.78) * Math.max(0.75, energy)),
      crackFreqHz: isHeavyAttack ? 4100 : 3400,
      crackQ: isHeavyAttack ? 2.1 : 1.75,
      pingGain: isHeavyAttack ? 0.56 : 0.34,
      pingStartHz: isHeavyAttack ? 1180 : 1040,
      pingEndHz: 440,
      corkGain: Math.min(1.15, (isHeavyAttack ? 0.96 : 0.72) * Math.max(0.7, energy)),
      corkStartHz: isHeavyAttack ? 200 : 185,
      corkEndHz: 80,
      whooshGain: Math.min(0.45, (isHeavyAttack ? 0.34 : 0.22) * energy),
      whooshStartHz: 350,
      whooshEndHz: isHeavyAttack ? 1500 : 1180,
      reverbSendGain: isHeavyAttack ? 0.24 : 0.16,
    };
  }

  // off_center
  return {
    isFrameHit: false,
    isGentleNet: false,
    crackGain: 0.38 * energy,
    crackFreqHz: 1650,
    crackQ: 1.4,
    pingGain: 0.14,
    pingStartHz: 640,
    pingEndHz: 340,
    corkGain: 0.48 * energy,
    corkStartHz: 175,
    corkEndHz: 82,
    whooshGain: 0.18 * energy,
    whooshStartHz: 340,
    whooshEndHz: 980,
    reverbSendGain: 0.12,
  };
}

/**
 * 4-Layer Procedural Web Audio API 3D HRTF Spatial Audio Synthesizer:
 * 1) High-tension string crack + downward tension ping (2.6–5.4 kHz + 1180->440 Hz)
 * 2) Cork low-frequency body impact (200->80 Hz)
 * 3) Speed-linked swing whoosh (350->1500 Hz)
 * 4) Indoor badminton hall Convolver reverb (0.38 s IR, 14% wet mix)
 */
export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.75;
  private muted = false;
  private lastSqueakTimeMs = 0;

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
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);

      try {
        this.reverbNode = this.ctx.createConvolver();
        this.reverbNode.buffer = this.buildHallImpulseBuffer(this.ctx, 0.38);
        this.reverbWetGain = this.ctx.createGain();
        this.reverbWetGain.gain.value = 0.14;
        this.reverbNode.connect(this.reverbWetGain);
        this.reverbWetGain.connect(this.masterGain);
      } catch {
        this.reverbNode = null;
        this.reverbWetGain = null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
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
    const length = Math.max(256, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const tNorm = i / length;
        const decay = Math.exp(-5.4 * tNorm);
        // Subtle early reflection boost + diffuse hall tail
        const early = i < ctx.sampleRate * 0.03 ? 1.15 : 0.72;
        data[i] = (Math.random() * 2 - 1) * decay * early;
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

  public updateListener(pos: Vec3, forward: Vec3, up: Vec3): void {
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

  private createHrtfPanner(pos: Vec3, reverbSend = 0): PannerNode | null {
    if (!this.ctx || !this.masterGain) {
      return null;
    }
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
    panner.connect(this.masterGain);
    if (reverbSend > 0 && this.reverbNode) {
      const sendGain = this.ctx.createGain();
      sendGain.gain.value = reverbSend;
      panner.connect(sendGain);
      sendGain.connect(this.reverbNode);
    }
    return panner;
  }

  public dispatchEvent(evt: SpatialAudioEvent): void {
    switch (evt.type) {
      case 'hit':
        this.playRacketHit(evt.pos, evt.quality, evt.speedMs, evt.shotCategory);
        break;
      case 'squeak':
        this.playShoeSqueak(evt.pos, evt.intensity);
        break;
      case 'net':
        this.playNetContact(evt.pos, evt.kind);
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
    }
  }

  /**
   * 4-Layer Physical Acoustic Racket Hit Synthesis
   */
  public playRacketHit(
    pos: Vec3,
    quality: HitQuality,
    speedMs: number,
    shotCategory?: ShotCategory,
  ): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.noiseBuffer) {
      return;
    }
    const prof = computeHitAcousticProfile(quality, speedMs, shotCategory);
    const panner = this.createHrtfPanner(pos, prof.reverbSendGain);
    if (!panner) return;

    const now = this.ctx.currentTime;

    // Layer 1A: High-tension string crack (2.6–5.4 kHz high-Q bandpass noise, 0–22 ms)
    const crackNoise = this.ctx.createBufferSource();
    crackNoise.buffer = this.noiseBuffer;
    const crackBp = this.ctx.createBiquadFilter();
    crackBp.type = 'bandpass';
    crackBp.frequency.setValueAtTime(prof.crackFreqHz, now);
    crackBp.Q.value = prof.crackQ;
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(Math.max(0.001, prof.crackGain), now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    crackNoise.connect(crackBp).connect(crackGain).connect(panner);
    crackNoise.start(now);
    crackNoise.stop(now + 0.032);

    // Layer 1B: String tension harmonic ping (1180 Hz -> 440 Hz fast drop)
    const pingOsc = this.ctx.createOscillator();
    pingOsc.type = prof.isFrameHit ? 'triangle' : 'sine';
    pingOsc.frequency.setValueAtTime(prof.pingStartHz, now);
    pingOsc.frequency.exponentialRampToValueAtTime(prof.pingEndHz, now + 0.024);
    const pingGain = this.ctx.createGain();
    pingGain.gain.setValueAtTime(Math.max(0.001, prof.pingGain), now);
    pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    pingOsc.connect(pingGain).connect(panner);
    pingOsc.start(now);
    pingOsc.stop(now + 0.032);

    // Layer 2: Cork low-frequency punch (200 Hz -> 80 Hz, 0–38 ms)
    const corkOsc = this.ctx.createOscillator();
    corkOsc.type = 'triangle';
    corkOsc.frequency.setValueAtTime(prof.corkStartHz, now);
    corkOsc.frequency.exponentialRampToValueAtTime(prof.corkEndHz, now + 0.038);
    const corkGain = this.ctx.createGain();
    corkGain.gain.setValueAtTime(Math.max(0.001, prof.corkGain), now);
    corkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.044);
    corkOsc.connect(corkGain).connect(panner);
    corkOsc.start(now);
    corkOsc.stop(now + 0.048);

    // Layer 3: Swing aerodynamic whoosh (swept 350 Hz -> 1500 Hz bandpass)
    if (prof.whooshGain > 0.03) {
      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;
      const wBp = this.ctx.createBiquadFilter();
      wBp.type = 'bandpass';
      wBp.frequency.setValueAtTime(prof.whooshStartHz, now);
      wBp.frequency.exponentialRampToValueAtTime(prof.whooshEndHz, now + 0.075);
      wBp.Q.value = 1.6;
      const wGain = this.ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(prof.whooshGain, now + 0.015);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.082);
      whoosh.connect(wBp).connect(wGain).connect(panner);
      whoosh.start(now);
      whoosh.stop(now + 0.09);
    }
  }

  /**
   * High-frequency PU court shoe friction squeak (2.2 - 4.2 kHz narrowband) on sharp deceleration.
   */
  public playShoeSqueak(pos: Vec3, intensity = 0.7): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) {
      return;
    }
    const nowMs = performance.now();
    if (nowMs - this.lastSqueakTimeMs < 180) {
      return;
    }
    this.lastSqueakTimeMs = nowMs;

    const panner = this.createHrtfPanner({ x: pos.x, y: 0.05, z: pos.z }, 0.08);
    if (!panner) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = 2350 + Math.random() * 850;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.linearRampToValueAtTime(Math.min(4150, baseFreq * 1.24), now + 0.032);
    osc.frequency.linearRampToValueAtTime(Math.max(2200, baseFreq * 0.94), now + 0.082);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = Math.min(4100, baseFreq * 1.1);
    bp.Q.value = 7.5;

    const gain = this.ctx.createGain();
    const peak = Math.max(0.07, Math.min(0.26, intensity * 0.24));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.088);

    osc.connect(bp).connect(gain).connect(panner);
    osc.start(now);
    osc.stop(now + 0.095);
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

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(kind === 'net_cord' ? 340 : 195, now);
    osc.frequency.exponentialRampToValueAtTime(122, now + 0.14);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.38, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(og).connect(panner);
    osc.start(now);
    osc.stop(now + 0.16);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    noise.connect(bp).connect(ng).connect(panner);
    noise.start(now);
    noise.stop(now + 0.1);
  }

  public playHawkEyeScanCue(): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.24);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public playPointCue(winnerIsMe: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const notes = winnerIsMe ? [523.25, 659.25] : [392.0, 329.63];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.075;
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain).connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  }

  public playVerdictCue(inBounds: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const notes = inBounds ? [587.33, 880] : [440, 311.13];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.09;
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain).connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  public dispose(): void {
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
