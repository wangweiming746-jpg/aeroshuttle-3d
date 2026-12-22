import {
  getActiveBalanceConfig,
  type AiDifficulty,
  type AiDifficultyProfileConfig,
} from '../config/gameBalanceConfig.js';
import { FIXED_DT } from '../physics/constants.js';
import { resolveWind } from '../physics/aerodynamics.js';
import {
  LUNGE_REACH,
  NORMAL_REACH,
  type PlayerMoveInput,
  type PlayerState,
} from '../physics/playerFootwork.js';
import type { TacticalShotCategory } from '../physics/contextualShot.js';
import {
  computeContactSweetSpotOffset,
  resolveRacketHit,
  type HitResolutionResult,
  type ShotIntent,
} from '../physics/racketHit.js';
import { stepShuttle } from '../physics/shuttleEngine.js';
import type { ShuttleSimOptions, ShuttleState, Vec3 } from '../physics/types.js';
import { BWF_COURT } from '../rules/bwfConstants.js';
import type { MatchMode } from '../rules/courtGeometry.js';
import type { PlayerSlotId } from '../rules/matchStateMachine.js';

export type AIDifficulty = AiDifficulty | 'easy' | 'normal' | 'pro';

export const AI_DIFFICULTY_ORDER: readonly AiDifficulty[] = [
  'NOVICE',
  'INTERMEDIATE',
  'PRO',
  'MASTER',
];

export interface AiDifficultyMetaInfo {
  id: AiDifficulty;
  label: string;
  capsuleLabel: string;
  description: string;
}

export const AI_DIFFICULTY_META: Record<AiDifficulty, AiDifficultyMetaInfo> = {
  NOVICE: {
    id: 'NOVICE',
    label: '入門',
    capsuleLabel: 'AI·入門',
    description: '回球偏中場、反應較慢且極少強攻，適合熟悉步法與基礎控球。',
  },
  INTERMEDIATE: {
    id: 'INTERMEDIATE',
    label: '進階',
    capsuleLabel: 'AI·進階',
    description: '具備標準回中、網前小球與高球下壓，呈現均衡實戰節奏。',
  },
  PRO: {
    id: 'PRO',
    label: '高手',
    capsuleLabel: 'AI·高手',
    description: '高壓拉吊與反向調動四角空檔，抓高點積極下壓進攻。',
  },
  MASTER: {
    id: 'MASTER',
    label: '球王',
    capsuleLabel: 'AI·球王',
    description: '65 ms 極速啟動與貼邊線壓迫調動，極低失誤高頻搶點撲壓。',
  },
};

export function normalizeAiDifficulty(raw?: AIDifficulty | string | null): AiDifficulty {
  if (raw === 'NOVICE' || raw === 'easy') return 'NOVICE';
  if (raw === 'PRO' || raw === 'pro') return 'PRO';
  if (raw === 'MASTER') return 'MASTER';
  return 'INTERMEDIATE';
}

export type AIState = 'IDLE_BASE' | 'SPLIT_STEP' | 'INTERCEPT' | 'SWING' | 'SERVE';

export type DoublesFormation =
  | 'attack_front'
  | 'attack_back'
  | 'defense_left'
  | 'defense_right'
  | 'intercept';

export interface DoublesOwnershipDecision {
  claimant: PlayerSlotId;
  meClaims: boolean;
  reason: 'serve_receiver' | 'distance_advantage' | 'human_priority' | 'tie_break';
  meDist: number;
  partnerDist: number;
}

/**
 * Compute tactical 2v2 doubles base/cover position for an AI player relative to partner:
 *  - When our team attacked/hit last (and not high defense): Front-Back formation (cover net T or rear court).
 *  - When opponents hold the attack or our team lifted/cleared defensively: Side-by-Side formation (left/right half-court coverage).
 * Enforces >= 1.0 m separation from partner to avoid overlapping or colliding.
 */
export function computeDoublesPartnerTarget(
  me: PlayerState,
  partner: PlayerState,
  shuttle: ShuttleState,
  myTeamHitLast: boolean,
  lastTeamShotWasHighDefense = false,
): { target: Vec3; formation: DoublesFormation } {
  const side = me.side;
  const partnerDepth = partner.position.z * side;
  let targetX = 0;
  let targetDepth = 3.6;
  let formation: DoublesFormation = 'defense_left';

  if (myTeamHitLast && !lastTeamShotWasHighDefense) {
    // Front-back attacking rotation
    if (partnerDepth > 3.55) {
      formation = 'attack_front';
      targetDepth = 2.05;
      targetX = Math.max(-0.95, Math.min(0.95, -partner.position.x * 0.25 + shuttle.position.x * 0.2));
    } else {
      formation = 'attack_back';
      targetDepth = 4.65;
      targetX = Math.max(-1.2, Math.min(1.2, -partner.position.x * 0.35));
    }
  } else {
    // Side-by-side defensive formation
    const takeLeft = partner.position.x >= 0;
    formation = takeLeft ? 'defense_left' : 'defense_right';
    targetX = takeLeft ? -1.45 : 1.45;
    targetDepth = 3.75;
  }

  let target: Vec3 = {
    x: Math.max(-BWF_COURT.DOUBLES_HALF_WIDTH + 0.35, Math.min(BWF_COURT.DOUBLES_HALF_WIDTH - 0.35, targetX)),
    y: 0,
    z: side * targetDepth,
  };

  // Enforce >= 1.0 m separation from partner
  const dx = target.x - partner.position.x;
  const dz = target.z - partner.position.z;
  const sep = Math.hypot(dx, dz);
  if (sep < 1.0) {
    const pushX = Math.abs(dx) > 0.05 ? Math.sign(dx) : me.id.endsWith('1') ? 1 : -1;
    target = {
      ...target,
      x: Math.max(
        -BWF_COURT.DOUBLES_HALF_WIDTH + 0.35,
        Math.min(BWF_COURT.DOUBLES_HALF_WIDTH - 0.35, partner.position.x + pushX * 1.35),
      ),
    };
  }

  return { target, formation };
}

