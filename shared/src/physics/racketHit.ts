import { BWF_COURT } from '../rules/bwfConstants.js';
import { getNetTopHeight, type MatchMode } from '../rules/courtGeometry.js';
import {
  enforceHardLandingCaps,
  simulateBallistic3D,
  solveControlledBallistic,
  solveLobBallistic,
  solveNetShotBallistic,
  solveSmashBallistic,
} from './ballisticSolver.js';
import { CHARACTERISTIC_DRAG_LENGTH } from './constants.js';
import {
  type ChargeZone,
  type ContextualShotType,
  type ServeStyle,
  type TacticalShotCategory,
  intentToTacticalCategory,
  normalizeChargeFromHold,
  resolveContextualShot,
} from './contextualShot.js';
import type { PlayerState } from './playerFootwork.js';
import { createShuttleState } from './shuttleEngine.js';
import type { ShuttleState, Vec3 } from './types.js';
import { add, addScaled, dot, lerp, normalize, scale, sub } from './vec3.js';

export type ShotIntent = 'attack' | 'control' | 'defense' | 'serve' | 'net_shot';

export type HitQuality = 'sweet_spot' | 'off_center' | 'frame_hit';

export type ShotCategory =
  | 'jump_smash'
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
}

const RACKET_HEAD_RX = 0.11; // 22 cm width
const RACKET_HEAD_RY = 0.135; // 27 cm length
const RACKET_THICKNESS_TOLERANCE = 0.065;

