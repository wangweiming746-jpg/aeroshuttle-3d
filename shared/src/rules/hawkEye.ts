import type { Vec3 } from '../physics/types.js';
import { BWF_COURT, BWF_SHUTTLE } from './bwfConstants.js';
import {
  isPointInCourt,
  isPointInServiceBox,
  type CourtSide,
  type MatchMode,
  type ServiceCourt,
} from './courtGeometry.js';
import {
  clampEgregiousErrorRate,
  type MatchRuleConfig,
} from './matchRuleConfig.js';

export interface QuatDTO {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface TrajectoryFrame {
  time: number;
  position: Vec3;
  velocity: Vec3;
  noseAxis: Vec3;
  orientation: QuatDTO;
}

export interface TrueGroundCall {
  trueInBounds: boolean;
  onLine: boolean;
  /** Signed margin inside boundary (m): >= 0 IN, < 0 OUT */
  marginMeters: number;
  /** Signed margin in millimeters: >= 0 IN, < 0 OUT */
  marginMm: number;
  absDistanceToLineMm: number;
  closestLineAxis: 'x' | 'z';
  /** Outer edge coordinate of the nearest 40 mm white line */
  closestLineCoord: number;
  /** Which court half the shuttle landed in (+1 or -1) */
  landingSide: CourtSide;
  isServiceCheck: boolean;
}

export type LineJudgeCallType = 'ACCURATE' | 'EDGE_ERROR' | 'EGREGIOUS_BLUNDER';

export type PointReasonCode =
  | 'LINE_IN'
  | 'LINE_OUT'
  | 'NET_HIT'
  | 'NET_TOUCH'
  | 'NET_FAULT'
  | 'SERVICE_FAULT'
  | 'DOUBLE_HIT'
  | 'BODY_HIT';

export const HAWKEYE_MAX_LINE_DISTANCE_MM = 100; // M8.1: Only prompt Hawk-Eye within <= 100 mm of line

export interface PointEligibilityEvent {
  reason: PointReasonCode;
  winnerSide: 'playerA' | 'playerB';
  isGroundLineCall?: boolean;
  /** Perpendicular distance from cork to nearest valid line (mm); > 400 mm skips challenge prompt */
  absDistanceToLineMm?: number;
}

export interface LocalChallengeStateInput {
  phase: string;
  lastPoint: PointEligibilityEvent | null | undefined;
  challengesRemaining: Record<'playerA' | 'playerB', number>;
  alreadyChallengedThisPoint?: boolean;
}

/**
 * BWF Hawk-Eye IRS Rule (Fix 2 + M7.7 P0-6):
 * ONLY ground line boundary calls (LINE_IN / LINE_OUT) within <= 100 mm (0.10 m)
 * of the nearest valid line are eligible for Hawk-Eye review.
 * Net hits, net touches, service height/box faults, double hits, body hits,
 * and obvious midcourt/wide landings (> 100 mm) are strictly excluded.
 */
export function isHawkEyeEligibleCall(
  pointEvent: PointEligibilityEvent | null | undefined,
): boolean {
  if (!pointEvent) {
    return false;
  }
  if (pointEvent.reason !== 'LINE_IN' && pointEvent.reason !== 'LINE_OUT') {
    return false;
  }
  if (pointEvent.isGroundLineCall === false) {
    return false;
  }
  if (
    typeof pointEvent.absDistanceToLineMm === 'number' &&
    Number.isFinite(pointEvent.absDistanceToLineMm) &&
    pointEvent.absDistanceToLineMm > HAWKEYE_MAX_LINE_DISTANCE_MM
  ) {
    return false;
  }
  return true;
}

/**
 * BWF Hawk-Eye Challenge Eligibility Gate (Fix 5):
 * Challenge UI & requests are strictly restricted to:
 *  1. Eligible LINE_IN / LINE_OUT call
 *  2. Losing side only (winnerSide !== localSide)
 *  3. Remaining challenges >= 1
 *  4. Active CHALLENGE_WINDOW / HAWKEYE_WINDOW phase
 */
export function canLocalPlayerChallenge(
  state: LocalChallengeStateInput,
  localSide: 'playerA' | 'playerB',
): boolean {
  if (state.phase !== 'CHALLENGE_WINDOW' && state.phase !== 'HAWKEYE_WINDOW') {
    return false;
  }
  if (state.alreadyChallengedThisPoint) {
    return false;
  }
  if (!isHawkEyeEligibleCall(state.lastPoint)) {
    return false;
  }
  if (state.lastPoint!.winnerSide === localSide) {
    return false;
  }
  return (state.challengesRemaining[localSide] ?? 0) > 0;
}

export interface LineJudgeCallResult extends TrueGroundCall {
  calledInBounds: boolean;
  wasLineJudgeError: boolean;
  callType: LineJudgeCallType;
  isChallengeable: boolean;
  impactPosition: Vec3;
  corkRadiusMeters: number;
}

/**
 * Deterministic Mulberry32 PRNG factory for reproducible statistical testing and
 * single-source server line-judge evaluation.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface HawkEyeChallengeOutcome {
  challenger: 'playerA' | 'playerB';
  calledInBounds: boolean;
  trueInBounds: boolean;
  overturned: boolean;
  challengesRemainingAfter: number;
  marginMm: number;
  absDistanceToLineMm: number;
  impactPosition: Vec3;
  corkRadiusMeters: number;
  closestLineAxis: 'x' | 'z';
  closestLineCoord: number;
  replayFrames: TrajectoryFrame[];
}

/**
 * Pure deterministic conversion from noseAxis (+Z forward) + axial spin angle
 * into a unit quaternion (no Three.js dependency so /shared stays runtime-agnostic).
 */
export function noseAxisAndSpinToQuat(noseAxis: Vec3, axialSpinAngle: number): QuatDTO {
  const len = Math.hypot(noseAxis.x, noseAxis.y, noseAxis.z);
  const nx = len > 1e-9 ? noseAxis.x / len : 0;
  const ny = len > 1e-9 ? noseAxis.y / len : 0;
  const nz = len > 1e-9 ? noseAxis.z / len : 1;

  // Align local (0, 0, 1) -> (nx, ny, nz)
  let qx = 0;
  let qy = 0;
  let qz = 0;
  let qw = 1;

  if (nz < -0.999999) {
    // 180 deg rotation about X axis
    qx = 1;
    qy = 0;
    qz = 0;
    qw = 0;
  } else {
    // cross((0,0,1), n) = (-ny, nx, 0); w = 1 + dot = 1 + nz
    qx = -ny;
    qy = nx;
    qz = 0;
    qw = 1 + nz;
    const qLen = Math.hypot(qx, qy, qz, qw);
    qx /= qLen;
    qy /= qLen;
    qz /= qLen;
    qw /= qLen;
  }

  // Multiply by local Z axial spin: q_spin = (0, 0, sin(a/2), cos(a/2))
  const half = axialSpinAngle * 0.5;
  const sz = Math.sin(half);
  const cw = Math.cos(half);

  return {
    x: qx * cw + qy * sz,
    y: qy * cw - qx * sz,
    z: qw * sz + qz * cw,
    w: qw * cw - qz * sz,
  };
}

const FRAME_STRIDE = 14;

/**
 * Fixed-capacity Float32Array ring-buffer recorder of 240 Hz shuttle frames per rally.
 * Zero per-tick heap allocations; clear() resets indices without resizing typed memory.
 */
export class RallyTrajectoryRecorder {
  private readonly capacity: number;
  private readonly data: Float32Array;
  private head = 0;
  private count = 0;