/**
 * Single source of truth shot-ownership arbiter shared by doubles AI & human FootworkAssistEngine.
 * Guarantees two teammates never lock onto the same shuttle landing/intercept point simultaneously.
 */
export function arbitrateDoublesShotOwnership(params: {
  me: PlayerState;
  partner: PlayerState;
  shuttleTarget: Vec3;
  isServeFlight: boolean;
  activeReceiverSlot: PlayerSlotId;
  partnerIsHuman: boolean;
  meIsHuman?: boolean;
}): DoublesOwnershipDecision {
  const {
    me,
    partner,
    shuttleTarget,
    isServeFlight,
    activeReceiverSlot,
    partnerIsHuman,
    meIsHuman = false,
  } = params;

  const meSlot = me.id as PlayerSlotId;
  const partnerSlot = partner.id as PlayerSlotId;
  const meDist = Math.hypot(shuttleTarget.x - me.position.x, shuttleTarget.z - me.position.z);
  const partnerDist = Math.hypot(shuttleTarget.x - partner.position.x, shuttleTarget.z - partner.position.z);

  if (isServeFlight) {
    const meClaims = meSlot === activeReceiverSlot;
    return {
      claimant: activeReceiverSlot,
      meClaims,
      reason: 'serve_receiver',
      meDist,
      partnerDist,
    };
  }

  if (partnerIsHuman && !meIsHuman) {
    // AI yields to human teammate unless AI is strictly > 0.55 m closer
    const meClaims = meDist + 0.55 < partnerDist;
    return {
      claimant: meClaims ? meSlot : partnerSlot,
      meClaims,
      reason: 'human_priority',
      meDist,
      partnerDist,
    };
  }

  if (meIsHuman && !partnerIsHuman) {
    // Symmetric human perspective: yields ONLY when AI partner is strictly > 0.55 m closer
    const partnerClaims = partnerDist + 0.55 < meDist;
    const meClaims = !partnerClaims;
    return {
      claimant: meClaims ? meSlot : partnerSlot,
      meClaims,
      reason: 'human_priority',
      meDist,
      partnerDist,
    };
  }

  if (Math.abs(meDist - partnerDist) < 0.12) {
    const meClaims = meSlot < partnerSlot;
    return {
      claimant: meClaims ? meSlot : partnerSlot,
      meClaims,
      reason: 'tie_break',
      meDist,
      partnerDist,
    };
  }

  const meClaims = meDist < partnerDist;
  return {
    claimant: meClaims ? meSlot : partnerSlot,
    meClaims,
    reason: 'distance_advantage',
    meDist,
    partnerDist,
  };
}

/**
 * Determine whether this doubles AI partner should intercept the incoming shuttle
 * or yield to its teammate (especially yielding to a human teammate within range).
 */
export function shouldPartnerIntercept(
  me: PlayerState,
  partner: PlayerState,
  shuttle: ShuttleState,
  isServeFlight: boolean,
  activeReceiverSlot: PlayerSlotId,
  partnerIsHuman: boolean,
): boolean {
  return arbitrateDoublesShotOwnership({
    me,
    partner,
    shuttleTarget: shuttle.position,
    isServeFlight,
    activeReceiverSlot,
    partnerIsHuman,
    meIsHuman: false,
  }).meClaims;
}

export interface AIUpdateOutput {
  moveInput: PlayerMoveInput;
  hitResult: HitResolutionResult | null;
  aiState: AIState;
  predictedIntercept: Vec3 | null;
}

export class SparringAI {
  private difficulty: AiDifficulty;
  private state: AIState = 'IDLE_BASE';
  private reactionRemaining = 0;
  private recoveryDelayRemaining = 0;
  private predictedTarget: Vec3 | null = null;
  private predictCacheTimer = 0;
  private cachedIntercept: Vec3 | null = null;
  private cachedInterceptTime = -1;
  private hasCachedIntercept = false;
  private splitTriggeredForHitTime = -1;
  private swingCooldown = 0;
  private rallyCounter = 0;

  constructor(difficulty: AIDifficulty = 'INTERMEDIATE') {
    this.difficulty = normalizeAiDifficulty(difficulty);
  }

  public setDifficulty(difficulty: AIDifficulty): void {
    this.difficulty = normalizeAiDifficulty(difficulty);
  }

  public getDifficulty(): AiDifficulty {
    return this.difficulty;
  }

  public getProfile(): AiDifficultyProfileConfig {
    return getActiveBalanceConfig().aiDifficultyProfiles[this.difficulty];
  }

  public getState(): AIState {
    return this.state;
  }

  public reset(): void {
    this.state = 'IDLE_BASE';
    this.reactionRemaining = 0;
    this.recoveryDelayRemaining = 0;
    this.predictedTarget = null;
    this.predictCacheTimer = 0;
    this.cachedIntercept = null;
    this.cachedInterceptTime = -1;
    this.hasCachedIntercept = false;
    this.splitTriggeredForHitTime = -1;
    this.swingCooldown = 0;
  }

  /**
   * Notify AI that the opponent just struck the shuttle with optional hold deception.
   */
  public onOpponentHit(hitTime: number, deceptionFactor: number): void {
    const profile = this.getProfile();
    this.reactionRemaining = profile.reactionDelayMs / 1000 + deceptionFactor * 0.1;
    this.predictedTarget = null;
    this.predictCacheTimer = 0;
    this.cachedIntercept = null;
    this.cachedInterceptTime = -1;
    this.hasCachedIntercept = false;
    if (this.splitTriggeredForHitTime !== hitTime) {
      this.state = 'SPLIT_STEP';
      this.splitTriggeredForHitTime = hitTime;
    }
  }

