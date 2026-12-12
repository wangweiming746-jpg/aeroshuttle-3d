import {
  FIXED_DT,
  Vec3Math,
  stepShuttle,
  type GroundImpactEvent,
  type NetCollisionEvent,
  type ShuttleSimOptions,
  type ShuttleState,
  type Vec3,
} from '@aeroshuttle/shared';
import {
  DEFAULT_LAUNCHER_PARAMS,
  createLaunchShuttleState,
  type LauncherParams,
  type TimeScale,
} from './launcherConfig.js';

export interface TrailSample {
  position: Vec3;
  speed: number;
  time: number;
}

export interface GhostSnapshot {
  position: Vec3;
  noseAxis: Vec3;
  axialSpinAngle: number;
  time: number;
}

export interface SandboxTelemetry {
  isRunning: boolean;
  isPaused: boolean;
  timeScale: TimeScale;
  flightTime: number;
  speedMs: number;
  speedKmh: number;
  heightM: number;
  position: Vec3;
  peakHeight: number;
  alignmentAngleDeg: number;
  flipTime90Ms: number | null;
  flipTime20Ms: number | null;
  netCollision: NetCollisionEvent | null;
  groundImpact: GroundImpactEvent | null;
  trailPointCount: number;
  ghostCount: number;
}

const MAX_TRAIL_POINTS = 3000;
const MAX_HISTORY_TRAILS = 3;
const MAX_GHOST_SNAPSHOTS = 40;
const TRAIL_SAMPLE_INTERVAL = 1 / 120;

export class SandboxController {
  private params: LauncherParams;
  private timeScale: TimeScale = 1;
  private state: ShuttleState;
  private accumulator = 0;
  private isRunning = false;
  private isPaused = false;
  private axialSpinAngle = 0;

  private trailPoints: TrailSample[] = [];
  private previousTrails: TrailSample[][] = [];
  private ghostSnapshots: GhostSnapshot[] = [];
  private netCollisions: NetCollisionEvent[] = [];
  private groundImpact: GroundImpactEvent | null = null;

  private peakHeight = 0;
  private flipTime90Ms: number | null = null;
  private flipTime20Ms: number | null = null;
  private lastTrailTime = 0;
  private lastGhostTime = 0;

  constructor(initialParams: LauncherParams = DEFAULT_LAUNCHER_PARAMS) {
    this.params = { ...initialParams };
    this.state = createLaunchShuttleState(this.params);
    this.peakHeight = this.state.position.y;
  }

  public getParams(): LauncherParams {
    return { ...this.params };
  }

  public setParams(next: Partial<LauncherParams>): void {
    this.params = { ...this.params, ...next };
    if (!this.isRunning) {
      this.state = createLaunchShuttleState(this.params);
      this.peakHeight = this.state.position.y;
    }
  }

  public getTimeScale(): TimeScale {
    return this.timeScale;
  }

  public setTimeScale(scale: TimeScale): void {
    this.timeScale = scale;
  }

  public getState(): ShuttleState {
    return this.state;
  }

  public getAxialSpinAngle(): number {
    return this.axialSpinAngle;
  }

  public getTrailPoints(): readonly TrailSample[] {
    return this.trailPoints;
  }

  public getPreviousTrails(): readonly (readonly TrailSample[])[] {
    return this.previousTrails;
  }

  public getGhostSnapshots(): readonly GhostSnapshot[] {
    return this.ghostSnapshots;
  }

  public getNetCollisions(): readonly NetCollisionEvent[] {
    return this.netCollisions;
  }

  public getGroundImpact(): GroundImpactEvent | null {
    return this.groundImpact;
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
  }

  public togglePause(): boolean {
    if (!this.isRunning) {
      return this.isPaused;
    }
    this.isPaused = !this.isPaused;
    return this.isPaused;
  }

  public fire(overrideParams?: Partial<LauncherParams>): void {
    if (overrideParams) {
      this.params = { ...this.params, ...overrideParams };
    }
    if (this.trailPoints.length > 2) {
      this.previousTrails.push(this.trailPoints);
      if (this.previousTrails.length > MAX_HISTORY_TRAILS) {
        this.previousTrails.shift();
      }
    }

    this.state = createLaunchShuttleState(this.params);
    this.accumulator = 0;
    this.isRunning = true;
    this.isPaused = false;
    this.axialSpinAngle = 0;

    this.netCollisions = [];
    this.groundImpact = null;
    this.peakHeight = this.state.position.y;
    this.flipTime90Ms = null;
    this.flipTime20Ms = null;
    this.lastTrailTime = 0;
    this.lastGhostTime = 0;

    this.trailPoints = [
      {
        position: Vec3Math.clone(this.state.position),
        speed: Vec3Math.length(this.state.velocity),
        time: 0,
      },
    ];
    this.ghostSnapshots = [
      {
        position: Vec3Math.clone(this.state.position),
        noseAxis: Vec3Math.clone(this.state.noseAxis),
        axialSpinAngle: 0,
        time: 0,
      },
    ];
  }