  constructor(maxFrames = 4800) {
    this.capacity = Math.max(1, maxFrames);
    this.data = new Float32Array(this.capacity * FRAME_STRIDE);
  }

  public clear(): void {
    this.head = 0;
    this.count = 0;
  }

  public getCapacity(): number {
    return this.capacity;
  }

  public getLength(): number {
    return this.count;
  }

  public getByteLength(): number {
    return this.data.byteLength;
  }

  public record(
    time: number,
    position: Vec3,
    velocity: Vec3,
    noseAxis: Vec3,
    axialSpinAngle: number,
  ): void {
    const idx = ((this.head + this.count) % this.capacity) * FRAME_STRIDE;
    if (this.count < this.capacity) {
      this.count += 1;
    } else {
      this.head = (this.head + 1) % this.capacity;
    }

    // Inline quaternion conversion directly into pre-allocated Float32Array slot
    const len = Math.hypot(noseAxis.x, noseAxis.y, noseAxis.z);
    const nx = len > 1e-9 ? noseAxis.x / len : 0;
    const ny = len > 1e-9 ? noseAxis.y / len : 0;
    const nz = len > 1e-9 ? noseAxis.z / len : 1;

    let qx = 0;
    let qy = 0;
    let qz = 0;
    let qw = 1;
    if (nz < -0.999999) {
      qx = 1;
      qw = 0;
    } else {
      qx = -ny;
      qy = nx;
      qz = 0;
      qw = 1 + nz;
      const qLen = Math.hypot(qx, qy, qz, qw);
      qx /= qLen;
      qy /= qLen;
      qz /= qLen;
      qw /= qLen;
    }
    const half = axialSpinAngle * 0.5;
    const sz = Math.sin(half);
    const cw = Math.cos(half);

    this.data[idx] = time;
    this.data[idx + 1] = position.x;
    this.data[idx + 2] = position.y;
    this.data[idx + 3] = position.z;
    this.data[idx + 4] = velocity.x;
    this.data[idx + 5] = velocity.y;
    this.data[idx + 6] = velocity.z;
    this.data[idx + 7] = nx;
    this.data[idx + 8] = ny;
    this.data[idx + 9] = nz;
    this.data[idx + 10] = qx * cw + qy * sz;
    this.data[idx + 11] = qy * cw - qx * sz;
    this.data[idx + 12] = qw * sz + qz * cw;
    this.data[idx + 13] = qw * cw - qz * sz;
  }