  private getCachedIncomingIntercept(
    shuttle: ShuttleState,
    aiSide: 1 | -1,
    simOptions: ShuttleSimOptions | undefined,
    dt: number,
    aiPos?: Vec3,
  ): Vec3 | null {
    this.predictCacheTimer -= dt;
    if (
      this.predictCacheTimer <= 0 ||
      !this.hasCachedIntercept ||
      Math.abs(shuttle.time - this.cachedInterceptTime) > 0.12
    ) {
      this.cachedIntercept = this.predictIncomingIntercept(shuttle, aiSide, simOptions, aiPos);
      this.cachedInterceptTime = shuttle.time;
      this.hasCachedIntercept = true;
      this.predictCacheTimer = 0.1;
    }
    return this.cachedIntercept;
  }

  private predictIncomingIntercept(
    shuttle: ShuttleState,
    aiSide: 1 | -1,
    simOptions?: ShuttleSimOptions,
    aiPos?: Vec3,
  ): Vec3 | null {
    // Only predict if shuttle is heading toward AI half or already inside AI half
    const headingTowardAi = shuttle.velocity.z * aiSide > 0.2 || shuttle.position.z * aiSide > 0.1;
    if (!headingTowardAi || shuttle.isGrounded) {
      return null;
    }

    let sim = shuttle;
    const stepDt = FIXED_DT * 4; // 60 Hz deterministic lookahead
    let highPoint: Vec3 | null = null;
    let reachablePoint: Vec3 | null = null;
    let frontcourtLowPoint: Vec3 | null = null;
    let landPoint: Vec3 | null = null;
    const profile = this.getProfile();
    const sprintSpeed = 5.6 * Math.max(0.8, profile.moveSpeedMult);

    for (let i = 0; i < 84; i++) {
      const res = stepShuttle(sim, simOptions, stepDt);
      sim = res.state;
      const t = (i + 1) * stepDt;
      if (sim.isGrounded) {
        if (sim.position.z * aiSide > 0) {
          landPoint = { x: sim.position.x, y: 0.72, z: sim.position.z };
        }
        break;
      }

      const depthInHalf = sim.position.z * aiSide;
      if (depthInHalf > 0.45 && sim.position.y >= 0.4 && sim.position.y <= 2.35) {
        if (!highPoint && sim.velocity.y < 0 && sim.position.y <= 1.85 && depthInHalf >= 1.35) {
          highPoint = { ...sim.position };
        }
        if (sim.position.y >= 0.55 && sim.position.y <= 1.45) {
          frontcourtLowPoint = { ...sim.position };
        }
        if (aiPos && !reachablePoint) {
          const dist = Math.hypot(sim.position.x - aiPos.x, sim.position.z - aiPos.z);
          if (dist <= sprintSpeed * t + 1.15 && sim.position.y <= 1.95) {
            reachablePoint = { ...sim.position };
          }
        }
        // Early exit once clearly beyond frontcourt 2.85 m short-serve zone or descending low in frontcourt
        if (depthInHalf >= 2.85 && sim.velocity.y < 0 && sim.position.y <= 1.85) {
          return highPoint ?? reachablePoint ?? sim.position;
        }
        if (depthInHalf < 2.85 && sim.velocity.y < 0 && sim.position.y <= 0.72) {
          return frontcourtLowPoint ?? reachablePoint ?? sim.position;
        }
      }
    }

    if (landPoint && Math.abs(landPoint.z) <= 2.85) {
      return frontcourtLowPoint ?? reachablePoint ?? landPoint;
    }

    return highPoint ?? reachablePoint ?? frontcourtLowPoint ?? landPoint;
  }

  /**
   * Compute legal AI serve velocity & state when AI is server.
   */
  public executeServe(
    aiPlayer: PlayerState,
    humanPlayer: PlayerState,
    serveFromRight: boolean,
    matchMode: MatchMode = 'singles',
    simOptions?: ShuttleSimOptions,
  ): HitResolutionResult {
    this.state = 'SERVE';
    this.rallyCounter += 1;

    // Serve diagonally into opponent's half (-aiPlayer.side)
    const profile = this.getProfile();
    const oppSide = -aiPlayer.side;
    const targetSign = (serveFromRight ? 1 : -1) * oppSide;
    const isFlickServe = this.difficulty !== 'NOVICE' && this.rallyCounter % 4 === 0;
    const flickDepth = matchMode === 'doubles' ? 5.2 : 5.65;
    const courtHalfW =
      matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
    const safeServeMaxX = Math.max(0.5, courtHalfW - Math.max(0.35, profile.sidelineInsetM));
    const aimTarget: Vec3 = isFlickServe
      ? { x: targetSign * Math.min(safeServeMaxX, 1.55), y: 0, z: oppSide * flickDepth }
      : { x: targetSign * Math.min(safeServeMaxX, 0.95), y: 0, z: oppSide * 2.45 };

    // Keep shuttle strictly below BWF 1.15 m service limit
    const shuttlePos: Vec3 = {
      x: aiPlayer.position.x - 0.18 * aiPlayer.side,
      y: 1.04,
      z: aiPlayer.position.z + 0.28 * oppSide,
    };

    const dummyShuttle: ShuttleState = {
      position: shuttlePos,
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0, z: oppSide },
      angularVelocity: { x: 0, y: 0, z: 0 },
      time: 0,
      isGrounded: false,
    };

    void humanPlayer;

