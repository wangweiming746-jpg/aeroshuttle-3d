import { computeStringTensionModifiers, getActiveBalanceConfig } from '../config/gameBalanceConfig.js';
import type { RacketPhysicsModifiers } from '../config/racketCatalog.js';
import { BWF_COURT } from '../rules/bwfConstants.js';
import { getNetTopHeight, type MatchMode } from '../rules/courtGeometry.js';
import {
  type BallisticSimResult,
  enforceHardLandingCaps,
  simulateBallistic3D,
  solveAttackingClearBallistic,
  solveControlledBallistic,
  solveJumpDropBallistic,
  solveLobBallistic,
  solveNetShotBallistic,
  solveSmashBallistic,
} from './ballisticSolver.js';
import { CHARACTERISTIC_DRAG_LENGTH, FIXED_DT } from './constants.js';
import {
  type ChargeZone,
  type ContextualShotType,
  type ServeStyle,
  type TacticalShotCategory,
  intentToTacticalCategory,
  isPlayerJumpAirborne,
  normalizeChargeFromHold,
  resolveContextualShot,
  sampleTouchRandomSmashTarget,
} from './contextualShot.js';
import type { PlayerState } from './playerFootwork.js';
import { createShuttleState, stepShuttle } from './shuttleEngine.js';
import type { ShuttleState, Vec3 } from './types.js';
import { add, addScaled, dot, lerp, normalize, scale, sub } from './vec3.js';

/** M8.1: Hard baseline lock for CLEAR & ATTACKING_CLEAR (10 mm inside 6.700 m BWF baseline). */
export const CLEAR_MAX_LANDING_ABS_Z = BWF_COURT.HALF_COURT_LENGTH - 0.01; // 6.690 m

export type ShotIntent = 'attack' | 'control' | 'defense' | 'serve' | 'net_shot';

export type HitQuality = 'sweet_spot' | 'off_center' | 'frame_hit';

export type ShotCategory =
  | 'jump_smash'
  | 'jump_drop'
  | 'attacking_clear'
  | 'smash'
  | 'drive'
  | 'net_kill'
  | 'slice_drop'
  | 'soft_transition'
  | 'net_drop'
  | 'net_tumble'
  | 'cross_net'
  | 'net_push'
  | 'clear'
  | 'lift'
  | 'short_serve'
  | 'high_serve'
  | 'flick_serve'
  | 'frame_mishit';

export interface RacketSweepPose {
  center: Vec3;
  normal: Vec3;
  rightAxis: Vec3;
  upAxis: Vec3;
  velocity: Vec3;
  sliceTangentialSpeed: number;
}

export interface RacketCCDResult {
  hit: boolean;
  toi: number;
  contactPoint: Vec3;
  sweetSpotOffset: number;
  localOffsetX: number;
  localOffsetY: number;
  quality: HitQuality;
}

export interface HitParameters {
  player: PlayerState;
  shuttle: ShuttleState;
  intent: ShotIntent;
  /** Optional explicit tactical button category (ATTACK / CLEAR_LIFT / TRANSITION_NET) */
  shotCategory?: TacticalShotCategory;
  /** Optional explicit serve style (flick_serve / high_serve / short_serve) */
  serveStyle?: ServeStyle;
  /** True when shot is released after holding or feint-switching channels */
  isHoldRelease?: boolean;
  aimTarget: Vec3;
  sliceVelocity: Vec3;
  holdDurationSec: number;
  /** Optional explicit normalized hold charge [0..1]; overrides holdDurationSec/0.65 when set */
  charge?: number;
  sweetSpotOffset: number;
  localOffsetX?: number;
  localOffsetY?: number;
  reachUsed?: 'normal' | 'lunge' | 'dive';
  matchMode?: MatchMode;
  wind?: Vec3;
  /** Desktop vs Touch input mode; Touch smashes randomize target in mid/backcourt */
  inputMode?: 'DESKTOP' | 'TOUCH';
  /** Flag enabling mid/backcourt random smash target (also used for online client/server sync) */
  autoRandomSmashTarget?: boolean;
  /** True when aimTarget already contains the pre-sampled random smash coordinates */
  preSampledRandomTarget?: boolean;
  /** Optional minimum net clearance override enforced by AI difficulty tier (m) */
  minNetClearanceOverride?: number;
  /** Optional override (used by AI below 1.75 m) to forbid overhead smash and stay Drive */
  disableOverheadSmash?: boolean;
  /** Optional racket equipment physics modifiers (defaults to neutral 1.0 when omitted) */
  racketModifiers?: RacketPhysicsModifiers;
  /** Optional RNG for realistic execution dispersion & net-tape risk sampling */
  rng?: () => number;
}

export interface HitResolutionResult {
  shuttle: ShuttleState;
  quality: HitQuality;
  shotCategory: ShotCategory;
  contextualShotType?: ContextualShotType;
  launchSpeedMs: number;
  launchSpeedKmh: number;
  spinRadPerSec: number;
  sweetSpotOffset: number;
  deceptionFactor: number;
  bodyMomentumBonus: number;
  extraRecoverySec: number;
  chargeRatio?: number;
  chargeZone?: ChargeZone;
  aimTarget?: Vec3;
}

const RACKET_HEAD_RX = 0.11; // 22 cm width
const RACKET_HEAD_RY = 0.135; // 27 cm length
const RACKET_THICKNESS_TOLERANCE = 0.065;

export function classifyHitQuality(
  sweetSpotOffset: number,
  sweetSpotToleranceScale = 1,
): HitQuality {
  if (sweetSpotOffset <= 0.62 * sweetSpotToleranceScale) {
    return 'sweet_spot';
  }
  if (sweetSpotOffset <= 1.02 * sweetSpotToleranceScale) {
    return 'off_center';
  }
  return 'frame_hit';
}

/**
 * Continuous Swept-Volume Collision Detection (CCD) between moving shuttlecock [prev -> next]
 * and moving elliptical racket face [racketPrev -> racketNext] over one 240 Hz step.
 */
export function detectRacketShuttleCCD(
  shuttlePrev: Vec3,
  shuttleNext: Vec3,
  racketPrev: RacketSweepPose,
  racketNext: RacketSweepPose,
): RacketCCDResult {
  const sampleCount = 16;
  let bestHit = false;
  let bestToi = 1;
  let bestContact = shuttlePrev;
  let bestOffset = Number.POSITIVE_INFINITY;
  let bestLocalX = 0;
  let bestLocalY = 0;

  let prevSignedDist = dot(sub(shuttlePrev, racketPrev.center), normalize(racketPrev.normal));

  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const sPos = lerp(shuttlePrev, shuttleNext, t);
    const rCenter = lerp(racketPrev.center, racketNext.center, t);
    const rNormal = normalize(lerp(racketPrev.normal, racketNext.normal, t));
    const rRight = normalize(lerp(racketPrev.rightAxis, racketNext.rightAxis, t));
    const rUp = normalize(lerp(racketPrev.upAxis, racketNext.upAxis, t));

    const rel = sub(sPos, rCenter);
    const signedDist = dot(rel, rNormal);
    const crossedPlane = i > 0 && prevSignedDist * signedDist <= 0;

    if (Math.abs(signedDist) <= RACKET_THICKNESS_TOLERANCE || crossedPlane) {
      const localX = dot(rel, rRight);
      const localY = dot(rel, rUp);
      const normOffset = Math.hypot(localX / RACKET_HEAD_RX, localY / RACKET_HEAD_RY);

      if (normOffset <= 1.22 && normOffset < bestOffset) {
        bestHit = true;
        bestToi = t;
        bestContact = sPos;
        bestOffset = normOffset;
        bestLocalX = localX;
        bestLocalY = localY;
      }
    }

    prevSignedDist = signedDist;
  }

  if (!bestHit) {
    return {
      hit: false,
      toi: 1,
      contactPoint: shuttleNext,
      sweetSpotOffset: bestOffset,
      localOffsetX: 0,
      localOffsetY: 0,
      quality: 'frame_hit',
    };
  }

  return {
    hit: true,
    toi: bestToi,
    contactPoint: bestContact,
    sweetSpotOffset: bestOffset,
    localOffsetX: bestLocalX,
    localOffsetY: bestLocalY,
    quality: classifyHitQuality(bestOffset),
  };
}