export function classifyHitQuality(sweetSpotOffset: number): HitQuality {
  if (sweetSpotOffset <= 0.45) {
    return 'sweet_spot';
  }
  if (sweetSpotOffset <= 0.9) {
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
  const forwardZ = -player.side;
  // Optimal hitting pocket: ~0.35 m toward net, y around 1.65 m + jump elevation
  const idealX = player.position.x + 0.18 * -player.side;
  const idealY = Math.max(0.85, Math.min(2.65, shuttlePos.y * 0.65 + (1.45 + player.position.y) * 0.35));
  const idealZ = player.position.z + forwardZ * 0.35;

  const dx = shuttlePos.x - idealX;
  const dy = shuttlePos.y - (player.position.y + 1.68);
  const dz = shuttlePos.z - idealZ;
  const horizontalDist = Math.hypot(shuttlePos.x - player.position.x, shuttlePos.z - player.position.z);
  const fullDist = Math.hypot(dx, Math.max(0, Math.abs(dy) - 0.85), dz);

  let reachUsed: 'normal' | 'lunge' | 'dive' = 'normal';
  if (horizontalDist > 1.95) {
    reachUsed = 'dive';
  } else if (horizontalDist > 1.2) {
    reachUsed = 'lunge';
  }

  const maxReach = 2.7;
  const reachable = horizontalDist <= maxReach && shuttlePos.y >= 0.08 && shuttlePos.y <= 3.35 + player.position.y;

  // Map physical stretch & timing mismatch into normalized elliptical racket offset
  const stretchRatio = Math.max(0, (fullDist - 0.52) / 1.45);
  const timingRatio = Math.abs(timingErrorSec) / 0.11;
  const recoveryPenalty = player.recoveryRemaining > 0 ? 0.25 : 0;

  const offset = Math.min(1.18, 0.12 + stretchRatio * 0.72 + timingRatio * 0.42 + recoveryPenalty);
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
    rng,
  } = params;

  const quality = classifyHitQuality(sweetSpotOffset);
  const contactPos = shuttle.position;
  const forwardZ = -player.side;
  const netTopHere = getNetTopHeight(contactPos.x);
  const heightAboveNet = contactPos.y - netTopHere;
  const foreAft = (contactPos.z - player.position.z) * forwardZ; // >0 in front of body

  // 1. Sweet spot / off-center / frame-hit restitution multiplier
  let qualityPowerMult = 1.0;
  let deflectionRad = 0;
  if (quality === 'off_center') {
    const frac = clamp((sweetSpotOffset - 0.45) / 0.45, 0, 1);
    qualityPowerMult = 0.64 - 0.1 * frac;
    deflectionRad = (3 + 5 * frac) * (Math.PI / 180) * (Math.sign(localOffsetX) || 1);
  } else if (quality === 'frame_hit') {
    qualityPowerMult = 0.36;
    deflectionRad = 18 * (Math.PI / 180) * (Math.sign(localOffsetX) || 1);
  }

  // 2. Contact-point geometry classification & shared contextual decision
  const chargeRatio = normalizeChargeFromHold(holdDurationSec, explicitCharge);
  const tacticalCategory: TacticalShotCategory =
    explicitTacticalCat ?? intentToTacticalCategory(intent);
  const ctxDecision = resolveContextualShot(
    tacticalCategory,
    player.position,
    contactPos,
    aimTarget,
    chargeRatio,
    sliceVelocity,
  );
  // Explicit X / side-button backup ('net_shot') guarantees frontcourt net shot feel even slightly behind 2.40 m
  const effectiveCtxType: ContextualShotType | undefined =
    intent === 'serve'
      ? undefined
      : intent === 'net_shot' && !explicitTacticalCat
        ? 'NET_SHOT'
        : ctxDecision.shotType;

  const canOverheadSmash = contactPos.y >= 2.05 && foreAft >= -0.18;
  const canNetKill =
    effectiveCtxType === 'NET_KILL' &&
    contactPos.y >= netTopHere + 0.12 &&
    foreAft >= -0.1;

  // 3. Slice tangential friction & spin generation
  const sliceMag = Math.hypot(sliceVelocity.x, sliceVelocity.z);
  const sliceRatio = clamp(sliceMag / 3.5, 0, 1);
  const sliceSpeedFactor =
    tacticalCategory === 'TRANSITION_NET' ? 1 - 0.14 * sliceRatio : 1 - 0.2 * sliceRatio;

  // 4. Body momentum superposition (forward push & jump vs backward lean / lunge / dive)
  const forwardVel = player.velocity.z * forwardZ;
  let bodyMomentumBonus = clamp(forwardVel / 5.6, -0.22, 0.16);
  if (player.position.y > 0.18 && tacticalCategory === 'ATTACK' && canOverheadSmash) {
    bodyMomentumBonus += 0.08;
  }
  if (reachUsed === 'lunge') {
    bodyMomentumBonus -= 0.08;
  } else if (reachUsed === 'dive') {
    bodyMomentumBonus -= 0.18;
  }

  // 5. Universal Hold & Charge Curve (0.65 s full charge + tap baseline floor + per-shot golden zone)
  let deceptionFactor = clamp(holdDurationSec / 0.35, 0, 1);
  if (isHoldRelease && deceptionFactor < 0.35) {
    deceptionFactor = 0.45;
  }
  const chargeZone: ChargeZone =
    intent === 'serve'
      ? chargeRatio >= 0.95
        ? 'overcharge'
        : chargeRatio >= 0.85
          ? 'sweet_power'
          : 'controllable'
      : ctxDecision.chargeZone;

  let chargePowerMult = 0.88 + 0.12 * clamp(chargeRatio / 0.85, 0, 1);
  let overchargePushM = 0;

  if (chargeRatio >= 0.95) {
    chargePowerMult = 1.04;
    const overFrac = clamp((chargeRatio - 0.95) / 0.05, 0, 1);
    overchargePushM = 0.2 + 0.4 * overFrac; // +0.20 m to +0.60 m
  } else if (chargeRatio >= 0.85) {
    chargePowerMult = 1.08;
    overchargePushM = 0;
  }

  // Court boundaries + strict hard overshoot caps (max +0.65 m beyond baseline, +0.55 m beyond sideline)
  const courtHalfW =
    matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
  const maxLegalDepth =
    matchMode === 'doubles' && intent === 'serve'
      ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z - 0.12
      : BWF_COURT.HALF_COURT_LENGTH;

  const baseTargetX = clamp(aimTarget.x, -courtHalfW, courtHalfW);
  const isNetShotMode = effectiveCtxType === 'NET_SHOT';
  const isNetPushMode = isNetShotMode && chargeRatio >= 0.75 && chargeRatio < 0.95;
  const isSoftTransitionMode = effectiveCtxType === 'SOFT_TRANSITION';

  const minLegalZ = forwardZ > 0 ? (isNetShotMode && !isNetPushMode ? 0.32 : 0.65) : -maxLegalDepth;
  const maxLegalZ = forwardZ > 0 ? maxLegalDepth : isNetShotMode && !isNetPushMode ? -0.32 : -0.65;
  const baseTargetZ = clamp(aimTarget.z, minLegalZ, maxLegalZ);

  // Horizontal unit aim ray from contactPos to baseTarget
  const rawDx = baseTargetX - contactPos.x;
  const rawDz = baseTargetZ - contactPos.z;
  const baseHorizR = Math.max(0.5, Math.hypot(rawDx, rawDz));
  const dirX = rawDx / baseHorizR;
  const dirZ = rawDz / baseHorizR;

  // Apply controlled overcharge push along shot direction, strictly bounded inside hard caps
  let effTargetX = baseTargetX + dirX * overchargePushM;
  let effTargetZ = baseTargetZ + dirZ * overchargePushM;
  if (intent !== 'serve' && chargeZone === 'overcharge') {
    const minOverZ = BWF_COURT.HALF_COURT_LENGTH + 0.08;
    if (Math.abs(baseTargetZ) >= BWF_COURT.HALF_COURT_LENGTH - 0.4 && Math.abs(effTargetZ) < minOverZ) {
      effTargetZ = forwardZ * minOverZ;
    }
  }
  const hardMaxAbsZ =
    matchMode === 'doubles' && intent === 'serve'
      ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z + 0.35
      : BWF_COURT.HALF_COURT_LENGTH + 0.6;
  const hardMaxAbsX = courtHalfW + 0.5;
  effTargetX = clamp(effTargetX, -hardMaxAbsX, hardMaxAbsX);
  effTargetZ =
    forwardZ > 0
      ? clamp(effTargetZ, isNetShotMode && !isNetPushMode ? 0.32 : 0.65, hardMaxAbsZ)
      : clamp(effTargetZ, -hardMaxAbsZ, isNetShotMode && !isNetPushMode ? -0.32 : -0.65);

  const isBackcourtSmash =
    effectiveCtxType === 'SMASH' && canOverheadSmash && Math.abs(contactPos.z) >= 3.5;
  if (isBackcourtSmash && chargeRatio <= 0.9) {
    // Normal backcourt smashes converge target depth safely >= 0.30 m inside baseline (<= 6.40 m)
    const maxSafeSmashZ = BWF_COURT.HALF_COURT_LENGTH - 0.3;
    if (Math.abs(effTargetZ) > maxSafeSmashZ) {
      effTargetZ = forwardZ * maxSafeSmashZ;
    }
  }

  if (isNetShotMode) {
    if (isNetPushMode) {
      // 0.75–0.94 Net Push: flatter crisp push toward opponent midcourt gap (2.8–4.4 m)
      const pushDepth = clamp(Math.max(2.95, Math.abs(effTargetZ)), 2.8, 4.4);
      effTargetZ = forwardZ * pushDepth;
    } else if (chargeRatio >= 0.95) {
      // 0.95–1.00 Overcharge penalty: deeper pop-up risk
      effTargetZ = forwardZ * clamp(Math.max(1.35, Math.abs(effTargetZ) + 0.45), 1.35, 2.35);
    } else if (chargeRatio <= 0.35) {
      // 0.00–0.35 Golden Net Zone: strictly inside 1.98 m short service line (0.30–1.70 m)
      effTargetZ = forwardZ * clamp(Math.abs(effTargetZ), 0.3, 1.7);
    } else {
      // 0.35–0.75 Medium float / cross transition: 0.45–2.25 m
      effTargetZ = forwardZ * clamp(Math.abs(effTargetZ), 0.45, 2.25);
    }
  } else if (isSoftTransitionMode) {
    // Backcourt defensive block drops into opponent frontcourt 0.60–2.30 m (overcharge floats deeper)
    const minDepth = 0.65;
    const maxDepth = chargeRatio >= 0.95 ? 2.85 : chargeRatio < 0.45 ? 1.85 : 2.3;
    const depth = clamp(Math.abs(effTargetZ), minDepth, maxDepth);
    effTargetZ = forwardZ * depth;
  } else if (effectiveCtxType === 'DROP') {
    const maxDropDepth = chargeRatio >= 0.95 ? 4.35 : chargeRatio < 0.45 ? 2.85 : 3.45;
    effTargetZ = forwardZ * clamp(Math.abs(effTargetZ), 0.75, maxDropDepth);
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

  if (intent === 'serve') {
    const resolvedServeStyle: ServeStyle =
      explicitServeStyle ?? (Math.abs(effTargetZ) < 3.6 ? 'short_serve' : 'high_serve');

    if (resolvedServeStyle === 'short_serve') {
      shotCategory = 'short_serve';
      minNetClearance = 0.045;
      const sol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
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
    } else if (resolvedServeStyle === 'flick_serve') {
      shotCategory = 'flick_serve';
      minNetClearance = 0.06;
      const sol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 22,
        maxSpeed: 54,
        minElevDeg: 12,
        maxElevDeg: 28,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = sol.speed;
      elevDeg = sol.elevDeg;
    } else {
      shotCategory = 'high_serve';
      const serveApex = clamp(5.5 + chargeRatio * 3.1, 5.5, 8.85);
      const sol = solveLobBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 28,
        maxSpeed: 88,
        minElevDeg: 26,
        maxElevDeg: 50,
        preferredApexY: serveApex,
        maxApexY: 9.08,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = sol.speed;
      elevDeg = sol.elevDeg;
    }
  } else if (effectiveCtxType === 'NET_KILL' || effectiveCtxType === 'SMASH' || effectiveCtxType === 'DRIVE') {
    if (canNetKill) {
      shotCategory = 'net_kill';
      const desiredSmashSpeed = clamp(
        82 * qualityPowerMult * sliceSpeedFactor * (1 + bodyMomentumBonus) * chargePowerMult,
        24,
        106,
      );
      const smashSol = solveSmashBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        desiredSpeed: desiredSmashSpeed,
        minSpeed: 22,
        minElevDeg: -30,
        maxElevDeg: 2,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      if (smashSol) {
        launchSpeed = smashSol.speed;
        elevDeg = smashSol.elevDeg;
      } else {
        shotCategory = 'drive';
        const drvSol = solveControlledBallistic({
          startPos: contactPos,
          dirX: solveDirX,
          dirZ: solveDirZ,
          targetR,
          minSpeed: 24,
          maxSpeed: 88,
          minElevDeg: 2,
          maxElevDeg: 20,
          preferFlat: true,
          minNetClearance,
          hitterSide: player.side,
          wind,
        });
        launchSpeed = drvSol.speed;
        elevDeg = drvSol.elevDeg;
      }
    } else if (effectiveCtxType === 'SMASH' && canOverheadSmash) {
      shotCategory = player.position.y > 0.18 ? 'jump_smash' : 'smash';
      const nominalSmashSpeed = shotCategory === 'jump_smash' ? 102 : 90;
      const momentumScaled =
        bodyMomentumBonus < 0
          ? clamp(1 + bodyMomentumBonus * 1.45, 0.54, 1.0)
          : 1 + bodyMomentumBonus;

      // Backcourt smash balance: narrower speed dispersion + aggressive +0.018..+0.038 m clearance
      const offCenterFlaw = clamp((sweetSpotOffset - 0.35) / 0.45, 0, 1);
      const lowHeightFlaw =
        isBackcourtSmash && contactPos.y < 2.38 ? clamp((2.38 - contactPos.y) / 0.33, 0, 1) : 0;
      const offBalanceFlaw =
        isBackcourtSmash && bodyMomentumBonus < -0.02
          ? clamp((-bodyMomentumBonus - 0.02) / 0.16, 0, 1)
          : 0;
      const shortSteepFlaw =
        isBackcourtSmash && Math.abs(effTargetZ) < 3.45
          ? clamp((3.45 - Math.abs(effTargetZ)) / 1.0, 0, 1)
          : 0;
      const flawScore =
        0.42 * offCenterFlaw +
        0.36 * lowHeightFlaw +
        0.3 * offBalanceFlaw +
        0.22 * shortSteepFlaw;

      const backcourtQualityMult =
        isBackcourtSmash && quality === 'off_center'
          ? 0.78 - 0.065 * clamp((sweetSpotOffset - 0.45) / 0.45, 0, 1)
          : qualityPowerMult;
      const paceJitter =
        isBackcourtSmash && rng ? 1 + (rng() - 0.5) * (0.03 + flawScore * 0.03) : 1;

      const desiredSmashSpeed = clamp(
        nominalSmashSpeed *
          backcourtQualityMult *
          sliceSpeedFactor *
          momentumScaled *
          chargePowerMult *
          paceJitter,
        26,
        112,
      );

      if (isBackcourtSmash) {
        minNetClearance = clamp(0.036 - flawScore * 0.018, 0.018, 0.038);
      }

      const momentumCarryM = bodyMomentumBonus > 0.08 ? bodyMomentumBonus * 2.4 : 0;
      const backcourtOverpaceM =
        isBackcourtSmash && chargeRatio > 0.9 && chargeRatio < 0.95
          ? ((chargeRatio - 0.9) / 0.05) * 0.42
          : 0;
      const smashTargetR = Math.min(targetR + momentumCarryM + backcourtOverpaceM, 12.2);
      const smashSol = solveSmashBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR: smashTargetR,
        desiredSpeed: desiredSmashSpeed,
        minSpeed: 26,
        minElevDeg: -28,
        maxElevDeg: -0.35,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      if (smashSol) {
        launchSpeed = smashSol.speed;
        elevDeg = smashSol.elevDeg;

        if (isBackcourtSmash) {
          const randAngleJitter = rng ? (rng() - 0.5) * (0.28 + flawScore * 0.55) : 0;
          elevDeg += randAngleJitter;
          const flawNetRisk = rng
            ? rng() < clamp((flawScore - 0.04) * 0.72, 0, 0.66)
            : flawScore >= 0.46;
          if (flawNetRisk) {
            const negBias = 0.72 + 0.85 * clamp(flawScore, 0, 1);
            elevDeg -= negBias;
          }
        }
      } else {
        shotCategory = 'drive';
        const drvSol = solveControlledBallistic({
          startPos: contactPos,
          dirX: solveDirX,
          dirZ: solveDirZ,
          targetR,
          minSpeed: 26,
          maxSpeed: 92,
          minElevDeg: heightAboveNet < 0.05 ? 4 : 1,
          maxElevDeg: 22,
          preferFlat: true,
          minNetClearance,
          hitterSide: player.side,
          wind,
        });
        launchSpeed = drvSol.speed;
        elevDeg = drvSol.elevDeg;
      }
    } else {
      // Below 2.05 m or behind body -> fast flat drive calibrated to aimed depth
      shotCategory = 'drive';
      const drvSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 24,
        maxSpeed: clamp(86 * qualityPowerMult * (1 + bodyMomentumBonus * 0.5) * chargePowerMult, 32, 95),
        minElevDeg: heightAboveNet < 0.05 ? 5 : 2,
        maxElevDeg: 26,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = drvSol.speed;
      elevDeg = drvSol.elevDeg;
    }
  } else if (isNetShotMode) {
    // Dedicated Net Shot System (4-band Universal Charge Curve)
    const lateralSpan = Math.abs(effTargetX - contactPos.x);
    const hasTumbleSlice = sliceMag >= 0.75 || Math.abs(player.velocity.x) >= 1.15;

    if (isNetPushMode) {
      shotCategory = 'net_push';
      baseSliceSpin = 22 + sliceMag * 6;
      minNetClearance = 0.055;
      const pushSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 18,
        maxSpeed: 42,
        minElevDeg: 2,
        maxElevDeg: 18,
        preferFlat: true,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = pushSol.speed;
      elevDeg = pushSol.elevDeg;
    } else {
      if (lateralSpan >= 1.35) {
        shotCategory = 'cross_net';
        baseSliceSpin = 34;
      } else if (hasTumbleSlice) {
        shotCategory = 'net_tumble';
        baseSliceSpin = clamp(42 + sliceMag * 12, 38, 72);
      } else {
        shotCategory = 'net_drop';
        baseSliceSpin = 18;
      }

      const overchargedNet = chargeRatio >= 0.95;
      const veryLowContact = contactPos.y < 0.75;
      let preferredClearance = 0.036;
      if (overchargedNet) {
        const overFrac = clamp((chargeRatio - 0.95) / 0.05, 0, 1);
        preferredClearance = 0.42 + 0.18 * overFrac; // loose pop-up 0.35–0.65 m above net
        minNetClearance = 0.36;
      } else if (chargeRatio <= 0.35) {
        // Golden precision net zone: 2.5–6.0 cm tight net cord
        preferredClearance = 0.034 + (chargeRatio / 0.35) * 0.022;
        minNetClearance = 0.025;
      } else {
        // Medium float / deeper cross: 6–13 cm
        preferredClearance = 0.06 + ((chargeRatio - 0.35) / 0.4) * 0.07;
        minNetClearance = 0.04;
      }

      if (!overchargedNet && (veryLowContact || quality === 'off_center')) {
        preferredClearance = quality === 'off_center' ? Math.max(preferredClearance, 0.2) : 0.032;
      }

      const netSol = solveNetShotBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 5.5,
        maxSpeed: overchargedNet ? 22 : 15.5,
        minClearance: minNetClearance,
        preferredClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = netSol.speed;
      elevDeg = netSol.elevDeg;

      if (!overchargedNet && (veryLowContact || quality === 'off_center')) {
        const clipRoll = rng ? rng() : veryLowContact ? 0.4 : 0.25;
        if (clipRoll < 0.35) {
          elevDeg -= 3.6;
        }
      }
    }
  } else if (effectiveCtxType === 'DROP' || effectiveCtxType === 'SOFT_TRANSITION') {
    if (effectiveCtxType === 'SOFT_TRANSITION') {
      shotCategory = 'soft_transition';
      baseSliceSpin = 18 + sliceMag * 8;
      const isOvercharged = chargeRatio >= 0.95;
      minNetClearance = isOvercharged ? 0.28 : chargeRatio < 0.45 ? 0.05 : 0.07;
      const maxBlkSpeed = isOvercharged ? 36 : chargeRatio < 0.45 ? 24 : 30;
      const blkSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: 8,
        maxSpeed: maxBlkSpeed,
        minElevDeg: 4,
        maxElevDeg: isOvercharged ? 32 : 24,
        preferFlat: !isOvercharged,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = blkSol.speed;
      elevDeg = blkSol.elevDeg;
    } else {
      shotCategory = 'slice_drop';
      baseSliceSpin = 28 + sliceMag * 10;
      const isOvercharged = chargeRatio >= 0.95;
      const isGoldenChop = chargeRatio >= 0.45 && chargeRatio < 0.95;
      minNetClearance = isOvercharged ? 0.28 : 0.045;
      const dropSol = solveControlledBallistic({
        startPos: contactPos,
        dirX: solveDirX,
        dirZ: solveDirZ,
        targetR,
        minSpeed: isGoldenChop ? 22 : 14,
        maxSpeed: isOvercharged ? 58 : isGoldenChop ? 56 : 36,
        minElevDeg: isOvercharged ? 10 : canOverheadSmash ? -6 : 2,
        maxElevDeg: isOvercharged ? 30 : 22,
        preferFlat: !isOvercharged,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = dropSol.speed;
      elevDeg = dropSol.elevDeg;
    }
  } else {
    // CLEAR_LIFT: 4-band charge curve strictly capped to indoor ceiling apex <= 9.2 m
    shotCategory = effectiveCtxType === 'LIFT' ? 'lift' : 'clear';
    let preferredApex: number;
    if (chargeRatio < 0.45) {
      preferredApex = 5.5 + (chargeRatio / 0.45) * 1.5; // 5.5–7.0 m flat attacking clear / lift
    } else if (chargeRatio < 0.85) {
      preferredApex = 7.0 + ((chargeRatio - 0.45) / 0.4) * 1.75; // 7.0–8.75 m standard
    } else if (chargeRatio < 0.95) {
      preferredApex = 8.6 + ((chargeRatio - 0.85) / 0.1) * 0.45; // 8.6–9.05 m deep golden clear
    } else {
      preferredApex = 8.92;
    }

    const lobSol = solveLobBallistic({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      targetR,
      minSpeed: 24,
      maxSpeed: 94,
      minElevDeg: shotCategory === 'lift' ? 28 : 22,
      maxElevDeg:
        chargeRatio < 0.45 ? (targetR < 7.6 && chargeRatio < 0.2 ? 44 : 51) : 58,
      preferredApexY: preferredApex,
      maxApexY: 9.12,
      minNetClearance,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = lobSol.speed;
    elevDeg = lobSol.elevDeg;
  }

  const totalSpin =
    (baseSliceSpin + sliceMag * 12) * (Math.sign(sliceVelocity.x) || 1) + localOffsetX * 80;

  if (quality === 'frame_hit') {
    shotCategory = 'frame_mishit';
    launchSpeed = clamp(launchSpeed * 0.48, 12, 42);
    elevDeg = clamp(42 + Math.abs(localOffsetX) * 80, 32, 68);
  } else if (!(effectiveCtxType === 'SMASH' && canOverheadSmash)) {
    // Enforce hard landing boundary caps (|Z_land| <= 7.34 m, |X_land| <= halfW + 0.55 m)
    const capped = enforceHardLandingCaps({
      startPos: contactPos,
      dirX: solveDirX,
      dirZ: solveDirZ,
      speed: launchSpeed,
      elevDeg,
      maxAbsZ: BWF_COURT.HALF_COURT_LENGTH + 0.64,
      maxAbsX: courtHalfW + 0.55,
      minNetClearance,
      hitterSide: player.side,
      wind,
    });
    launchSpeed = capped.speed;
    elevDeg = capped.elevDeg;
  }

  // Construct horizontal unit direction + minor off-center / frame deflection
  const cosD = Math.cos(deflectionRad);
  const sinD = Math.sin(deflectionRad);
  const deflectedHoriz: Vec3 = {
    x: solveDirX * cosD - solveDirZ * sinD,
    y: 0,
    z: solveDirX * sinD + solveDirZ * cosD,
  };

  // Final guard for non-frame off-center lateral deflection cap
  if (quality === 'off_center') {
    const offSim = simulateBallistic3D(
      contactPos,
      deflectedHoriz.x,
      deflectedHoriz.z,
      launchSpeed,
      elevDeg,
      minNetClearance,
      player.side,
      wind,
    );
    if (Math.abs(offSim.landedX) > courtHalfW + 0.55 || Math.abs(offSim.landedZ) > BWF_COURT.HALF_COURT_LENGTH + 0.64) {
      const safe = enforceHardLandingCaps({
        startPos: contactPos,
        dirX: deflectedHoriz.x,
        dirZ: deflectedHoriz.z,
        speed: launchSpeed,
        elevDeg,
        maxAbsZ: BWF_COURT.HALF_COURT_LENGTH + 0.64,
        maxAbsX: courtHalfW + 0.55,
        minNetClearance,
        hitterSide: player.side,
        wind,
      });
      launchSpeed = safe.speed;
      elevDeg = safe.elevDeg;
    }
  }

  const elevRad = (elevDeg * Math.PI) / 180;
  const launchDir = normalize({
    x: deflectedHoriz.x * Math.cos(elevRad),
    y: Math.sin(elevRad),
    z: deflectedHoriz.z * Math.cos(elevRad),
  });

  const launchVelocity = scale(launchDir, launchSpeed);

  // Initialize noseAxis at 170° backward for brisk shots so aerodynamic ~20ms flip occurs naturally
  let noseAxis = launchDir;
  if (launchSpeed > 18) {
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
    noseAxis = normalize(
      add(scale(launchDir, -Math.cos(tiltRad)), scale(orthoUp, Math.sin(tiltRad))),
    );
  }

  // Angular velocity: axial spin + tumble on net_tumble / frame_hit
  const tumbleRate =
    quality === 'frame_hit'
      ? 55
      : shotCategory === 'net_tumble'
        ? 34
        : Math.abs(totalSpin) * 0.22;
  const angularVelocity = addScaled(
    scale(noseAxis, totalSpin),
    { x: forwardZ * tumbleRate, y: totalSpin * 0.15, z: 0 },
    1,
  );

  void CHARACTERISTIC_DRAG_LENGTH;

  const newShuttle = createShuttleState({
    position: contactPos,
    velocity: launchVelocity,
    noseAxis,
    angularVelocity,
    time: shuttle.time,
    isGrounded: false,
  });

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
  };
}