    return resolveRacketHit({
      player: aiPlayer,
      shuttle: dummyShuttle,
      intent: 'serve',
      shotCategory: isFlickServe ? 'ATTACK' : 'TRANSITION_NET',
      serveStyle: isFlickServe ? 'flick_serve' : 'short_serve',
      aimTarget,
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      charge: isFlickServe ? 0.65 : 0.25,
      sweetSpotOffset: Math.min(0.45, profile.sweetSpotJitter * 0.5),
      reachUsed: 'normal',
      matchMode,
      wind: resolveWind(simOptions?.wind, shuttlePos, 0),
      minNetClearanceOverride: profile.minNetClearanceM,
    });
  }

  /**
   * 2v2 Doubles update: coordinates front-back attack & side-by-side defense with partner
   * and avoids stealing shots from a nearby human teammate.
   */
  public updateDoubles(params: {
    me: PlayerState;
    partner: PlayerState;
    opponents: [PlayerState, PlayerState];
    shuttle: ShuttleState;
    myTeamHitLast: boolean;
    lastTeamShotWasHighDefense?: boolean;
    isServeFlight: boolean;
    activeReceiverSlot: PlayerSlotId;
    partnerIsHuman: boolean;
    opponentLastHitTime: number;
    isDeadBall: boolean;
    simOptions?: ShuttleSimOptions;
    dt?: number;
  }): AIUpdateOutput {
    const dt = params.dt ?? FIXED_DT;
    const profile = this.getProfile();
    if (this.swingCooldown > 0) {
      this.swingCooldown = Math.max(0, this.swingCooldown - dt);
    }
    if (this.recoveryDelayRemaining > 0) {
      this.recoveryDelayRemaining = Math.max(0, this.recoveryDelayRemaining - dt);
    }

    const {
      me,
      partner,
      opponents,
      shuttle,
      myTeamHitLast,
      lastTeamShotWasHighDefense = false,
      isServeFlight,
      activeReceiverSlot,
      partnerIsHuman,
      opponentLastHitTime,
      isDeadBall,
      simOptions,
    } = params;

    if (isDeadBall) {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      this.hasCachedIntercept = false;
      const cover = computeDoublesPartnerTarget(me, partner, shuttle, false, lastTeamShotWasHighDefense);
      return {
        moveInput: this.steerToward(me, cover.target, false, false, true, opponentLastHitTime, 1.0),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    let splitStepPressed = false;
    if (this.state === 'SPLIT_STEP') {
      splitStepPressed = true;
      this.state = 'INTERCEPT';
    }

    if (myTeamHitLast) {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      this.hasCachedIntercept = false;
      if (this.recoveryDelayRemaining > 0) {
        return {
          moveInput: {
            moveX: 0,
            moveZ: 0,
            splitStepPressed: false,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            isDeadBall: false,
            opponentLastHitTime,
          },
          hitResult: null,
          aiState: this.state,
          predictedIntercept: null,
        };
      }
      const cover = computeDoublesPartnerTarget(me, partner, shuttle, true, lastTeamShotWasHighDefense);
      return {
        moveInput: this.steerToward(
          me,
          cover.target,
          false,
          false,
          false,
          opponentLastHitTime,
          profile.moveSpeedMult,
        ),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    const isLowFrontBall =
      shuttle.velocity.z * me.side > 0.2 &&
      (isServeFlight ||
        (shuttle.position.y < 2.25 && Math.hypot(shuttle.velocity.x, shuttle.velocity.z) < 52));
    if (isLowFrontBall && this.difficulty !== 'NOVICE') {
      this.reactionRemaining = Math.min(
        this.reactionRemaining,
        Math.min(0.065, (profile.reactionDelayMs / 1000) * 0.35),
      );
    }

    if (this.reactionRemaining > 0) {
      this.reactionRemaining = Math.max(0, this.reactionRemaining - dt);
      return {
        moveInput: {
          moveX: 0,
          moveZ: 0,
          splitStepPressed,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          isDeadBall: false,
          opponentLastHitTime,
        },
        hitResult: null,
        aiState: this.state,
        predictedIntercept: this.predictedTarget,
      };
    }

    const predicted =
      this.getCachedIncomingIntercept(shuttle, me.side, simOptions, dt, me.position) ??
      (shuttle.position.z * me.side > 0 ? shuttle.position : { x: 0, y: 1.5, z: me.side * 3.6 });
    this.predictedTarget = predicted;

    const myClaim = shouldPartnerIntercept(
      me,
      partner,
      { ...shuttle, position: predicted },
      isServeFlight,
      activeReceiverSlot,
      partnerIsHuman,
    );

    if (!myClaim) {
      this.state = 'IDLE_BASE';
      const cover = computeDoublesPartnerTarget(me, partner, shuttle, false);
      return {
        moveInput: this.steerToward(
          me,
          cover.target,
          splitStepPressed,
          false,
          false,
          opponentLastHitTime,
          profile.moveSpeedMult,
        ),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: predicted,
      };
    }

    const targetDepth = Math.max(0.75, Math.min(BWF_COURT.HALF_COURT_LENGTH + 0.25, Math.abs(predicted.z)));
    const targetPos: Vec3 = {
      x: Math.max(-BWF_COURT.DOUBLES_HALF_WIDTH - 0.25, Math.min(BWF_COURT.DOUBLES_HALF_WIDTH + 0.25, predicted.x)),
      y: 0,
      z: me.side * targetDepth,
    };

    const contact = computeContactSweetSpotOffset(me, shuttle.position, 0);
    const shuttleInHalf = shuttle.position.z * me.side > 0.2;
    const hittableH = shuttle.position.y >= 0.25 && shuttle.position.y <= 3.05;
    const horizDist = Math.hypot(shuttle.position.x - me.position.x, shuttle.position.z - me.position.z);
    const isShortFrontBall = shuttleInHalf && Math.abs(shuttle.position.z) <= 2.85;
    const urgentContact = shuttle.position.y < 1.3 || isShortFrontBall || shuttle.velocity.y < -3.5 || horizDist <= 0.95;

    if (
      this.swingCooldown === 0 &&
      !shuttle.isGrounded &&
      shuttleInHalf &&
      hittableH &&
      contact.reachable &&
      (horizDist <= NORMAL_REACH * 1.05 || (urgentContact && horizontalReachMargin(horizDist, isShortFrontBall)))
    ) {
      this.state = 'SWING';
      this.swingCooldown = 0.28;
      this.recoveryDelayRemaining = profile.recoveryDelaySec;
      this.rallyCounter += 1;

      const avgOpp = {
        ...opponents[0],
        position: {
          x: (opponents[0].position.x + opponents[1].position.x) * 0.5,
          y: 0,
          z: (opponents[0].position.z + opponents[1].position.z) * 0.5,
        },
      };
      const hitResult = this.executeTacticalReturn(
        me,
        shuttle,
        avgOpp,
        'doubles',
        undefined,
        contact,
        simOptions,
      );

      return {
        moveInput: this.steerToward(
          me,
          targetPos,
          splitStepPressed,
          contact.reachUsed === 'lunge',
          false,
          opponentLastHitTime,
          profile.moveSpeedMult,
        ),
        hitResult,
        aiState: this.state,
        predictedIntercept: predicted,
      };
    }

    const isShortFrontThreat =
      (isServeFlight || Math.abs(predicted.z) <= 2.85 || Math.abs(predicted.z) >= 4.95) &&
      this.difficulty !== 'NOVICE';
    const needLunge =
      shuttleInHalf &&
      ((shuttle.position.y < 1.2 && horizDist > NORMAL_REACH * 0.85 && horizDist <= LUNGE_REACH + 0.55) ||
        (isShortFrontThreat && horizDist > NORMAL_REACH * 0.82 && horizDist <= LUNGE_REACH + 0.55));
    const rushSpeedMult = isShortFrontThreat
      ? Math.max(profile.moveSpeedMult, 0.96)
      : profile.moveSpeedMult;

    this.state = 'INTERCEPT';
    return {
      moveInput: this.steerToward(
        me,
        targetPos,
        splitStepPressed,
        needLunge,
        false,
        opponentLastHitTime,
        rushSpeedMult,
      ),
      hitResult: null,
      aiState: this.state,
      predictedIntercept: predicted,
    };
  }

  /**
   * Step AI decision-making and return biomechanical PlayerMoveInput + optional strike result.
   */
  public update(
    aiPlayer: PlayerState,
    humanPlayer: PlayerState,
    shuttle: ShuttleState,
    lastHitter: 'human' | 'ai',
    opponentLastHitTime: number,
    isDeadBall: boolean,
    simOptions?: ShuttleSimOptions,
    dt: number = FIXED_DT,
    isServeFlight = false,
  ): AIUpdateOutput {
    const profile = this.getProfile();
    if (this.swingCooldown > 0) {
      this.swingCooldown = Math.max(0, this.swingCooldown - dt);
    }
    if (this.recoveryDelayRemaining > 0) {
      this.recoveryDelayRemaining = Math.max(0, this.recoveryDelayRemaining - dt);
    }

    const baseDepth =
      this.difficulty === 'NOVICE'
        ? 4.05
        : this.difficulty === 'INTERMEDIATE'
          ? 3.75
          : this.difficulty === 'PRO'
            ? 3.55
            : 3.45;
    const baseZ = aiPlayer.side * baseDepth;

    if (isDeadBall) {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      this.hasCachedIntercept = false;
      return {
        moveInput: this.steerToward(
          aiPlayer,
          { x: 0, y: 0, z: baseZ },
          false,
          false,
          true,
          opponentLastHitTime,
          1.0,
        ),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    // If AI hit last, wait reaction/recovery delay (longer for Novice, zero for Master) before recovering
    if (lastHitter === 'ai') {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      this.hasCachedIntercept = false;
      if (this.recoveryDelayRemaining > 0) {
        return {
          moveInput: {
            moveX: 0,
            moveZ: 0,
            splitStepPressed: false,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            isDeadBall: false,
            opponentLastHitTime,
          },
          hitResult: null,
          aiState: this.state,
          predictedIntercept: null,
        };
      }
      const basePos: Vec3 = { x: 0, y: 0, z: baseZ };
      return {
        moveInput: this.steerToward(
          aiPlayer,
          basePos,
          false,
          false,
          false,
          opponentLastHitTime,
          profile.moveSpeedMult,
        ),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    // Opponent hit last -> react, trigger Split-Step, predict intercept, move & strike
    let splitStepPressed = false;
    if (this.state === 'SPLIT_STEP') {
      splitStepPressed = true;
      this.state = 'INTERCEPT';
    }

    // Fast-react to short serves, flick serves & soft frontcourt drops so AI never watches serves land untouched
    const isShortFrontIncoming =
      shuttle.velocity.z * aiPlayer.side > 0.2 &&
      (isServeFlight ||
        (shuttle.position.y < 2.25 && Math.hypot(shuttle.velocity.x, shuttle.velocity.z) < 52));
    if (isShortFrontIncoming && this.difficulty !== 'NOVICE') {
      this.reactionRemaining = Math.min(
        this.reactionRemaining,
        Math.min(0.065, (profile.reactionDelayMs / 1000) * 0.35),
      );
    }

    if (this.reactionRemaining > 0) {
      this.reactionRemaining = Math.max(0, this.reactionRemaining - dt);
      return {
        moveInput: {
          moveX: 0,
          moveZ: 0,
          splitStepPressed,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          isDeadBall: false,
          opponentLastHitTime,
        },
        hitResult: null,
        aiState: this.state,
        predictedIntercept: this.predictedTarget,
      };
    }

    // Recompute trajectory prediction periodically
    this.predictedTarget =
      this.getCachedIncomingIntercept(shuttle, aiPlayer.side, simOptions, dt, aiPlayer.position) ??
      (shuttle.position.z * aiPlayer.side > 0 ? shuttle.position : { x: 0, y: 1.5, z: baseZ });

    const targetDepth = Math.max(
      0.75,
      Math.min(BWF_COURT.HALF_COURT_LENGTH + 0.25, Math.abs(this.predictedTarget.z)),
    );
    const targetPos: Vec3 = {
      x: Math.max(-BWF_COURT.SINGLES_HALF_WIDTH - 0.3, Math.min(BWF_COURT.SINGLES_HALF_WIDTH + 0.3, this.predictedTarget.x)),
      y: 0,
      z: aiPlayer.side * targetDepth,
    };

    const contact = computeContactSweetSpotOffset(aiPlayer, shuttle.position, 0);
    const shuttleInAiHalf = shuttle.position.z * aiPlayer.side > 0.22;
    const shuttleHittableHeight = shuttle.position.y >= 0.25 && shuttle.position.y <= 3.05;
    const horizontalDist = Math.hypot(
      shuttle.position.x - aiPlayer.position.x,
      shuttle.position.z - aiPlayer.position.z,
    );

    const isShortFrontBall = shuttleInAiHalf && Math.abs(shuttle.position.z) <= 2.85;
    const urgentContact =
      shuttle.position.y < 1.3 || isShortFrontBall || shuttle.velocity.y < -3.5 || horizontalDist <= 0.95;

    if (
      this.swingCooldown === 0 &&
      !shuttle.isGrounded &&
      shuttleInAiHalf &&
      shuttleHittableHeight &&
      contact.reachable &&
      (horizontalDist <= NORMAL_REACH * 1.05 ||
        (urgentContact && horizontalReachMargin(horizontalDist, isShortFrontBall)))
    ) {
      this.state = 'SWING';
      this.swingCooldown = 0.28;
      this.recoveryDelayRemaining = profile.recoveryDelaySec;
      this.rallyCounter += 1;

      const hitResult = this.executeTacticalReturn(
        aiPlayer,
        shuttle,
        humanPlayer,
        'singles',
        undefined,
        contact,
        simOptions,
      );

      return {
        moveInput: this.steerToward(
          aiPlayer,
          targetPos,
          splitStepPressed,
          contact.reachUsed === 'lunge',
          false,
          opponentLastHitTime,
          profile.moveSpeedMult,
        ),
        hitResult,
        aiState: this.state,
        predictedIntercept: this.predictedTarget,
      };
    }

    const isShortFrontThreat =
      (isServeFlight || Math.abs(this.predictedTarget.z) <= 2.85 || Math.abs(this.predictedTarget.z) >= 4.95) &&
      this.difficulty !== 'NOVICE';
    const needLunge =
      shuttleInAiHalf &&
      ((shuttle.position.y < 1.2 && horizontalDist > NORMAL_REACH * 0.85 && horizontalDist <= LUNGE_REACH + 0.55) ||
        (isShortFrontThreat && horizontalDist > NORMAL_REACH * 0.82 && horizontalDist <= LUNGE_REACH + 0.55));
    const rushSpeedMult = isShortFrontThreat
      ? Math.max(profile.moveSpeedMult, 0.96)
      : profile.moveSpeedMult;

    this.state = 'INTERCEPT';
    return {
      moveInput: this.steerToward(
        aiPlayer,
        targetPos,
        splitStepPressed,
        needLunge,
        false,
        opponentLastHitTime,
        rushSpeedMult,
      ),
      hitResult: null,
      aiState: this.state,
      predictedIntercept: this.predictedTarget,
    };
  }

  /**
   * Physics-driven tactical return selector shared by live singles/doubles AI and regression tests.
   * Enforces:
   *  - No forced downward smash below 1.75 m contact height
   *  - Strict tier-based net-clearance floor (>= +0.60 m on clears/lifts, tier floor on others)
   *  - Independent rare unforced net-fault roll bounded strictly under tier ceiling
   */
  public executeTacticalReturn(
    aiPlayer: PlayerState,
    shuttle: ShuttleState,
    humanPlayer: PlayerState,
    matchMode: MatchMode = 'singles',
    rng?: () => number,
    precomputedContact?: ReturnType<typeof computeContactSweetSpotOffset>,
    simOptions?: ShuttleSimOptions,
  ): HitResolutionResult {
    const profile = this.getProfile();
    const contact = precomputedContact ?? computeContactSweetSpotOffset(aiPlayer, shuttle.position, 0);
    const { intent, tacticalCategory, aimTarget, sliceVel, charge, clearanceFloor } =
      this.chooseTacticalReturn(aiPlayer, shuttle, humanPlayer, matchMode, profile, rng);

    // Normal swings never dip into frame_hit mishit territory; PRO/MASTER keep routine returns clean sweet-spot
    const maxSafeOffset =
      this.difficulty === 'MASTER' || this.difficulty === 'PRO' ? 0.54 : 0.6;
    const safeOffset = Math.min(
      maxSafeOffset,
      Math.max(0.08, contact.offset * 0.45 + profile.sweetSpotJitter * 0.55),
    );
    const hit = resolveRacketHit({
      player: aiPlayer,
      shuttle,
      intent,
      shotCategory: tacticalCategory,
      aimTarget,
      sliceVelocity: sliceVel,
      holdDurationSec: charge * 0.65,
      charge,
      sweetSpotOffset: safeOffset,
      localOffsetX: contact.localX,
      localOffsetY: contact.localY,
      reachUsed: contact.reachUsed,
      matchMode,
      wind: resolveWind(simOptions?.wind, shuttle.position, shuttle.time),
      minNetClearanceOverride: clearanceFloor,
      disableOverheadSmash: shuttle.position.y < 1.75,
      rng,
    });

    // Rare independent unforced error into net tape strictly bounded within tier unforcedNetFaultMaxRate
    const blunderRoll = rng ? rng() : ((this.rallyCounter * 7919 + 104729) % 10000) / 10000;
    const blunderMult = matchMode === 'doubles' ? 0.32 : 0.5;
    const blunderProb = profile.unforcedNetFaultMaxRate * blunderMult;
    if (blunderRoll < blunderProb) {
      const targetNetZ = 0;
      const dx = aimTarget.x * 0.5 - hit.shuttle.position.x;
      const dz = targetNetZ - hit.shuttle.position.z;
      const horiz = Math.max(0.4, Math.hypot(dx, dz));
      const spd = Math.min(36, Math.max(16, horiz * 4.5 + 14));
      // Analytical drag flight time to z=0 + gravity compensation so blunder strikes net mesh [0.764..1.524 m] cleanly
      const dragL = 4.9255;
      const approxFlightSec = ((Math.exp(horiz / dragL) - 1) * dragL) / spd;
      const aimNetY = 1.22 + 0.5 * 9.80665 * approxFlightSec * approxFlightSec;
      const dy = aimNetY - hit.shuttle.position.y;
      const len = Math.max(0.4, Math.hypot(horiz, dy));
      return {
        ...hit,
        shuttle: {
          ...hit.shuttle,
          velocity: {
            x: (dx / len) * spd,
            y: (dy / len) * spd,
            z: (dz / len) * spd,
          },
        },
      };
    }

    return hit;
  }

  private chooseTacticalReturn(
    aiPlayer: PlayerState,
    shuttle: ShuttleState,
    humanPlayer: PlayerState,
    matchMode: MatchMode,
    profile: AiDifficultyProfileConfig,
    rng?: () => number,
  ): {
    intent: ShotIntent;
    tacticalCategory: TacticalShotCategory;
    aimTarget: Vec3;
    sliceVel: Vec3;
    charge: number;
    clearanceFloor: number;
  } {
    const oppSide = -aiPlayer.side;
    const aiDepth = shuttle.position.z * aiPlayer.side;
    const oppDepth = humanPlayer.position.z * oppSide;
    const courtHalfW =
      matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
    const minSidelineInset =
      this.difficulty === 'MASTER'
        ? 0.32
        : this.difficulty === 'PRO'
          ? 0.38
          : this.difficulty === 'INTERMEDIATE'
            ? 0.55
            : 0.9;
    const safeMaxX = Math.max(
      0.5,
      courtHalfW - Math.max(minSidelineInset, profile.sidelineInsetM),
    );

    // NOVICE widens gentle placement; PRO/MASTER push corners while biasing return-of-serve/low rescues safely inward
    const rawSideSign =
      this.difficulty === 'NOVICE'
        ? 0.5 * (this.rallyCounter % 2 === 0 ? 1 : -1)
        : humanPlayer.position.x >= 0
          ? -1
          : 1;
    const isLowOrEarlyReturn = shuttle.position.y < 1.35 || this.rallyCounter <= 2;
    const lateralFactor = isLowOrEarlyReturn ? 0.88 : 0.92;
    const targetX = Math.max(-safeMaxX, Math.min(safeMaxX, rawSideSign * safeMaxX * lateralFactor));
    const humanInBack = oppDepth > 4.1;
    const humanInFront = oppDepth < 2.6;

    const roll = rng ? rng() : ((this.rallyCounter * 37) % 100) / 100;
    const secondRoll = rng ? rng() : ((this.rallyCounter * 73 + 17) % 100) / 100;

    let intent: ShotIntent = 'defense';
    let tacticalCategory: TacticalShotCategory = 'CLEAR_LIFT';
    let targetDepth = pickStaminaAdjustedAiClearDepth(
      this.difficulty,
      secondRoll,
      aiPlayer.burstStamina,
    );
    let charge = 0.84;
    let sliceVel: Vec3 = { x: 0, y: 0, z: 0 };
    let clearanceFloor = Math.max(0.6, profile.minNetClearanceM);

    if (shuttle.position.y >= 1.75 && aiDepth < 5.35 && roll < profile.smashConvertRate) {
      // High overhead attack (strictly forbidden below 1.75 m)
      intent = 'attack';
      tacticalCategory = 'ATTACK';
      targetDepth = this.difficulty === 'MASTER' ? 5.2 : 4.65;
      charge = this.difficulty === 'NOVICE' ? 0.52 : this.difficulty === 'INTERMEDIATE' ? 0.68 : 0.82;
      clearanceFloor = profile.minNetClearanceM;
    } else if (aiDepth < 2.3 && shuttle.position.y < 1.75) {
      // Frontcourt transition: tight net shot when comfortably above 0.85 m, else deep defensive lift to backcourt
      const netChance = this.difficulty === 'NOVICE' ? 0.22 : this.difficulty === 'INTERMEDIATE' ? 0.48 : 0.62;
      if (shuttle.position.y >= 0.85 && (humanInBack || secondRoll < netChance)) {
        intent = 'net_shot';
        tacticalCategory = 'TRANSITION_NET';
        targetDepth = 1.05;
        charge = 0.25;
        sliceVel = { x: Math.sign(targetX) * 2.0, y: 0, z: oppSide * 0.35 };
        clearanceFloor = profile.netShotMinClearanceM;
      } else {
        intent = 'defense';
        tacticalCategory = 'CLEAR_LIFT';
        targetDepth = pickStaminaAdjustedAiClearDepth(
          this.difficulty,
          roll,
          aiPlayer.burstStamina,
        );
        charge = 0.86;
        clearanceFloor = Math.max(0.6, profile.minNetClearanceM);
      }
    } else if (shuttle.position.y < 1.3) {
      // Low defensive rescue / under smash pressure -> always lift cleanly to tier's backcourt band
      intent = 'defense';
      tacticalCategory = 'CLEAR_LIFT';
      targetDepth = pickStaminaAdjustedAiClearDepth(
        this.difficulty,
        secondRoll,
        aiPlayer.burstStamina,
      );
      charge = 0.86;
      clearanceFloor = Math.max(0.6, profile.minNetClearanceM);
    } else if (shuttle.position.y >= 1.65 && humanInBack && this.difficulty !== 'NOVICE' && secondRoll < 0.58) {
      intent = 'control';
      tacticalCategory = 'TRANSITION_NET';
      targetDepth = 1.95;
      charge = 0.7;
      sliceVel = { x: Math.sign(targetX) * 2.2, y: 0, z: oppSide * 0.45 };
      clearanceFloor = profile.minNetClearanceM;
    } else if (shuttle.position.y >= 1.3 && shuttle.position.y < 1.75 && secondRoll < 0.35 && this.difficulty !== 'NOVICE') {
      // Crisp mid flat drive
      intent = 'attack';
      tacticalCategory = 'ATTACK';
      targetDepth = 5.1;
      charge = 0.62;
      clearanceFloor = profile.minNetClearanceM;
    } else if (humanInFront || this.difficulty === 'NOVICE') {
      const canNoviceDrop =
        !humanInFront &&
        aiDepth < 4.3 &&
        this.difficulty === 'NOVICE' &&
        shuttle.position.y >= 1.7 &&
        secondRoll < 0.24;
      intent = canNoviceDrop ? 'control' : 'defense';
      tacticalCategory = canNoviceDrop ? 'TRANSITION_NET' : 'CLEAR_LIFT';
      targetDepth = canNoviceDrop
        ? 2.35
        : pickStaminaAdjustedAiClearDepth(this.difficulty, secondRoll, aiPlayer.burstStamina);
      charge = canNoviceDrop ? 0.66 : 0.84;
      clearanceFloor = canNoviceDrop
        ? profile.minNetClearanceM
        : Math.max(0.6, profile.minNetClearanceM);
    } else {
      const canDrop = shuttle.position.y >= 1.6 && secondRoll < 0.25;
      intent = canDrop ? 'control' : 'defense';
      tacticalCategory = canDrop ? 'TRANSITION_NET' : 'CLEAR_LIFT';
      targetDepth = canDrop
        ? 2.15
        : pickStaminaAdjustedAiClearDepth(this.difficulty, secondRoll, aiPlayer.burstStamina);
      charge = canDrop ? 0.68 : 0.84;
      clearanceFloor =
        tacticalCategory === 'CLEAR_LIFT'
          ? Math.max(0.6, profile.minNetClearanceM)
          : profile.minNetClearanceM;
    }

    // Keep high-tier AI strictly inside safe baseline buffer (<= 3% MASTER / <= 5% PRO unforced out-of-bounds)
    const maxSafeDepth =
      this.difficulty === 'MASTER'
        ? BWF_COURT.HALF_COURT_LENGTH - 0.42
        : this.difficulty === 'PRO'
          ? BWF_COURT.HALF_COURT_LENGTH - 0.48
          : this.difficulty === 'INTERMEDIATE'
            ? BWF_COURT.HALF_COURT_LENGTH - 0.54
            : BWF_COURT.HALF_COURT_LENGTH - 0.65;
    targetDepth = Math.min(maxSafeDepth, Math.max(0.75, targetDepth));

    return {
      intent,
      tacticalCategory,
      aimTarget: { x: targetX, y: 0, z: oppSide * targetDepth },
      sliceVel,
      charge,
      clearanceFloor,
    };
  }

  private steerToward(
    player: PlayerState,
    target: Vec3,
    splitStepPressed: boolean,
    lungePressed: boolean,
    isDeadBall: boolean,
    opponentLastHitTime: number,
    speedMult = 1.0,
  ): PlayerMoveInput {
    const dx = target.x - player.position.x;
    const dz = target.z - player.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.14) {
      return {
        moveX: 0,
        moveZ: 0,
        splitStepPressed,
        lungePressed: false,
        divePressed: false,
        jumpPressed: false,
        isDeadBall,
        opponentLastHitTime,
      };
    }

    const scale = Math.max(0.4, Math.min(1.0, speedMult));
    return {
      moveX: (dx / dist) * scale,
      moveZ: (dz / dist) * scale,
      splitStepPressed,
      lungePressed,
      divePressed: false,
      jumpPressed: false,
      isDeadBall,
      opponentLastHitTime,
    };
  }
}

export function getAiClearDepthRange(difficulty: AiDifficulty): readonly [number, number] {
  switch (difficulty) {
    case 'NOVICE':
      return [4.75, 5.55];
    case 'INTERMEDIATE':
      return [5.25, 6.0];
    case 'PRO':
      return [5.58, 6.18];
    case 'MASTER':
      return [5.8, 6.26];
  }
}

function horizontalReachMargin(horizDist: number, isShortFrontBall: boolean): boolean {
  return horizDist <= (isShortFrontBall ? LUNGE_REACH + 0.32 : LUNGE_REACH);
}

export function pickAiClearDepth(difficulty: AiDifficulty, t = 0.5): number {
  const clamped = Math.max(0, Math.min(1, t));
  const [minD, maxD] = getAiClearDepthRange(difficulty);
  return minD + clamped * (maxD - minD);
}

function pickStaminaAdjustedAiClearDepth(
  difficulty: AiDifficulty,
  t: number,
  burstStamina: number,
): number {
  const [minD, maxD] = getAiClearDepthRange(difficulty);
  const base = pickAiClearDepth(difficulty, t);
  if (burstStamina >= 25) {
    return base;
  }
  const fatiguePull = ((25 - Math.max(0, burstStamina)) / 25) * 0.2;
  return Math.max(minD, Math.min(maxD, base - fatiguePull));
}