  private readFrameAt(logicalIdx: number): TrajectoryFrame {
    const base = ((this.head + logicalIdx) % this.capacity) * FRAME_STRIDE;
    return {
      time: this.data[base],
      position: { x: this.data[base + 1], y: this.data[base + 2], z: this.data[base + 3] },
      velocity: { x: this.data[base + 4], y: this.data[base + 5], z: this.data[base + 6] },
      noseAxis: { x: this.data[base + 7], y: this.data[base + 8], z: this.data[base + 9] },
      orientation: {
        x: this.data[base + 10],
        y: this.data[base + 11],
        z: this.data[base + 12],
        w: this.data[base + 13],
      },
    };
  }

  public getFrames(): readonly TrajectoryFrame[] {
    const out: TrajectoryFrame[] = new Array(this.count);
    for (let i = 0; i < this.count; i++) {
      out[i] = this.readFrameAt(i);
    }
    return out;
  }

  /**
   * Extract the final windowSec (default 0.4 s) of 240 Hz frames leading up to landing.
   */
  public getFinalFlightFrames(windowSec = 0.4): TrajectoryFrame[] {
    if (this.count === 0) {
      return [];
    }
    const lastIdx = ((this.head + this.count - 1) % this.capacity) * FRAME_STRIDE;
    const endTime = this.data[lastIdx];
    const startTime = endTime - windowSec - 1e-6;
    let firstMatch = this.count - 1;
    for (let i = this.count - 1; i >= 0; i--) {
      const base = ((this.head + i) % this.capacity) * FRAME_STRIDE;
      if (this.data[base] >= startTime) {
        firstMatch = i;
      } else {
        break;
      }
    }
    const len = this.count - firstMatch;
    const out: TrajectoryFrame[] = new Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.readFrameAt(firstMatch + i);
    }
    return out;
  }
}

/**
 * M7.8 P0-3: Active outer boundary distance for Hawk-Eye eligibility (mm).
 * Strictly measures distance ONLY to active outer lines:
 * - Rally (non-serve): outer sidelines (|X| = halfW) and baselines (|Z| = 6.70 m).
 *   Excludes interior center line (X = 0), short service line (1.98 m), and doubles back service line (5.94 m).
 * - Serve: outer sidelines (|X| = halfW), active back service line (6.70 m singles / 5.94 m doubles),
 *   and front short service line (1.98 m when on target half). Strictly excludes interior center line (X = 0).
 */