/**
 * Evaluate player reachability & sweet-spot alignment from biomechanical posture and swing timing.
 */
export function computeContactSweetSpotOffset(
  player: PlayerState,
  shuttlePos: Vec3,
  timingErrorSec = 0,
): {
  offset: number;
  localX: number;
  localY: number;
  reachUsed: 'normal' | 'lunge' | 'dive';
  reachable: boolean;
} {
  const cfg = getActiveBalanceConfig();
  const reachScale = cfg.shotBalance.hitReachHorizontalScale;
  const forwardZ = -player.side;
  // Optimal hitting pocket: ~0.35 m toward net, y around 1.65 m + jump elevation
  const idealX = player.position.x + 0.18 * -player.side;
  const idealY = Math.max(0.85, Math.min(2.65, shuttlePos.y * 0.65 + (1.45 + player.position.y) * 0.35));
  const idealZ = player.position.z + forwardZ * 0.35;

  const dx = shuttlePos.x - idealX;
  const dy = shuttlePos.y - (player.position.y + 1.68);
  const dz = shuttlePos.z - idealZ;
  const horizontalDist = Math.hypot(shuttlePos.x - player.position.x, shuttlePos.z - player.position.z);
  const fullDist = Math.hypot(dx, Math.max(0, Math.abs(dy) - 0.92), dz);

  let reachUsed: 'normal' | 'lunge' | 'dive' = 'normal';
  if (horizontalDist > 1.95 * reachScale) {
    reachUsed = 'dive';
  } else if (horizontalDist > 1.2 * reachScale) {
    reachUsed = 'lunge';
  }

  const maxReach = 2.7 * reachScale;
  const minY = Math.min(0.08, cfg.shotBalance.hitReachMinYM);
  const maxY = cfg.shotBalance.hitReachMaxYM + player.position.y;
  const reachable = horizontalDist <= maxReach && shuttlePos.y >= minY && shuttlePos.y <= maxY;

  // Map expanded reach & timing mismatch so 95% of reachable balls avoid frame mishits
  const stretchRatio = Math.max(0, (fullDist - 0.6 * reachScale) / (1.85 * reachScale));
  const timingRatio = Math.abs(timingErrorSec) / 0.16;
  const recoveryPenalty = player.recoveryRemaining > 0 ? 0.16 : 0;

  const offset = Math.min(1.14, 0.1 + stretchRatio * 0.58 + timingRatio * 0.28 + recoveryPenalty);
  const localX = Math.max(-RACKET_HEAD_RX * 1.1, Math.min(RACKET_HEAD_RX * 1.1, dx * 0.08));
  const localY = Math.max(-RACKET_HEAD_RY * 1.1, Math.min(RACKET_HEAD_RY * 1.1, (shuttlePos.y - idealY) * 0.08));

  return {
    offset,
    localX,
    localY,
    reachUsed,
    reachable,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Compute authoritative 3D shuttle state after a racket strike using the 240 Hz RK4
 * aerodynamic ballistic solver, 3-zone charge calibration, and 5 physical contact factors.
 */
export function resolveRacketHit(params: HitParameters): HitResolutionResult {
  const {
    player,
    shuttle,
    intent,
    shotCategory: explicitTacticalCat,
    serveStyle: explicitServeStyle,
    isHoldRelease = false,
    aimTarget,
    sliceVelocity,
    holdDurationSec,
    charge: explicitCharge,
    sweetSpotOffset,
    localOffsetX = 0,
    reachUsed = 'normal',
    matchMode = 'singles',
    wind,
    inputMode = 'DESKTOP',
    autoRandomSmashTarget = false,
    preSampledRandomTarget = false,
    minNetClearanceOverride,
    rng,
  } = params;

  const cfg = getActiveBalanceConfig();
  const tensionMod = computeStringTensionModifiers(cfg.shotBalance.stringTensionLbs);
  const racketMod = params.racketModifiers;
  const effectiveSweetScale =
    tensionMod.sweetSpotToleranceScale * (racketMod ? clamp(racketMod.sweetSpotScale, 0.75, 1.25) : 1.0);
  const baseQuality = classifyHitQuality(sweetSpotOffset, effectiveSweetScale);
  const rawContactPos = shuttle.position;
  const forwardZ: 1 | -1 = player.side === 1 ? -1 : 1;
  const netTopHere = getNetTopHeight(rawContactPos.x);
  const foreAft = (rawContactPos.z - player.position.z) * forwardZ; // >0 in front of body
  const jumpAirborne = isPlayerJumpAirborne(player);

  // 1. Contact-point geometry classification & shared contextual decision
  const chargeRatio = normalizeChargeFromHold(holdDurationSec, explicitCharge);
  const tacticalCategory: TacticalShotCategory =
    explicitTacticalCat ?? intentToTacticalCategory(intent);
  const ctxDecision = resolveContextualShot(
    tacticalCategory,
    player.position,
    rawContactPos,
    aimTarget,
    chargeRatio,
    sliceVelocity,
    jumpAirborne,
  );
  // Explicit X / side-button backup ('net_shot') guarantees frontcourt net shot feel even slightly behind 2.40 m
  const effectiveCtxType: ContextualShotType | undefined =
    intent === 'serve'
      ? undefined
      : intent === 'net_shot' && !explicitTacticalCat && !jumpAirborne
        ? 'NET_SHOT'
        : ctxDecision.shotType;

  const canOverheadSmash =
    !params.disableOverheadSmash &&
    rawContactPos.y >= cfg.shotBalance.smashMinContactHeightM &&
    foreAft >= -0.45;
  const canNetKill =
    effectiveCtxType === 'NET_KILL' &&
    rawContactPos.y >= netTopHere + 0.08 &&
    foreAft >= -0.2;

  const useTouchRandomSmash =
    intent !== 'serve' &&
    (inputMode === 'TOUCH' || autoRandomSmashTarget) &&
    effectiveCtxType === 'SMASH' &&
    canOverheadSmash;
  const effectiveAimTarget =
    useTouchRandomSmash && !preSampledRandomTarget
      ? sampleTouchRandomSmashTarget(forwardZ, matchMode, rng)
      : aimTarget;

  // Automatic small hop elevation boost for grounded smashes (0.25–0.45 m) creating crisp downward angles
  const autoHopBoostM =
    effectiveCtxType === 'SMASH' &&
    canOverheadSmash &&
    player.position.y <= 0.18 &&
    rawContactPos.y < 2.25
      ? clamp(
          cfg.shotBalance.smashAutoHopBoostMinM + (2.25 - rawContactPos.y) * 0.28,
          cfg.shotBalance.smashAutoHopBoostMinM,
          cfg.shotBalance.smashAutoHopBoostMaxM,
        )
      : 0;
  const contactPos: Vec3 =
    autoHopBoostM > 0
      ? { x: rawContactPos.x, y: rawContactPos.y + autoHopBoostM, z: rawContactPos.z }
      : rawContactPos;
  const heightAboveNet = contactPos.y - netTopHere;

  // 2. 50% Sweet Power Zone promotes non-frame contacts cleanly to sweet_spot & narrows off-center deviation
  const chargeZone: ChargeZone =
    intent === 'serve'
      ? chargeRatio >= (tacticalCategory === 'TRANSITION_NET' ? 0.9 : 0.95)
        ? 'overcharge'
        : chargeRatio >=
            (tacticalCategory === 'TRANSITION_NET'
              ? cfg.aeroAndCharge.netGoldenStart
              : cfg.aeroAndCharge.attackGoldenStart) &&
            chargeRatio <=
              (tacticalCategory === 'TRANSITION_NET'
                ? cfg.aeroAndCharge.netGoldenEnd
                : cfg.aeroAndCharge.attackGoldenEnd) +
                1e-6
          ? 'sweet_power'
          : 'controllable'
      : ctxDecision.chargeZone;

  const quality: HitQuality =
    chargeZone === 'sweet_power' && baseQuality !== 'frame_hit' ? 'sweet_spot' : baseQuality;

  let qualityPowerMult = 1.0;
  let deflectionRad = 0;
  if (quality === 'off_center') {
    const frac = clamp((sweetSpotOffset - 0.62) / 0.4, 0, 1);
    qualityPowerMult = 0.62 - 0.1 * frac;
    deflectionRad =
      (0.9 + 1.6 * frac) *
      (Math.PI / 180) *
      (Math.sign(localOffsetX) || 1) *
      tensionMod.aimDispersionScale;
  } else if (quality === 'frame_hit') {
    qualityPowerMult = 0.38;
    deflectionRad = 14 * (Math.PI / 180) * (Math.sign(localOffsetX) || 1);
  }

  // 3. Slice tangential friction & spin generation
  const sliceMag = Math.hypot(sliceVelocity.x, sliceVelocity.z);
  const sliceRatio = clamp(sliceMag / 3.5, 0, 1);
  const sliceSpeedFactor =
    tacticalCategory === 'TRANSITION_NET' ? 1 - 0.14 * sliceRatio : 1 - 0.18 * sliceRatio;

  // 4. Body momentum superposition (forward push & jump vs backward lean / lunge / dive)
  const forwardVel = player.velocity.z * forwardZ;
  let bodyMomentumBonus = clamp(forwardVel / 5.6, -0.14, 0.16);
  if (player.position.y > 0.18 && tacticalCategory === 'ATTACK' && canOverheadSmash) {
    bodyMomentumBonus += 0.1;
  }
  if (reachUsed === 'lunge') {
    bodyMomentumBonus -= 0.04;
  } else if (reachUsed === 'dive') {
    bodyMomentumBonus -= 0.1;
  }

  // 5. Universal Hold & 50% Sweet Power Curve (0.65 s full charge + strict <= 0.35 m overshoot)
  let deceptionFactor = clamp(holdDurationSec / 0.35, 0, 1);
  if (isHoldRelease && deceptionFactor < 0.35) {
    deceptionFactor = 0.45;
  }

  const isNetShotMode = effectiveCtxType === 'NET_SHOT';
  const isClearLikeShot =
    intent !== 'serve' &&
    (effectiveCtxType === 'CLEAR' || effectiveCtxType === 'ATTACKING_CLEAR');
  const isDropLikeShot =
    intent !== 'serve' &&
    (effectiveCtxType === 'DROP' || effectiveCtxType === 'JUMP_DROP');
  const gStart =
    intent === 'serve'
      ? tacticalCategory === 'TRANSITION_NET'
        ? cfg.aeroAndCharge.netGoldenStart
        : cfg.aeroAndCharge.attackGoldenStart
      : ctxDecision.goldenRange[0];
  const gEnd =
    intent === 'serve'
      ? tacticalCategory === 'TRANSITION_NET'
        ? cfg.aeroAndCharge.netGoldenEnd
        : cfg.aeroAndCharge.attackGoldenEnd
      : ctxDecision.goldenRange[1];

  let chargePowerMult = 0.84 + 0.12 * clamp(chargeRatio / Math.max(0.25, gStart || 0.45), 0, 1);
  let overchargePushM = 0;

  if (isClearLikeShot || isNetShotMode || isDropLikeShot) {
    // M8.1: Disable baseline overshoot for CLEAR/ATTACKING_CLEAR, NET_SHOT, DROP, JUMP_DROP.
    overchargePushM = 0;
    if (chargeZone === 'overcharge') {
      chargePowerMult = 1.06;
    } else if (chargeZone === 'sweet_power') {
      const gSpan = Math.max(0.1, gEnd - gStart);
      const gFrac = clamp((chargeRatio - gStart) / gSpan, 0, 1);
      chargePowerMult = 0.96 + 0.14 * gFrac;
    }
  } else if (chargeZone === 'overcharge') {
    chargePowerMult = 1.06;
    const overStart = 0.95;
    const overFrac = clamp((chargeRatio - overStart) / Math.max(0.05, 1 - overStart), 0, 1);
    overchargePushM = 0.12 + Math.max(0, cfg.aeroAndCharge.maxBaselineOvershootM - 0.21) * overFrac; // ~0.12..0.26 m (240 Hz landing <= 0.35 m)
  } else if (chargeZone === 'sweet_power') {
    const gSpan = Math.max(0.1, gEnd - gStart);
    const gFrac = clamp((chargeRatio - gStart) / gSpan, 0, 1);
    chargePowerMult = 0.96 + 0.14 * gFrac; // Smooth 0.96 -> 1.10 speed ramp across 50% Sweet Power Zone
    overchargePushM = 0;
  }

  // Court boundaries + strict hard overshoot caps (max +0.35 m beyond baseline, +0.35 m beyond sideline)
  const courtHalfW =
    matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
  const maxLegalDepth =
    matchMode === 'doubles' && intent === 'serve'
      ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z - 0.12
      : isClearLikeShot
        ? CLEAR_MAX_LANDING_ABS_Z - 0.004
        : BWF_COURT.HALF_COURT_LENGTH;

  const baseTargetX = clamp(effectiveAimTarget.x, -courtHalfW, courtHalfW);
  const isSoftTransitionMode = effectiveCtxType === 'SOFT_TRANSITION';

  const minLegalZ = forwardZ > 0 ? (isNetShotMode ? 0.35 : 0.65) : -maxLegalDepth;
  const maxLegalZ = forwardZ > 0 ? maxLegalDepth : isNetShotMode ? -0.35 : -0.65;
  const baseTargetZ = clamp(effectiveAimTarget.z, minLegalZ, maxLegalZ);

  // Horizontal unit aim ray from contactPos to baseTarget
  const rawDx = baseTargetX - contactPos.x;
  const rawDz = baseTargetZ - contactPos.z;
  const baseHorizR = Math.max(0.5, Math.hypot(rawDx, rawDz));
  const dirX = rawDx / baseHorizR;
  const dirZ = rawDz / baseHorizR;

  // Apply controlled overcharge push along shot direction, strictly bounded inside <= 0.35 m caps
  let effTargetX = baseTargetX + dirX * overchargePushM;
  let effTargetZ = baseTargetZ + dirZ * overchargePushM;
  if (!isClearLikeShot && !isNetShotMode && !isDropLikeShot && intent !== 'serve' && chargeZone === 'overcharge') {
    const minOverZ = BWF_COURT.HALF_COURT_LENGTH + 0.08;
    if (Math.abs(baseTargetZ) >= BWF_COURT.HALF_COURT_LENGTH - 0.4 && Math.abs(effTargetZ) < minOverZ) {
      effTargetZ = forwardZ * minOverZ;
    }
  }
  const hardMaxAbsZ =
    matchMode === 'doubles' && intent === 'serve'
      ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z + cfg.aeroAndCharge.maxBaselineOvershootM - 0.06
      : isClearLikeShot
        ? CLEAR_MAX_LANDING_ABS_Z - 0.004
        : BWF_COURT.HALF_COURT_LENGTH + cfg.aeroAndCharge.maxBaselineOvershootM - 0.06;
  const hardMaxAbsX = courtHalfW + cfg.aeroAndCharge.maxSidelineOvershootM - 0.05;
  effTargetX = clamp(effTargetX, -hardMaxAbsX, hardMaxAbsX);
  effTargetZ =
    forwardZ > 0
      ? clamp(effTargetZ, isNetShotMode ? 0.35 : 0.65, hardMaxAbsZ)
      : clamp(effTargetZ, -hardMaxAbsZ, isNetShotMode ? -0.35 : -0.65);

  const isSmashMode = effectiveCtxType === 'SMASH' && canOverheadSmash;
  const isBackcourtSmash = isSmashMode && Math.abs(contactPos.z) >= 3.5;
  if (isSmashMode && chargeRatio <= 0.95) {
    // High-in-bounds safe smash envelope: 0.55 m inside baseline (<= 6.15 m) & 0.35 m inside sideline
    const maxSafeSmashZ = BWF_COURT.HALF_COURT_LENGTH - cfg.shotBalance.backcourtSmashInsetM;
    const maxSafeSmashX = courtHalfW - cfg.shotBalance.smashSidelineInsetM;
    if (Math.abs(effTargetZ) > maxSafeSmashZ) {
      effTargetZ = forwardZ * maxSafeSmashZ;
    }
    if (Math.abs(effTargetX) > maxSafeSmashX) {
      effTargetX = Math.sign(effTargetX) * maxSafeSmashX;
    }
  }

  if (isNetShotMode) {
    // M8.1: Pure frontcourt net shot [0.35 m, 1.80 m], NO net-push or high-charge pop-up penalty
    const safeX = Math.max(0.5, courtHalfW - 0.25);
    effTargetX = clamp(effTargetX, -safeX, safeX);
    if (chargeRatio <= 0.5) {
      // 0–50%: tight net drop [0.35..1.25 m]
      effTargetZ = forwardZ * clamp(Math.abs(effTargetZ), 0.35, 1.25);
    } else {
      // 50–100%: steady cross-court or slightly deeper net shot [0.55..1.80 m]
      const depth = clamp(Math.max(0.55, Math.abs(effTargetZ)), 0.55, 1.8);
      effTargetZ = forwardZ * depth;
    }
  } else if (isSoftTransitionMode) {
    // Backcourt defensive block drops into opponent frontcourt 0.65–2.30 m
    const minDepth = 0.65;
    const maxDepth = chargeRatio >= 0.95 ? 2.85 : chargeRatio < 0.45 ? 1.85 : 2.3;
    const depth = clamp(Math.abs(effTargetZ), minDepth, maxDepth);
    effTargetZ = forwardZ * depth;
  } else if (effectiveCtxType === 'DROP') {
    const safeX = Math.max(0.5, courtHalfW - 0.3);
    effTargetX = clamp(baseTargetX, -safeX, safeX);
    effTargetZ = forwardZ * clamp(Math.abs(effTargetZ), 0.85, 2.0);
  } else if (effectiveCtxType === 'JUMP_DROP') {
    const safeX = Math.max(0.5, courtHalfW - 0.35);
    effTargetX = clamp(baseTargetX, -safeX, safeX);
    const rawAbsZ = Math.abs(baseTargetZ);
    const jdAbsZ =
      rawAbsZ > 1.98
        ? 1.05 + clamp((rawAbsZ - 1.98) / 4.72, 0, 1) * 0.85
        : clamp(rawAbsZ, 0.85, 2.0);
    effTargetZ = forwardZ * jdAbsZ;
  } else if (effectiveCtxType === 'ATTACKING_CLEAR') {
    const safeX = Math.max(0.5, courtHalfW - 0.35);
    effTargetX = clamp(baseTargetX, -safeX, safeX);
    const rawAbsZ = Math.abs(baseTargetZ);
    let acAbsZ =
      rawAbsZ < 5.45 ? 5.55 + clamp(rawAbsZ / 5.45, 0, 1) * 0.55 : clamp(rawAbsZ, 5.45, 6.2);
    if (chargeRatio >= 0.85) {
      const convT = clamp((chargeRatio - 0.85) / 0.15, 0, 1);
      acAbsZ = acAbsZ + (CLEAR_MAX_LANDING_ABS_Z - 0.004 - acAbsZ) * convT;
    }
    effTargetZ = forwardZ * clamp(acAbsZ, 5.45, CLEAR_MAX_LANDING_ABS_Z - 0.004);
  } else if (isClearLikeShot) {
    // M8.1: 85%–100% charge smoothly converges toward CLEAR_MAX_LANDING_ABS_Z (6.690 m)
    const rawAbsZ = Math.abs(effTargetZ);
    let clampedAbsZ = Math.min(rawAbsZ, CLEAR_MAX_LANDING_ABS_Z - 0.004);
    if (chargeRatio >= 0.85) {
      const convT = clamp((chargeRatio - 0.85) / 0.15, 0, 1);
      const targetCap = CLEAR_MAX_LANDING_ABS_Z - 0.004;
      clampedAbsZ = clampedAbsZ + (targetCap - clampedAbsZ) * convT;
    }
    effTargetZ = forwardZ * clampedAbsZ;
  }

  const solvedDx = effTargetX - contactPos.x;
  const solvedDz = effTargetZ - contactPos.z;
  const targetR = Math.max(0.6, Math.hypot(solvedDx, solvedDz));
  const solveDirX = solvedDx / targetR;
  const solveDirZ = solvedDz / targetR;

  let shotCategory: ShotCategory = 'clear';
  let baseSliceSpin = 0;
  let launchSpeed = 52;
  let elevDeg = 20;
  let minNetClearance = 0.06;
  let solvedSim: BallisticSimResult | null = null;
  let finalSolveDirX = solveDirX;
  let finalSolveDirZ = solveDirZ;

  if (intent === 'serve') {
    const resolvedServeStyle: ServeStyle =
      explicitServeStyle ?? (Math.abs(effTargetZ) < 3.6 ? 'short_serve' : 'high_serve');

    if (resolvedServeStyle === 'short_serve') {
      shotCategory = 'short_serve';
      minNetClearance = Math.max(0.055, minNetClearanceOverride ?? 0);
      const sol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: 10,
        maxSpeed: 28,
        minElevDeg: 10,
        maxElevDeg: 32,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = sol.speed;
      elevDeg = sol.elevDeg;
      solvedSim = sol.sim;
      if (sol.dirX !== undefined && sol.dirZ !== undefined) {
        finalSolveDirX = sol.dirX;
        finalSolveDirZ = sol.dirZ;
      }
    } else if (resolvedServeStyle === 'flick_serve') {
      shotCategory = 'flick_serve';
      minNetClearance = Math.max(0.08, minNetClearanceOverride ?? 0);
      const sol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: 24,
        maxSpeed: 48,
        minElevDeg: 14,
        maxElevDeg: 32,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = sol.speed;
      elevDeg = sol.elevDeg;
      solvedSim = sol.sim;
      if (sol.dirX !== undefined && sol.dirZ !== undefined) {
        finalSolveDirX = sol.dirX;
        finalSolveDirZ = sol.dirZ;
      }
    } else {
      shotCategory = 'high_serve';
      minNetClearance = Math.max(0.18, minNetClearanceOverride ?? 0);
      const serveApex = clamp(5.5 + chargeRatio * 3.1, 5.5, 8.85);
      const sol = solveLobBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: matchMode === 'doubles' ? 18 : 30,
        maxSpeed: 76,
        minElevDeg: 26,
        maxElevDeg: 68,
        preferredApexY: serveApex,
        maxApexY: 8.95,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = sol.speed;
      elevDeg = sol.elevDeg;
      solvedSim = sol.sim;
      if (sol.dirX !== undefined && sol.dirZ !== undefined) {
        finalSolveDirX = sol.dirX;
        finalSolveDirZ = sol.dirZ;
      }
    }
  } else if (effectiveCtxType === 'NET_KILL' || effectiveCtxType === 'SMASH' || effectiveCtxType === 'DRIVE') {
    if (canNetKill) {
      shotCategory = 'net_kill';
      const desiredSmashSpeed = clamp(
        98 * qualityPowerMult * sliceSpeedFactor * (1 + bodyMomentumBonus) * chargePowerMult,
        28,
        118,
      );
      minNetClearance = Math.max(0.032, minNetClearanceOverride ?? 0);
      const smashSol = solveSmashBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        desiredSpeed: desiredSmashSpeed,
        minSpeed: 24,
        minElevDeg: -30,
        maxElevDeg: 2,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      if (smashSol) {
        launchSpeed = smashSol.speed;
        elevDeg = smashSol.elevDeg;
        solvedSim = smashSol.sim;
        if (smashSol.dirX !== undefined && smashSol.dirZ !== undefined) {
          finalSolveDirX = smashSol.dirX;
          finalSolveDirZ = smashSol.dirZ;
        }
      } else {
        shotCategory = 'drive';
        const drvSol = solveControlledBallistic({
          startPos: contactPos,
          dirX: solveDirX,
          dirZ: solveDirZ,
          targetR,
          targetX: effTargetX,
          targetZ: effTargetZ,
          minSpeed: 28,
          maxSpeed: 74,
          minElevDeg: 2,
          maxElevDeg: 20,
          preferFlat: true,
          minNetClearance: Math.max(0.05, minNetClearanceOverride ?? 0),
          hitterSide: player.side,
          wind,
        });
        launchSpeed = drvSol.speed;
        elevDeg = drvSol.elevDeg;
        solvedSim = drvSol.sim;
        if (drvSol.dirX !== undefined && drvSol.dirZ !== undefined) {
          finalSolveDirX = drvSol.dirX;
          finalSolveDirZ = drvSol.dirZ;
        }
      }
    } else if (effectiveCtxType === 'SMASH' && canOverheadSmash) {
      shotCategory = player.position.y > 0.18 ? 'jump_smash' : 'smash';
      const nominalSmashSpeed = shotCategory === 'jump_smash' ? 114 : 105;
      const momentumScaled =
        bodyMomentumBonus < 0
          ? clamp(1 + bodyMomentumBonus * 1.65, 0.56, 1.0)
          : 1 + bodyMomentumBonus;

      // M7.1 High-in-bounds smash envelope: tight front/mid jump smash, +5.5..+7.5 cm safe backcourt net clearance
      const offCenterFlaw = clamp((sweetSpotOffset - 0.55) / 0.45, 0, 1);
      const lowHeightFlaw =
        contactPos.y < 2.25 ? clamp((2.25 - contactPos.y) / 0.5, 0, 1) : 0;
      const flawScore = 0.38 * offCenterFlaw + 0.32 * lowHeightFlaw;

      const paceJitter =
        rng && chargeZone !== 'sweet_power'
          ? 1 + (rng() - 0.5) * 0.012 * tensionMod.aimDispersionScale
          : 1;

      const desiredSmashSpeed = clamp(
        nominalSmashSpeed *
          qualityPowerMult *
          sliceSpeedFactor *
          momentumScaled *
          chargePowerMult *
          paceJitter,
        28,
        118,
      );

      if (isBackcourtSmash) {
        minNetClearance = clamp(
          cfg.shotBalance.backcourtSmashMinClearanceM +
            (1 - flawScore * 0.25) *
              (cfg.shotBalance.backcourtSmashMaxClearanceM -
                cfg.shotBalance.backcourtSmashMinClearanceM),
          cfg.shotBalance.backcourtSmashMinClearanceM,
          cfg.shotBalance.backcourtSmashMaxClearanceM,
        );
      } else {
        minNetClearance = shotCategory === 'jump_smash' ? 0.024 : 0.036;
      }
      if (minNetClearanceOverride !== undefined) {
        minNetClearance = Math.max(minNetClearance, minNetClearanceOverride);
      }

      const maxForwardExtendR =
        chargeRatio <= 0.95 && targetR < 8.4 && bodyMomentumBonus > 0.08
          ? Math.min(targetR + bodyMomentumBonus * 3.2, 8.6)
          : targetR;
      const momentumCarryM = bodyMomentumBonus > 0.1 && chargeRatio > 0.95 ? bodyMomentumBonus * 0.85 : 0;
      const smashTargetR = Math.min(Math.max(targetR, maxForwardExtendR) + momentumCarryM, 12.1);
      const smashSol = solveSmashBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR: smashTargetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        desiredSpeed: desiredSmashSpeed,
        minSpeed: 26,
        minElevDeg: -28,
        maxElevDeg: 2.5,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      if (smashSol) {
        launchSpeed = smashSol.speed;
        elevDeg = smashSol.elevDeg;
        if (smashSol.dirX !== undefined && smashSol.dirZ !== undefined) {
          finalSolveDirX = smashSol.dirX;
          finalSolveDirZ = smashSol.dirZ;
        }

        if (rng && chargeZone !== 'sweet_power' && minNetClearanceOverride === undefined) {
          elevDeg += (rng() - 0.5) * (0.08 + flawScore * 0.12) * tensionMod.aimDispersionScale;
        } else {
          solvedSim = smashSol.sim;
        }
      } else {
        shotCategory = 'drive';
        const drvSol = solveControlledBallistic({
          startPos: contactPos,
          dirX: solveDirX,
          dirZ: solveDirZ,
          targetR: Math.max(targetR, 4.8),
          targetX: effTargetX,
          targetZ: effTargetZ,
          minSpeed: 28,
          maxSpeed: Math.min(74, desiredSmashSpeed),
          minElevDeg: heightAboveNet < 0.05 ? 4 : -2,
          maxElevDeg: 22,
          preferFlat: true,
          minNetClearance: Math.max(minNetClearance, 0.06, minNetClearanceOverride ?? 0),
          hitterSide: player.side,
          wind,
        });
        launchSpeed = drvSol.speed;
        elevDeg = drvSol.elevDeg;
        solvedSim = drvSol.sim;
        if (drvSol.dirX !== undefined && drvSol.dirZ !== undefined) {
          finalSolveDirX = drvSol.dirX;
          finalSolveDirZ = drvSol.dirZ;
        }
      }
    } else {
      // Below smash height or behind body -> crisp flat drive (28–74 m/s)
      shotCategory = 'drive';
      minNetClearance = Math.max(0.085, minNetClearanceOverride ?? 0);
      const drvSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: 28,
        maxSpeed: clamp(74 * qualityPowerMult * (1 + bodyMomentumBonus * 0.35) * chargePowerMult, 52, 74),
        minElevDeg: heightAboveNet < 0.1 ? 2.5 : -0.5,
        maxElevDeg: 22,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = drvSol.speed;
      elevDeg = drvSol.elevDeg;
      solvedSim = drvSol.sim;
      if (drvSol.dirX !== undefined && drvSol.dirZ !== undefined) {
        finalSolveDirX = drvSol.dirX;
        finalSolveDirZ = drvSol.dirZ;
      }
    }
  } else if (isNetShotMode) {
    // M8.1: Pure Dedicated Net Shot System (0% pop-up penalty, 0% net fault, spin 40–80 rad/s, apex <= 1.88 m / max 1.95 m)
    const lateralSpan = Math.abs(effTargetX - contactPos.x);
    const hasTumbleSlice = sliceMag >= 0.75 || Math.abs(player.velocity.x) >= 1.15;

    if (lateralSpan >= 1.35) {
      shotCategory = 'cross_net';
      baseSliceSpin = 46;
    } else if (hasTumbleSlice) {
      shotCategory = 'net_tumble';
      baseSliceSpin = clamp(50 + sliceMag * 10, 44, 72);
    } else {
      shotCategory = 'net_drop';
      baseSliceSpin = 44;
    }

    let preferredClearance: number;
    if (chargeRatio <= 0.5) {
      // 0–50%: crisp tight net drop (+0.045..+0.075 m)
      preferredClearance = 0.045 + (chargeRatio / 0.5) * 0.03;
      minNetClearance = 0.035;
    } else {
      // 50–100%: steady cross-court or slightly deeper net shot (+0.065..+0.11 m, zero pop-up)
      preferredClearance = 0.065 + ((chargeRatio - 0.5) / 0.5) * 0.045;
      minNetClearance = 0.042;
    }

    if (minNetClearanceOverride !== undefined) {
      minNetClearance = Math.max(minNetClearance, minNetClearanceOverride);
      preferredClearance = Math.max(preferredClearance, minNetClearanceOverride + 0.01);
    }

    const netSol = solveNetShotBallistic({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      targetR,
      targetX: effTargetX,
      targetZ: effTargetZ,
      minSpeed: 4.5,
      maxSpeed: 22.0,
      minClearance: minNetClearance,
      preferredClearance,
      maxApexY: 1.88,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = netSol.speed;
    elevDeg = netSol.elevDeg;
    solvedSim = netSol.sim;
    if (netSol.dirX !== undefined && netSol.dirZ !== undefined) {
      finalSolveDirX = netSol.dirX;
      finalSolveDirZ = netSol.dirZ;
    }
  } else if (effectiveCtxType === 'DROP' || effectiveCtxType === 'SOFT_TRANSITION') {
    if (effectiveCtxType === 'SOFT_TRANSITION') {
      shotCategory = 'soft_transition';
      baseSliceSpin = 18 + sliceMag * 8;
      const isOvercharged = chargeRatio >= 0.95;
      minNetClearance = Math.max(
        isOvercharged ? 0.28 : chargeRatio < 0.45 ? 0.055 : 0.075,
        minNetClearanceOverride ?? 0,
      );
      const blkSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: 10,
        maxSpeed: isOvercharged ? 38 : 34,
        minElevDeg: 4,
        maxElevDeg: isOvercharged ? 32 : 24,
        preferFlat: !isOvercharged,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = blkSol.speed;
      elevDeg = blkSol.elevDeg;
      solvedSim = blkSol.sim;
      if (blkSol.dirX !== undefined && blkSol.dirZ !== undefined) {
        finalSolveDirX = blkSol.dirX;
        finalSolveDirZ = blkSol.dirZ;
      }
    } else {
      shotCategory = 'slice_drop';
      baseSliceSpin = 28 + sliceMag * 10;
      minNetClearance = Math.max(0.055, minNetClearanceOverride ?? 0);
      const dropSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        targetX: effTargetX,
        targetZ: effTargetZ,
        minSpeed: 12,
        maxSpeed: 38,
        minElevDeg: canOverheadSmash ? -6 : 2,
        maxElevDeg: 18,
        preferFlat: true,
        minNetClearance,
        maxApexY: 2.6,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = dropSol.speed;
      elevDeg = dropSol.elevDeg;
      solvedSim = dropSol.sim;
      if (dropSol.dirX !== undefined && dropSol.dirZ !== undefined) {
        finalSolveDirX = dropSol.dirX;
        finalSolveDirZ = dropSol.dirZ;
      }
    }
  } else if (effectiveCtxType === 'JUMP_DROP') {
    shotCategory = 'jump_drop';
    baseSliceSpin = 16 + sliceMag * 12;
    minNetClearance = Math.max(0.055, minNetClearanceOverride ?? 0);
    const jdSol = solveJumpDropBallistic({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      targetR,
      targetX: effTargetX,
      targetZ: effTargetZ,
      minNetClearance,
      maxApexY: 2.6,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = jdSol.speed;
    elevDeg = jdSol.elevDeg;
    solvedSim = jdSol.sim;
    if (jdSol.dirX !== undefined && jdSol.dirZ !== undefined) {
      finalSolveDirX = jdSol.dirX;
      finalSolveDirZ = jdSol.dirZ;
    }
  } else if (effectiveCtxType === 'ATTACKING_CLEAR') {
    shotCategory = 'attacking_clear';
    minNetClearance = Math.max(1.05, minNetClearanceOverride ?? 0);
    const acSol = solveAttackingClearBallistic({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      targetR,
      targetX: effTargetX,
      targetZ: effTargetZ,
      minNetClearance,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = acSol.speed;
    elevDeg = acSol.elevDeg;
    solvedSim = acSol.sim;
    if (acSol.dirX !== undefined && acSol.dirZ !== undefined) {
      finalSolveDirX = acSol.dirX;
      finalSolveDirZ = acSol.dirZ;
    }
  } else {
    // CLEAR_LIFT: Closed-loop 240 Hz RK4 aerodynamic clear/lift [20, 110] m/s, [24°, 46°] with live wind compensation
    shotCategory = effectiveCtxType === 'LIFT' ? 'lift' : 'clear';
    const isDeepSpan = targetR > 10.5;
    let preferredApex: number;
    if (chargeRatio < 0.45) {
      preferredApex = 5.8 + (chargeRatio / 0.45) * 1.2;
    } else if (chargeRatio < 0.85) {
      preferredApex = 7.0 + ((chargeRatio - 0.45) / 0.4) * 1.4 + (isDeepSpan ? 0.35 : 0);
    } else if (chargeRatio < 0.95) {
      preferredApex = 8.2 + ((chargeRatio - 0.85) / 0.1) * 0.3 + (isDeepSpan ? 0.35 : 0);
    } else {
      preferredApex = 8.5;
    }

    minNetClearance = Math.max(minNetClearance, 0.6, minNetClearanceOverride ?? 0);
    const isFrontLift = Math.abs(contactPos.z) < 3.0;
    const lobSol = solveLobBallistic({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      targetR,
      targetX: effTargetX,
      targetZ: effTargetZ,
      minSpeed: 20,
      maxSpeed: 110,
      minElevDeg: 24,
      maxElevDeg: isFrontLift ? 62 : 46,
      preferredElevMinDeg: 30,
      preferredElevMaxDeg: isFrontLift ? 58 : 42,
      preferredApexY: Math.min(8.5, preferredApex),
      maxApexY: 9.15,
      hardMaxApexY: 10.5,
      minNetClearance,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = lobSol.speed;
    elevDeg = lobSol.elevDeg;
    solvedSim = lobSol.sim;
    if (lobSol.dirX !== undefined && lobSol.dirZ !== undefined) {
      finalSolveDirX = lobSol.dirX;
      finalSolveDirZ = lobSol.dirZ;
    }
  }

  const rawTotalSpin =
    (baseSliceSpin + sliceMag * 12) * (Math.sign(sliceVelocity.x) || 1) + localOffsetX * 80;
  const totalSpin = isNetShotMode
    ? (rawTotalSpin >= 0 ? 1 : -1) * clamp(Math.abs(rawTotalSpin), 40, 80)
    : rawTotalSpin;

  if (quality === 'frame_hit') {
    shotCategory = 'frame_mishit';
    launchSpeed = clamp(launchSpeed * 0.48, 12, 42);
    elevDeg = clamp(42 + Math.abs(localOffsetX) * 80, 32, 68);
  } else {
    // Enforce hard landing boundary caps (strictly <= 6.690 m for CLEAR/ATTACKING_CLEAR; <= +0.35 m for other overcharge)
    const aiStrictInBounds =
      minNetClearanceOverride !== undefined &&
      Math.abs(baseTargetZ) <= BWF_COURT.HALF_COURT_LENGTH - 0.15 &&
      Math.abs(baseTargetX) <= courtHalfW - 0.15;
    const capZ = isClearLikeShot
      ? CLEAR_MAX_LANDING_ABS_Z - 0.003
      : aiStrictInBounds ||
          (((effectiveCtxType === 'SMASH' && canOverheadSmash) || intent === 'serve') && chargeRatio <= 0.95)
        ? BWF_COURT.HALF_COURT_LENGTH - 0.08
        : BWF_COURT.HALF_COURT_LENGTH + cfg.aeroAndCharge.maxBaselineOvershootM - 0.06;
    const capX =
      aiStrictInBounds || (effectiveCtxType === 'SMASH' && canOverheadSmash && chargeRatio <= 0.95)
        ? courtHalfW - 0.08
        : courtHalfW + cfg.aeroAndCharge.maxSidelineOvershootM - 0.06;
    const alreadyInsideCaps =
      solvedSim !== null &&
      Math.abs(solvedSim.landedZ) <= capZ &&
      Math.abs(solvedSim.landedX) <= capX;
    if (!alreadyInsideCaps) {
      const capped = enforceHardLandingCaps({
        startPos: contactPos,
        dirX: finalSolveDirX,
        dirZ: finalSolveDirZ,
        speed: launchSpeed,
        elevDeg,
        maxAbsZ: capZ,
        maxAbsX: capX,
        minNetClearance,
        hitterSide: player.side,
        wind,
        strict240Hz: aiStrictInBounds || isClearLikeShot,
      });
      launchSpeed = capped.speed;
      elevDeg = capped.elevDeg;
      finalSolveDirX = capped.dirX;
      finalSolveDirZ = capped.dirZ;
    }
  }

  // Construct horizontal unit direction + minor off-center / frame deflection
  const isAiControlledShot = minNetClearanceOverride !== undefined;
  let effectiveDeflectionRad =
    racketMod && quality === 'off_center'
      ? deflectionRad * clamp(racketMod.offCenterDispersionMult, 0.75, 1.35)
      : deflectionRad;
  if (isAiControlledShot && quality !== 'frame_hit') {
    const maxAiDeflect = (0.8 * Math.PI) / 180;
    effectiveDeflectionRad = clamp(effectiveDeflectionRad, -maxAiDeflect, maxAiDeflect);
    // Clamp AI deflection inward whenever aiming toward outer half near sidelines
    if (Math.abs(effTargetX) > courtHalfW * 0.45 && Math.abs(effectiveDeflectionRad) > 1e-6) {
      const signInward = effTargetX > 0 ? -1 : 1;
      const crossAfter = finalSolveDirX * Math.sin(effectiveDeflectionRad) * forwardZ;
      if (crossAfter * signInward < 0) {
        effectiveDeflectionRad = -effectiveDeflectionRad;
      }
    }
  }
  const cosD = Math.cos(effectiveDeflectionRad);
  const sinD = Math.sin(effectiveDeflectionRad);
  let deflectedHoriz: Vec3 = {
    x: finalSolveDirX * cosD - finalSolveDirZ * sinD,
    y: 0,
    z: finalSolveDirX * sinD + finalSolveDirZ * cosD,
  };

  // Final closed-loop 240 Hz wind verification for AI returns and non-frame off-center lateral deflections
  if (isAiControlledShot && quality !== 'frame_hit') {
    const aiCapZ =
      (matchMode === 'doubles' && intent === 'serve'
        ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z
        : BWF_COURT.HALF_COURT_LENGTH) - 0.22;
    const aiCapX = courtHalfW - 0.22;
    const aiVerify = simulateBallistic3D(
      contactPos,
      deflectedHoriz.x,
      deflectedHoriz.z,
      launchSpeed,
      elevDeg,
      minNetClearance,
      player.side,
      wind,
      false,
      undefined,
      FIXED_DT,
    );
    if (Math.abs(aiVerify.landedX) > aiCapX || Math.abs(aiVerify.landedZ) > aiCapZ) {
      const safe = enforceHardLandingCaps({
        startPos: contactPos,
        dirX: deflectedHoriz.x,
        dirZ: deflectedHoriz.z,
        speed: launchSpeed,
        elevDeg,
        maxAbsZ: aiCapZ,
        maxAbsX: aiCapX,
        minNetClearance,
        hitterSide: player.side,
        wind,
        strict240Hz: true,
      });
      launchSpeed = safe.speed;
      elevDeg = safe.elevDeg;
      deflectedHoriz = { x: safe.dirX, y: 0, z: safe.dirZ };
    }
  } else if (quality === 'off_center') {
    const capZ = BWF_COURT.HALF_COURT_LENGTH + cfg.aeroAndCharge.maxBaselineOvershootM - 0.01;
    const capX = courtHalfW + cfg.aeroAndCharge.maxSidelineOvershootM - 0.01;
    const offSim = simulateBallistic3D(
      contactPos,
      deflectedHoriz.x,
      deflectedHoriz.z,
      launchSpeed,
      elevDeg,
      minNetClearance,
      player.side,
      wind,
      false,
      undefined,
      FIXED_DT * 5,
    );
    if (Math.abs(offSim.landedX) > capX || Math.abs(offSim.landedZ) > capZ) {
      const safe = enforceHardLandingCaps({
        startPos: contactPos,
        dirX: deflectedHoriz.x,
        dirZ: deflectedHoriz.z,
        speed: launchSpeed,
        elevDeg,
        maxAbsZ: capZ,
        maxAbsX: capX,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = safe.speed;
      elevDeg = safe.elevDeg;
      deflectedHoriz = { x: safe.dirX, y: 0, z: safe.dirZ };
    }
  }

  const elevRad = (elevDeg * Math.PI) / 180;
  const launchDir = normalize({
    x: deflectedHoriz.x * Math.cos(elevRad),
    y: Math.sin(elevRad),
    z: deflectedHoriz.z * Math.cos(elevRad),
  });

  if (racketMod && Number.isFinite(racketMod.speedMult) && !isNetShotMode) {
    launchSpeed = Math.max(8, Math.min(125, launchSpeed * clamp(racketMod.speedMult, 0.82, 1.15)));
  }

  // Helper to construct aerodynamic initial noseAxis & angularVelocity for exact 240 Hz verification
  const buildShuttleFromSpeed = (spd: number): ShuttleState => {
    const vel = scale(launchDir, spd);
    let nAxis = launchDir;
    if (spd > 18) {
      const tiltRad = (10 * Math.PI) / 180;
      const upRef: Vec3 = { x: 0, y: 1, z: 0 };
      const sideAxis = normalize(
        {
          x: upRef.y * launchDir.z - upRef.z * launchDir.y,
          y: upRef.z * launchDir.x - upRef.x * launchDir.z,
          z: upRef.x * launchDir.y - upRef.y * launchDir.x,
        },
        { x: 1, y: 0, z: 0 },
      );
      const orthoUp = normalize({
        x: launchDir.y * sideAxis.z - launchDir.z * sideAxis.y,
        y: launchDir.z * sideAxis.x - launchDir.x * sideAxis.z,
        z: launchDir.x * sideAxis.y - launchDir.y * sideAxis.x,
      });
      nAxis = normalize(
        add(scale(launchDir, -Math.cos(tiltRad)), scale(orthoUp, Math.sin(tiltRad))),
      );
    }
    const tumbleRate =
      quality === 'frame_hit'
        ? 55
        : shotCategory === 'net_tumble'
          ? 34
          : Math.abs(totalSpin) * 0.22;
    const angVel = addScaled(
      scale(nAxis, totalSpin),
      { x: forwardZ * tumbleRate, y: totalSpin * 0.15, z: 0 },
      1,
    );
    return createShuttleState({
      position: contactPos,
      velocity: vel,
      noseAxis: nAxis,
      angularVelocity: angVel,
      time: shuttle.time,
      isGrounded: false,
    });
  };

  // M8.1: Exact 240 Hz RK4 final baseline lock for CLEAR & ATTACKING_CLEAR (|actualLandZ| <= 6.690 m)
  // Runs AFTER racketMod.speedMult and deflectionRad so nothing downstream can push past 6.690 m.
  if (isClearLikeShot && quality !== 'frame_hit') {
    const simCheck = (spd: number): { absZ: number; hitNet: boolean } => {
      let st = buildShuttleFromSpeed(spd);
      const opts = { wind, stopOnGround: true };
      for (let i = 0; i < 1440; i++) {
        const step = stepShuttle(st, opts, FIXED_DT);
        st = step.state;
        if (step.netCollision && !step.netCollision.crossedOver) {
          if (step.netCollision.kind === 'mesh' || step.netCollision.kind === 'post') {
            return { absZ: Math.abs(step.netCollision.position.z), hitNet: true };
          }
        }
        if (step.groundImpact) {
          return { absZ: Math.abs(step.groundImpact.position.z), hitNet: false };
        }
      }
      return { absZ: Math.abs(st.position.z), hitNet: false };
    };

    const lockLimit = CLEAR_MAX_LANDING_ABS_Z - 0.002; // 6.688 m strict inner guard (<= 6.690 m)
    const curCheck = simCheck(launchSpeed);
    if (!curCheck.hitNet && curCheck.absZ > lockLimit) {
      let lo = 8;
      let hi = launchSpeed;
      let bestSpd = launchSpeed;
      let found = false;
      for (let iter = 0; iter < 14; iter++) {
        const mid = (lo + hi) * 0.5;
        const c = simCheck(mid);
        if (c.hitNet) {
          lo = mid;
        } else if (c.absZ <= lockLimit) {
          bestSpd = mid;
          found = true;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      launchSpeed = found ? bestSpd : lo;
    }
  }

  void CHARACTERISTIC_DRAG_LENGTH;

  const newShuttle = buildShuttleFromSpeed(launchSpeed);

  const extraRecoverySec =
    reachUsed === 'dive'
      ? 0.25
      : reachUsed === 'lunge'
        ? 0.1
        : bodyMomentumBonus < -0.08
          ? 0.12
          : 0;

  return {
    shuttle: newShuttle,
    quality,
    shotCategory,
    contextualShotType: effectiveCtxType,
    launchSpeedMs: launchSpeed,
    launchSpeedKmh: launchSpeed * 3.6,
    spinRadPerSec: totalSpin,
    sweetSpotOffset,
    deceptionFactor,
    bodyMomentumBonus,
    extraRecoverySec,
    chargeRatio,
    chargeZone,
    aimTarget: { x: effTargetX, y: 0, z: effTargetZ },
  };
}
