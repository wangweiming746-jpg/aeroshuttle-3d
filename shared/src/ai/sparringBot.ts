import { FIXED_DT } from '../physics/constants.js';
import {
  LUNGE_REACH,
  NORMAL_REACH,
  type PlayerMoveInput,
  type PlayerState,
} from '../physics/playerFootwork.js';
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

export type AIDifficulty = 'easy' | 'normal' | 'pro';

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

interface DifficultyProfile {
  reactionDelaySec: number;
  baseSweetSpotJitter: number;
  maxAttackRate: number;
  basePositionZ: number;
}

const PROFILES: Record<AIDifficulty, DifficultyProfile> = {
  easy: {
    reactionDelaySec: 0.24,
    baseSweetSpotJitter: 0.34,
    maxAttackRate: 0.28,
    basePositionZ: 3.9,
  },
  normal: {
    reactionDelaySec: 0.145,
    baseSweetSpotJitter: 0.2,
    maxAttackRate: 0.55,
    basePositionZ: 3.7,
  },
  pro: {
    reactionDelaySec: 0.085,
    baseSweetSpotJitter: 0.08,
    maxAttackRate: 0.8,
    basePositionZ: 3.55,
  },
};

export interface AIUpdateOutput {
  moveInput: PlayerMoveInput;
  hitResult: HitResolutionResult | null;
  aiState: AIState;
  predictedIntercept: Vec3 | null;
}

export class SparringAI {
  private difficulty: AIDifficulty;
  private state: AIState = 'IDLE_BASE';
  private reactionRemaining = 0;
  private predictedTarget: Vec3 | null = null;
  private predictCacheTimer = 0;
  private cachedIntercept: Vec3 | null = null;
  private cachedInterceptTime = -1;
  private splitTriggeredForHitTime = -1;
  private swingCooldown = 0;
  private rallyCounter = 0;

  constructor(difficulty: AIDifficulty = 'normal') {
    this.difficulty = difficulty;
  }

  public setDifficulty(difficulty: AIDifficulty): void {
    this.difficulty = difficulty;
  }

  public getDifficulty(): AIDifficulty {
    return this.difficulty;
  }

  public getState(): AIState {
    return this.state;
  }

  public reset(): void {
    this.state = 'IDLE_BASE';
    this.reactionRemaining = 0;
    this.predictedTarget = null;
    this.predictCacheTimer = 0;
    this.cachedIntercept = null;
    this.cachedInterceptTime = -1;
    this.splitTriggeredForHitTime = -1;
    this.swingCooldown = 0;
  }

  /**
   * Notify AI that the human player just struck the shuttle with optional hold deception.
   */
  public onOpponentHit(hitTime: number, deceptionFactor: number): void {
    const profile = PROFILES[this.difficulty];
    this.reactionRemaining = profile.reactionDelaySec + deceptionFactor * 0.11;
    this.predictedTarget = null;
    this.predictCacheTimer = 0;
    this.cachedIntercept = null;
    this.cachedInterceptTime = -1;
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
  ): Vec3 | null {
    this.predictCacheTimer -= dt;
    if (
      this.predictCacheTimer <= 0 ||
      this.cachedIntercept === null ||
      Math.abs(shuttle.time - this.cachedInterceptTime) > 0.06
    ) {
      this.cachedIntercept = this.predictIncomingIntercept(shuttle, aiSide, simOptions);
      this.cachedInterceptTime = shuttle.time;
      this.predictCacheTimer = 0.04;
    }
    return this.cachedIntercept;
  }

