import type { CourtSide, MatchMode } from '../rules/courtGeometry.js';
import { FIXED_DT } from './constants.js';
import { stepShuttle } from './shuttleEngine.js';
import type { ShuttleSimOptions, ShuttleState, Vec3 } from './types.js';
import { clone } from './vec3.js';

export interface LookaheadPrediction {
  /** Exact RK4 predicted ground landing coordinates */
  landingPos: Vec3;
  /** Time remaining from current shuttle state to ground impact (s) */
  flightTimeToLandSec: number;
  /** Predicted aerial contact coordinate inside target half-court */
  interceptPos: Vec3;
  /** Offset floor stand position placing the shuttle slightly in front-overhead leverage zone */
  optimalHitPos: Vec3;
  /** Time remaining until shuttle reaches interceptPos (s) */
  timeToInterceptSec: number;
  /** Peak shuttle Y height observed along the simulated trajectory (m) */
  peakHeight: number;
  /** Whether the shuttle lands on targetSide (z * targetSide > 0) */
  landsInMyHalf: boolean;
  /** Whether shuttle velocity or landing targets targetSide */
  isIncoming: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Forward-integrate the shuttle state using the authoritative 240 Hz RK4 integrator
 * to determine exact landing position, peak altitude, and ideal overhead contact stance.
 */
export function predictShuttleLookahead(
  shuttle: ShuttleState,
  targetSide: CourtSide,
  simOptions?: ShuttleSimOptions,
): LookaheadPrediction {
  const headingToMe = shuttle.velocity.z * targetSide > 0.25;
  const alreadyOnMySide = shuttle.position.z * targetSide > 0.05 && !shuttle.isGrounded;

  if (shuttle.isGrounded || (!headingToMe && !alreadyOnMySide)) {
    const pos = clone(shuttle.position);
    return {
      landingPos: { x: pos.x, y: 0, z: pos.z },
      flightTimeToLandSec: 0,
      interceptPos: pos,
      optimalHitPos: {
        x: clamp(pos.x, -3.55, 3.55),
        y: 0,
        z: targetSide * clamp(Math.abs(pos.z), 0.45, 6.85),
      },
      timeToInterceptSec: 0,
      peakHeight: pos.y,
      landsInMyHalf: pos.z * targetSide > 0,
      isIncoming: false,
    };
  }

  let cur: ShuttleState = {
    ...shuttle,
    position: clone(shuttle.position),
    velocity: clone(shuttle.velocity),
    noseAxis: clone(shuttle.noseAxis),
    angularVelocity: clone(shuttle.angularVelocity),
  };

  let elapsed = 0;
  let peakHeight = cur.position.y;
  let landingPos: Vec3 = { x: cur.position.x, y: 0, z: cur.position.z };
  let interceptPos: Vec3 | null = null;
  let timeToInterceptSec = 0;
  let bestPeakOnSide: Vec3 | null = null;
  let bestPeakOnSideTime = 0;

  const MAX_STEPS = 720; // 3.0 s at 240 Hz
  for (let i = 0; i < MAX_STEPS; i++) {
    const res = stepShuttle(cur, simOptions, FIXED_DT);
    cur = res.state;
    elapsed += FIXED_DT;

    if (cur.position.y > peakHeight) {
      peakHeight = cur.position.y;
    }

    const inMyHalf = cur.position.z * targetSide > 0.25;
    if (inMyHalf) {
      if (!bestPeakOnSide || cur.position.y > bestPeakOnSide.y) {
        bestPeakOnSide = clone(cur.position);
        bestPeakOnSideTime = elapsed;
      }
      if (!interceptPos && cur.velocity.y <= 0.4 && cur.position.y <= 2.25 && cur.position.y >= 1.45) {
        interceptPos = clone(cur.position);
        timeToInterceptSec = elapsed;
      } else if (!interceptPos && cur.velocity.y <= 0.4 && cur.position.y < 1.45 && cur.position.y >= 0.6) {
        interceptPos = clone(cur.position);
        timeToInterceptSec = elapsed;
      }
    }

    if (res.groundImpact) {
      landingPos = clone(res.groundImpact.position);
      break;
    }
    if (res.netCollision && !res.netCollision.crossedOver && res.netCollision.kind === 'mesh') {
      landingPos = { x: cur.position.x, y: 0, z: cur.position.z };
      break;
    }
  }

  if (!resOrGroundedFallback(cur)) {
    landingPos = { x: cur.position.x, y: 0, z: cur.position.z };
  }

  if (!interceptPos) {
    if (bestPeakOnSide && bestPeakOnSide.y <= 2.35) {
      interceptPos = bestPeakOnSide;
      timeToInterceptSec = bestPeakOnSideTime;
    } else {
      interceptPos = { x: landingPos.x, y: 0.75, z: landingPos.z };
      timeToInterceptSec = elapsed;
    }
  }

  const landsInMyHalf = landingPos.z * targetSide > 0;
  // Stand slightly behind & racket-side offset so full-auto positioning sets up a clean overhead pocket
  const racketSideOffsetX = -0.14 * targetSide;
  const standZRaw = interceptPos.z + targetSide * 0.34;
  const clampedAbsZ = clamp(Math.abs(standZRaw), 0.45, 6.85);
  const optimalHitPos: Vec3 = {
    x: clamp(interceptPos.x + racketSideOffsetX, -3.55, 3.55),
    y: 0,
    z: targetSide * clampedAbsZ,
  };

  return {
    landingPos,
    flightTimeToLandSec: elapsed,
    interceptPos,
    optimalHitPos,
    timeToInterceptSec,
    peakHeight,
    landsInMyHalf,
    isIncoming: headingToMe || alreadyOnMySide,
  };
}

function resOrGroundedFallback(cur: ShuttleState): boolean {
  return cur.isGrounded;
}

/**
 * Compute dynamic tactical recovery base position on mySide after hitting toward lastShotTarget:
 * shifts slightly laterally toward straight-return coverage and adjusts depth by shot length.
 */
export function computeDynamicBasePosition(
  lastOurShotTarget: Vec3 | null,
  mySide: CourtSide,
  matchMode: MatchMode = 'singles',
  partnerPos?: Vec3,
): Vec3 {
  let targetX = 0;
  let targetDepth = 3.75;

  if (lastOurShotTarget) {
    targetX = clamp(lastOurShotTarget.x * 0.28, -0.75, 0.75);
    const absZ = clamp(Math.abs(lastOurShotTarget.z), 1.5, 6.7);
    const depthRatio = clamp((absZ - 2.4) / (5.6 - 2.4), 0, 1);
    targetDepth = 3.15 + depthRatio * (3.95 - 3.15);
  }

  if (matchMode === 'doubles' && partnerPos) {
    const partnerIsFront = Math.abs(partnerPos.z) < 3.4;
    if (partnerIsFront) {
      targetDepth = Math.max(targetDepth, 4.35);
    } else {
      targetDepth = Math.min(targetDepth, 2.25);
    }
    const dx = targetX - partnerPos.x;
    const dz = mySide * targetDepth - partnerPos.z;
    if (Math.hypot(dx, dz) < 1.1) {
      const pushDir = Math.abs(dx) > 0.05 ? Math.sign(dx) : partnerPos.x >= 0 ? -1 : 1;
      targetX = clamp(partnerPos.x + pushDir * 1.25, -2.55, 2.55);
    }
  }

  return {
    x: targetX,
    y: 0,
    z: mySide * targetDepth,
  };
}