export function computeDistanceToActiveOuterLineMm(
  impactPos: Vec3,
  mode: MatchMode,
  isServeShot: boolean,
  corkRadius: number = BWF_SHUTTLE.CORK_RADIUS,
  serviceContext?: { targetSide: CourtSide; serviceCourt: ServiceCourt },
): number {
  const halfW = mode === 'singles' ? BWF_COURT.SINGLES_HALF_WIDTH : BWF_COURT.DOUBLES_HALF_WIDTH;
  const distOuterX = Math.abs(halfW + corkRadius - Math.abs(impactPos.x));

  if (!isServeShot) {
    const distOuterZ = Math.abs(BWF_COURT.HALF_COURT_LENGTH + corkRadius - Math.abs(impactPos.z));
    return Math.min(distOuterX, distOuterZ) * 1000;
  }

  const ts = serviceContext?.targetSide ?? (impactPos.z >= 0 ? 1 : -1);
  const zLocal = impactPos.z * ts;
  const backZ = mode === 'singles' ? BWF_COURT.HALF_COURT_LENGTH : BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z;
  const distBackZ = Math.abs(backZ + corkRadius - zLocal);
  const distShortZ = Math.abs(zLocal - (BWF_COURT.SHORT_SERVICE_LINE_Z - corkRadius));
  return Math.min(distOuterX, distBackZ, distShortZ) * 1000;
}

/**
 * Evaluate exact BWF ground landing call using the cork footprint projection radius (13.5 mm).
 * Under BWF Law 1.3, 40 mm white lines belong to the IN court area: even 0.1 mm overlap is IN.
 */
export function evaluateTrueGroundCall(
  impactPos: Vec3,
  mode: MatchMode,
  corkRadius: number = BWF_SHUTTLE.CORK_RADIUS,
  serviceContext?: { targetSide: CourtSide; serviceCourt: ServiceCourt },
): TrueGroundCall {
  const halfW = mode === 'singles' ? BWF_COURT.SINGLES_HALF_WIDTH : BWF_COURT.DOUBLES_HALF_WIDTH;
  const landingSide: CourtSide = impactPos.z >= 0 ? 1 : -1;

  if (serviceContext) {
    const res = isPointInServiceBox(
      impactPos.x,
      impactPos.z,
      mode,
      serviceContext.targetSide,
      serviceContext.serviceCourt,
      corkRadius,
    );

    const ts = serviceContext.targetSide;
    const zLocal = impactPos.z * ts;
    const xLocal = impactPos.x * ts;
    const minZ = BWF_COURT.SHORT_SERVICE_LINE_Z;
    const maxZ = mode === 'singles' ? BWF_COURT.HALF_COURT_LENGTH : BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z;
    const minXLocal = serviceContext.serviceCourt === 'right' ? -BWF_COURT.HALF_LINE_WIDTH : -halfW;
    const maxXLocal = serviceContext.serviceCourt === 'right' ? halfW : BWF_COURT.HALF_LINE_WIDTH;

    const candidates: Array<{ axis: 'x' | 'z'; margin: number; coord: number }> = [
      { axis: 'z', margin: zLocal - (minZ - corkRadius), coord: minZ * ts },
      { axis: 'z', margin: maxZ + corkRadius - zLocal, coord: maxZ * ts },
      { axis: 'x', margin: xLocal - (minXLocal - corkRadius), coord: minXLocal * ts },
      { axis: 'x', margin: maxXLocal + corkRadius - xLocal, coord: maxXLocal * ts },
    ];
    candidates.sort((a, b) => a.margin - b.margin);
    const closest = candidates[0];
    const marginMm = res.marginMeters * 1000;

    return {
      trueInBounds: res.inBounds,
      onLine: res.onLine,
      marginMeters: res.marginMeters,
      marginMm,
      absDistanceToLineMm: Math.abs(marginMm),
      closestLineAxis: closest.axis,
      closestLineCoord: closest.coord,
      landingSide: serviceContext.targetSide,
      isServiceCheck: true,
    };
  }

  const res = isPointInCourt(impactPos.x, impactPos.z, mode, corkRadius);
  const halfL = BWF_COURT.HALF_COURT_LENGTH;
  const marginX = halfW + corkRadius - Math.abs(impactPos.x);
  const marginZ = halfL + corkRadius - Math.abs(impactPos.z);

  const closestLineAxis: 'x' | 'z' = marginX <= marginZ ? 'x' : 'z';
  const closestLineCoord =
    closestLineAxis === 'x'
      ? (impactPos.x >= 0 ? 1 : -1) * halfW
      : (impactPos.z >= 0 ? 1 : -1) * halfL;
  const marginMm = res.marginMeters * 1000;

  return {
    trueInBounds: res.inBounds,
    onLine: res.onLine,
    marginMeters: res.marginMeters,
    marginMm,
    absDistanceToLineMm: Math.abs(marginMm),
    closestLineAxis,
    closestLineCoord,
    landingSide,
    isServiceCheck: false,
  };
}