  private predictIncomingIntercept(
    shuttle: ShuttleState,
    aiSide: 1 | -1,
    simOptions?: ShuttleSimOptions,
  ): Vec3 | null {
    // Only predict if shuttle is heading toward AI half or already inside AI half
    const headingTowardAi = shuttle.velocity.z * aiSide > 0.2 || shuttle.position.z * aiSide > 0.1;
    if (!headingTowardAi || shuttle.isGrounded) {
      return null;
    }

    let sim = shuttle;
    const stepDt = FIXED_DT * 3; // 80 Hz deterministic lookahead
    let bestPoint: Vec3 | null = null;

    for (let i = 0; i < 90; i++) {
      const res = stepShuttle(sim, simOptions, stepDt);
      sim = res.state;
      if (sim.isGrounded) {
        if (!bestPoint && sim.position.z * aiSide > 0) {
          bestPoint = { x: sim.position.x, y: 0.7, z: sim.position.z };
        }
        break;
      }

      if (sim.position.z * aiSide > 0.35) {
        if (sim.position.y >= 0.42 && sim.position.y <= 2.35) {
          // Prefer earliest reachable comfortable height (~1.15 - 1.95 m) or low frontcourt net-drop pocket
          bestPoint = { ...sim.position };
          if (sim.velocity.y < 0 && sim.position.y <= 1.85) {
            break;
          }
        }
      }
    }

    return bestPoint;
  }

