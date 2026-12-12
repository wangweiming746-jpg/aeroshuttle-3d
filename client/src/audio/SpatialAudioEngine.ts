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

/**
 * 100% Procedural Web Audio API 3D HRTF Spatial Audio Synthesizer.
 * Synthesizes all 5 acoustic categories dynamically with zero external audio assets
 * and safely no-ops in headless/Node environments.
 */
export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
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
    }
    if (this.ctx.state === 'suspended') {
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

  private createHrtfPanner(pos: Vec3): PannerNode | null {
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
   * Synthesize distinct racket impact sound:
   *  - Net gentle pluck: ultra-short delicate stringbed touch for net drops/tumbles
   *  - sweet_spot: crisp explosive stringbed crack (1.8-4.5 kHz) + punchy 180-350 Hz body
   *  - off_center: dampened low-mid thud centered in 250-800 Hz
   *  - frame_hit: high-Q carbon/graphite rim knock in 2.5-6.0 kHz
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
    const panner = this.createHrtfPanner(pos);
    if (!panner) return;

    const now = this.ctx.currentTime;
    const energy = Math.max(0.32, Math.min(1.2, speedMs / 70));

    if (quality === 'frame_hit') {
      for (const freq of [2750, 4450]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.86, now + 0.028);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = 9.0;
        const og = this.ctx.createGain();
        og.gain.setValueAtTime(0.42, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
        osc.connect(bp).connect(og).connect(panner);
        osc.start(now);
        osc.stop(now + 0.036);
      }
      return;
    }

    if (shotCategory && GENTLE_NET_CATEGORIES.has(shotCategory) && speedMs < 24) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1950, now);
      bp.Q.value = 2.6;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      noise.connect(bp).connect(ng).connect(panner);
      noise.start(now);
      noise.stop(now + 0.036);

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.028);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.2, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      osc.connect(og).connect(panner);
      osc.start(now);
      osc.stop(now + 0.035);
      return;
    }

    if (quality === 'sweet_spot') {
      // Crisp 2.2 - 4.8 kHz explosive stringbed crack
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3250, now);
      bp.Q.value = 1.45;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.95 * energy, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
      noise.connect(bp).connect(ng).connect(panner);
      noise.start(now);
      noise.stop(now + 0.074);

      // Punchy 160 - 320 Hz impact thump body
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.054);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.88 * energy, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.058);
      osc.connect(og).connect(panner);
      osc.start(now);
      osc.stop(now + 0.062);

      // Crisp harmonic whip ping for heavy sweet-spot smashes
      if (speedMs >= 50) {
        const ping = this.ctx.createOscillator();
        ping.type = 'sine';
        ping.frequency.setValueAtTime(1320, now);
        ping.frequency.exponentialRampToValueAtTime(880, now + 0.042);
        const pg = this.ctx.createGain();
        pg.gain.setValueAtTime(0.32 * energy, now);
        pg.gain.exponentialRampToValueAtTime(0.001, now + 0.046);
        ping.connect(pg).connect(panner);
        ping.start(now);
        ping.stop(now + 0.05);
      }
    } else {
      // Off-center: damped thud centered 250 - 800 Hz
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(760, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.54 * energy, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      noise.connect(lp).connect(ng).connect(panner);
      noise.start(now);
      noise.stop(now + 0.058);

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(115, now + 0.048);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.52 * energy, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      osc.connect(og).connect(panner);
      osc.start(now);
      osc.stop(now + 0.06);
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

    const panner = this.createHrtfPanner({ x: pos.x, y: 0.05, z: pos.z });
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
    const panner = this.createHrtfPanner(pos);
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
      this.noiseBuffer = null;
    }
  }
}