  public reset(clearHistory = false): void {
    this.state = createLaunchShuttleState(this.params);
    this.accumulator = 0;
    this.isRunning = false;
    this.isPaused = false;
    this.axialSpinAngle = 0;
    this.trailPoints = [];
    this.ghostSnapshots = [];
    this.netCollisions = [];
    this.groundImpact = null;
    this.peakHeight = this.state.position.y;
    this.flipTime90Ms = null;
    this.flipTime20Ms = null;
    this.lastTrailTime = 0;
    this.lastGhostTime = 0;
    if (clearHistory) {
      this.previousTrails = [];
    }
  }

  /**
   * Advance simulation using fixed 240 Hz steps scaled by current slow-motion multiplier.
   * Uses frameDeltaSec directly without hidden randomness so slow-motion preserves exact trajectories.
   */
  public update(frameDeltaSec: number): number {
    if (!this.isRunning || this.isPaused || this.state.isGrounded) {
      return 0;
    }

    const clampedDelta = Math.max(0, Math.min(frameDeltaSec, 0.25));
    this.accumulator += clampedDelta * this.timeScale;

    let steps = 0;
    while (this.accumulator + 1e-12 >= FIXED_DT && !this.state.isGrounded) {
      this.accumulator -= FIXED_DT;
      this.stepOnce();
      steps += 1;
    }

    if (this.state.isGrounded) {
      this.isRunning = false;
    }

    return steps;
  }

  /**
   * Step exactly one 240 Hz tick forward for frame-by-frame inspection.
   */
  public stepSingleTick(): void {
    if (this.state.isGrounded) {
      return;
    }
    if (!this.isRunning && this.trailPoints.length === 0) {
      this.fire();
      this.isPaused = true;
    }
    this.stepOnce();
    if (this.state.isGrounded) {
      this.isRunning = false;
    }
  }

  private getSimOptions(): ShuttleSimOptions {
    return {
      wind: { x: this.params.windX, y: 0, z: this.params.windZ },
      enableSkirtCompression: this.params.enableSkirtCompression,
      stopOnGround: true,
    };
  }

  private stepOnce(): void {
    const res = stepShuttle(this.state, this.getSimOptions(), FIXED_DT);
    this.state = res.state;

    const axialRate = Vec3Math.dot(this.state.angularVelocity, this.state.noseAxis);
    this.axialSpinAngle += axialRate * FIXED_DT;

    if (this.state.position.y > this.peakHeight) {
      this.peakHeight = this.state.position.y;
    }

    const speed = Vec3Math.length(this.state.velocity);
    if (speed > 0.2 && !this.state.isGrounded) {
      const angleDeg =
        (Vec3Math.angleBetween(this.state.noseAxis, this.state.velocity) * 180) / Math.PI;
      const tMs = this.state.time * 1000;
      if (this.flipTime90Ms === null && angleDeg <= 90) {
        this.flipTime90Ms = tMs;
      }
      if (this.flipTime20Ms === null && angleDeg <= 20) {
        this.flipTime20Ms = tMs;
      }
    }

    if (res.netCollision) {
      this.netCollisions.push(res.netCollision);
    }
    if (res.groundImpact) {
      this.groundImpact = res.groundImpact;
    }

    const forceSample = Boolean(res.netCollision || res.groundImpact);

    if (
      (forceSample || this.state.time - this.lastTrailTime >= TRAIL_SAMPLE_INTERVAL - 1e-9) &&
      this.trailPoints.length < MAX_TRAIL_POINTS
    ) {
      this.trailPoints.push({
        position: Vec3Math.clone(this.state.position),
        speed,
        time: this.state.time,
      });
      this.lastTrailTime = this.state.time;
    }

    // Dense afterimage snapshots during the first 120 ms (180° flip zone), sparser later
    const ghostInterval = this.state.time <= 0.12 ? 0.008 : 0.065;
    if (
      (forceSample || this.state.time - this.lastGhostTime >= ghostInterval - 1e-9) &&
      this.ghostSnapshots.length < MAX_GHOST_SNAPSHOTS
    ) {
      this.ghostSnapshots.push({
        position: Vec3Math.clone(this.state.position),
        noseAxis: Vec3Math.clone(this.state.noseAxis),
        axialSpinAngle: this.axialSpinAngle,
        time: this.state.time,
      });
      this.lastGhostTime = this.state.time;
    }
  }

  public getTelemetry(): SandboxTelemetry {
    const speedMs = Vec3Math.length(this.state.velocity);
    const alignmentAngleDeg =
      speedMs > 0.2
        ? (Vec3Math.angleBetween(this.state.noseAxis, this.state.velocity) * 180) / Math.PI
        : 0;

    return {
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      timeScale: this.timeScale,
      flightTime: this.state.time,
      speedMs,
      speedKmh: speedMs * 3.6,
      heightM: this.state.position.y,
      position: Vec3Math.clone(this.state.position),
      peakHeight: this.peakHeight,
      alignmentAngleDeg,
      flipTime90Ms: this.flipTime90Ms,
      flipTime20Ms: this.flipTime20Ms,
      netCollision:
        this.netCollisions.length > 0
          ? this.netCollisions[this.netCollisions.length - 1]
          : null,
      groundImpact: this.groundImpact,
      trailPointCount: this.trailPoints.length,
      ghostCount: this.ghostSnapshots.length,
    };
  }
}