  /**
   * Compute legal AI serve velocity & state when AI is server.
   */
  public executeServe(
    aiPlayer: PlayerState,
    humanPlayer: PlayerState,
    serveFromRight: boolean,
    matchMode: MatchMode = 'singles',
  ): HitResolutionResult {
    this.state = 'SERVE';
    this.rallyCounter += 1;

    // Serve diagonally into opponent's half (-aiPlayer.side)
    const oppSide = -aiPlayer.side;
    const targetSign = (serveFromRight ? 1 : -1) * oppSide;
    const isFlickServe = this.difficulty !== 'easy' && this.rallyCounter % 4 === 0;
    const flickDepth = matchMode === 'doubles' ? 5.35 : 5.85;
    const aimTarget: Vec3 = isFlickServe
      ? { x: targetSign * 1.45, y: 0, z: oppSide * flickDepth }
      : { x: targetSign * 0.95, y: 0, z: oppSide * 2.45 };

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
      aimTarget,
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: PROFILES[this.difficulty].baseSweetSpotJitter * 0.5,
      reachUsed: 'normal',
      matchMode,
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
    const profile = PROFILES[this.difficulty];
    if (this.swingCooldown > 0) {
      this.swingCooldown = Math.max(0, this.swingCooldown - dt);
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
      const cover = computeDoublesPartnerTarget(me, partner, shuttle, false, lastTeamShotWasHighDefense);
      return {
        moveInput: this.steerToward(me, cover.target, false, false, true, opponentLastHitTime),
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
      const cover = computeDoublesPartnerTarget(me, partner, shuttle, true, lastTeamShotWasHighDefense);
      return {
        moveInput: this.steerToward(me, cover.target, false, false, false, opponentLastHitTime),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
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
      this.getCachedIncomingIntercept(shuttle, me.side, simOptions, dt) ??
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
        moveInput: this.steerToward(me, cover.target, splitStepPressed, false, false, opponentLastHitTime),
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
    const hittableH = shuttle.position.y >= 0.28 && shuttle.position.y <= 2.95;
    const horizDist = Math.hypot(shuttle.position.x - me.position.x, shuttle.position.z - me.position.z);
    const urgentContact = shuttle.position.y < 1.15 || shuttle.velocity.y < -3.5 || horizDist <= 0.9;

    if (
      this.swingCooldown === 0 &&
      !shuttle.isGrounded &&
      shuttleInHalf &&
      hittableH &&
      contact.reachable &&
      (horizDist <= NORMAL_REACH * 0.95 || (urgentContact && horizDist <= LUNGE_REACH))
    ) {
      this.state = 'SWING';
      this.swingCooldown = 0.28;
      this.rallyCounter += 1;

      const avgOpp = {
        ...opponents[0],
        position: {
          x: (opponents[0].position.x + opponents[1].position.x) * 0.5,
          y: 0,
          z: (opponents[0].position.z + opponents[1].position.z) * 0.5,
        },
      };
      const { intent, aimTarget, sliceVel } = this.chooseTacticalReturn(me, shuttle, avgOpp, profile);
      const sweetSpotOffset = Math.min(1.1, contact.offset + profile.baseSweetSpotJitter * 0.45);
      const hitResult = resolveRacketHit({
        player: me,
        shuttle,
        intent,
        aimTarget,
        sliceVelocity: sliceVel,
        holdDurationSec: 0,
        sweetSpotOffset,
        localOffsetX: contact.localX,
        localOffsetY: contact.localY,
        reachUsed: contact.reachUsed,
        matchMode: 'doubles',
      });

      return {
        moveInput: this.steerToward(me, targetPos, splitStepPressed, contact.reachUsed === 'lunge', false, opponentLastHitTime),
        hitResult,
        aiState: this.state,
        predictedIntercept: predicted,
      };
    }

    const needLunge =
      shuttleInHalf && shuttle.position.y < 1.05 && horizDist > NORMAL_REACH && horizDist <= LUNGE_REACH + 0.35;

    this.state = 'INTERCEPT';
    return {
      moveInput: this.steerToward(me, targetPos, splitStepPressed, needLunge, false, opponentLastHitTime),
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
  ): AIUpdateOutput {
    const profile = PROFILES[this.difficulty];
    if (this.swingCooldown > 0) {
      this.swingCooldown = Math.max(0, this.swingCooldown - dt);
    }

    const baseZ = aiPlayer.side * profile.basePositionZ;

    if (isDeadBall) {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      return {
        moveInput: this.steerToward(aiPlayer, { x: 0, y: 0, z: baseZ }, false, false, true, opponentLastHitTime),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    // If AI hit last, recover smoothly back to center base
    if (lastHitter === 'ai') {
      this.state = 'IDLE_BASE';
      this.predictCacheTimer = 0;
      this.cachedIntercept = null;
      this.cachedInterceptTime = -1;
      const basePos: Vec3 = { x: 0, y: 0, z: baseZ };
      return {
        moveInput: this.steerToward(aiPlayer, basePos, false, false, false, opponentLastHitTime),
        hitResult: null,
        aiState: this.state,
        predictedIntercept: null,
      };
    }

    // Human hit last -> react, trigger Split-Step, predict intercept, move & strike
    let splitStepPressed = false;
    if (this.state === 'SPLIT_STEP') {
      splitStepPressed = true;
      this.state = 'INTERCEPT';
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

    // Recompute trajectory prediction periodically (25 Hz cache)
    this.predictedTarget =
      this.getCachedIncomingIntercept(shuttle, aiPlayer.side, simOptions, dt) ??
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

    // Check if shuttle is currently inside AI strike window
    const contact = computeContactSweetSpotOffset(aiPlayer, shuttle.position, 0);
    const shuttleInAiHalf = shuttle.position.z * aiPlayer.side > 0.25;
    const shuttleHittableHeight = shuttle.position.y >= 0.28 && shuttle.position.y <= 2.95;
    const horizontalDist = Math.hypot(
      shuttle.position.x - aiPlayer.position.x,
      shuttle.position.z - aiPlayer.position.z,
    );

    // Wait for comfortable sweet-spot contact unless shuttle is about to drop low or fly past
    const urgentContact = shuttle.position.y < 1.15 || shuttle.velocity.y < -3.5 || horizontalDist <= 0.85;

    if (
      this.swingCooldown === 0 &&
      !shuttle.isGrounded &&
      shuttleInAiHalf &&
      shuttleHittableHeight &&
      contact.reachable &&
      (horizontalDist <= NORMAL_REACH * 0.92 || (urgentContact && horizontalDist <= LUNGE_REACH))
    ) {
      this.state = 'SWING';
      this.swingCooldown = 0.28;
      this.rallyCounter += 1;

      const { intent, aimTarget, sliceVel } = this.chooseTacticalReturn(
        aiPlayer,
        shuttle,
        humanPlayer,
        profile,
      );

      const sweetSpotOffset = Math.min(1.1, contact.offset + profile.baseSweetSpotJitter * 0.5);
      const hitResult = resolveRacketHit({
        player: aiPlayer,
        shuttle,
        intent,
        aimTarget,
        sliceVelocity: sliceVel,
        holdDurationSec: 0,
        sweetSpotOffset,
        localOffsetX: contact.localX,
        localOffsetY: contact.localY,
        reachUsed: contact.reachUsed,
      });

      return {
        moveInput: this.steerToward(aiPlayer, targetPos, splitStepPressed, contact.reachUsed === 'lunge', false, opponentLastHitTime),
        hitResult,
        aiState: this.state,
        predictedIntercept: this.predictedTarget,
      };
    }

    const needLunge =
      shuttleInAiHalf &&
      ((shuttle.position.y < 1.05 && horizontalDist > NORMAL_REACH && horizontalDist <= LUNGE_REACH + 0.35) ||
        (Math.abs(this.predictedTarget.z) < 2.25 && horizontalDist > NORMAL_REACH));

    this.state = 'INTERCEPT';
    return {
      moveInput: this.steerToward(aiPlayer, targetPos, splitStepPressed, needLunge, false, opponentLastHitTime),
      hitResult: null,
      aiState: this.state,
      predictedIntercept: this.predictedTarget,
    };
  }

  private chooseTacticalReturn(
    aiPlayer: PlayerState,
    shuttle: ShuttleState,
    humanPlayer: PlayerState,
    profile: DifficultyProfile,
  ): { intent: ShotIntent; aimTarget: Vec3; sliceVel: Vec3 } {
    const oppSide = -aiPlayer.side;
    const aiDepth = shuttle.position.z * aiPlayer.side;
    const oppDepth = humanPlayer.position.z * oppSide;

    // Target away from human player's current X and exploit front/back gaps
    const openSideX = humanPlayer.position.x >= 0 ? -1.75 : 1.75;
    const humanInBack = oppDepth > 4.2;
    const humanInFront = oppDepth < 2.5;

    let intent: ShotIntent = 'defense';
    let targetDepth = 5.75;
    let sliceVel: Vec3 = { x: 0, y: 0, z: 0 };

    const roll = ((this.rallyCounter * 37) % 100) / 100;

    if (shuttle.position.y >= 2.02 && aiDepth < 5.0 && roll < profile.maxAttackRate) {
      intent = 'attack';
      targetDepth = 4.2;
    } else if (aiDepth < 2.25 && shuttle.position.y < 1.8) {
      // Net-play duel: counter with tight Net Shot (straight or cross-court) when arriving high enough,
      // or lift deep to the baseline when stretched/low
      if (shuttle.position.y >= 1.12 && (humanInBack || roll < 0.58)) {
        intent = 'net_shot';
        targetDepth = 0.95;
        sliceVel = { x: Math.sign(openSideX) * 2.2, y: 0, z: oppSide * 0.4 };
      } else {
        intent = 'defense';
        targetDepth = 6.05;
      }
    } else if (humanInBack && roll < 0.65) {
      intent = 'control';
      targetDepth = 1.85;
      sliceVel = { x: Math.sign(openSideX) * 2.6, y: 0, z: oppSide * 0.5 };
    } else if (humanInFront) {
      intent = 'defense';
      targetDepth = 6.0;
    } else {
      intent = roll < 0.45 ? 'control' : 'defense';
      targetDepth = intent === 'control' ? 2.0 : 5.85;
    }

    return {
      intent,
      aimTarget: { x: openSideX, y: 0, z: oppSide * targetDepth },
      sliceVel,
    };
  }

  private steerToward(
    player: PlayerState,
    target: Vec3,
    splitStepPressed: boolean,
    lungePressed: boolean,
    isDeadBall: boolean,
    opponentLastHitTime: number,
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

    return {
      moveX: dx / dist,
      moveZ: dz / dist,
      splitStepPressed,
      lungePressed,
      divePressed: false,
      jumpPressed: false,
      isDeadBall,
      opponentLastHitTime,
    };
  }
}