/**
 * Two-Layer Line Judge Initial Call System:
 *  - 'exact' mode: 100% accurate ('ACCURATE').
 *  - 'realistic' mode:
 *      1. If edgeDistanceMm > egregiousMaxDistanceMm (default 100 mm): 100% accurate.
 *      2. If edgeDistanceMm <= egregiousMaxDistanceMm: independent rare roll against
 *         egregiousErrorRate (0.01%..0.1%, default 0.05%) may trigger 'EGREGIOUS_BLUNDER'.
 *      3. Otherwise inside <= 35 mm edge zone: existing dispute error curve -> 'EDGE_ERROR'.
 */
export function evaluateLineJudgeCall(
  trueCall: TrueGroundCall,
  impactPos: Vec3,
  config: MatchRuleConfig,
  rng: () => number = Math.random,
  forceError = false,
  forceBlunder = false,
): LineJudgeCallResult {
  const disputeLimitMm = config.lineJudgeDisputeZoneMeters * 1000;
  const maxBlunderDistMm = config.lineJudge?.egregiousMaxDistanceMm ?? 100;
  const blunderRate = clampEgregiousErrorRate(config.lineJudge?.egregiousErrorRate ?? 0.0005);

  let calledInBounds = trueCall.trueInBounds;
  let callType: LineJudgeCallType = 'ACCURATE';

  if (forceBlunder) {
    calledInBounds = !trueCall.trueInBounds;
    callType = 'EGREGIOUS_BLUNDER';
  } else if (forceError) {
    calledInBounds = !trueCall.trueInBounds;
    callType = trueCall.absDistanceToLineMm > disputeLimitMm ? 'EGREGIOUS_BLUNDER' : 'EDGE_ERROR';
  } else if (
    config.lineJudgeMode === 'realistic' &&
    trueCall.absDistanceToLineMm <= maxBlunderDistMm
  ) {
    // Independent rare blunder roll within <= 100 mm
    if (rng() < blunderRate) {
      calledInBounds = !trueCall.trueInBounds;
      callType = 'EGREGIOUS_BLUNDER';
    } else if (trueCall.absDistanceToLineMm <= disputeLimitMm) {
      const closeness = Math.max(0, 1 - trueCall.absDistanceToLineMm / disputeLimitMm);
      const errorProb = 0.55 * Math.pow(closeness, 1.35);
      if (rng() < errorProb) {
        calledInBounds = !trueCall.trueInBounds;
        callType = 'EDGE_ERROR';
      }
    }
  }

  return {
    ...trueCall,
    calledInBounds,
    wasLineJudgeError: calledInBounds !== trueCall.trueInBounds,
    callType,
    isChallengeable: true,
    impactPosition: { ...impactPos },
    corkRadiusMeters: config.corkProjectionRadiusMeters,
  };
}

/**
 * Determine whether AI proactively triggers a Hawk-Eye challenge on an adverse call.
 * Immediately challenges any adverse EGREGIOUS_BLUNDER regardless of distance,
 * or close edge calls <= 32 mm.
 */
export function shouldAIChallenge(
  lineCall: LineJudgeCallResult | null,
  aiIsWinner: boolean,
  remainingChallenges: number,
  rng: () => number = Math.random,
): boolean {
  if (!lineCall || !lineCall.isChallengeable || aiIsWinner || remainingChallenges <= 0) {
    return false;
  }
  if (lineCall.callType === 'EGREGIOUS_BLUNDER') {
    return true;
  }
  if (lineCall.absDistanceToLineMm > 32) {
    return false;
  }
  const prob = lineCall.wasLineJudgeError
    ? 0.85
    : lineCall.absDistanceToLineMm <= 12
      ? 0.45
      : 0.14;
  return rng() < prob;
}
