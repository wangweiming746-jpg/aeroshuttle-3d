import {
  LUNGE_REACH,
  NORMAL_REACH,
  PLAYER_NET_CLEARANCE_M,
  arbitrateDoublesShotOwnership,
  computeDoublesPartnerTarget,
  computeDynamicBasePosition,
  predictShuttleLookahead,
  type DoublesFormation,
  type FootworkAssistMode,
  type LookaheadPrediction,
  type MatchMode,
  type PlayerSlotId,
  type PlayerState,
  type ShuttleSimOptions,
  type ShuttleState,
  type Vec3,
} from '@aeroshuttle/shared';

export type ReachZone = 'sweet' | 'stretch' | 'extreme';

export interface FootworkAssistPreset {
  mode: FootworkAssistMode;
  label: string;
  shortLabel: string;
  magnetRadius: number;
  magnetWeight: number;
  autoPositioning: boolean;
  autoRecovery: boolean;
  autoSplitAllowed: boolean;
  showVisuals: boolean;
}

export const FOOTWORK_ASSIST_PRESETS: Record<FootworkAssistMode, FootworkAssistPreset> = {
  off: {
    mode: 'off',
    label: '關閉（純手動 / Pro）',
    shortLabel: 'Pro 純手動',
    magnetRadius: 0,
    magnetWeight: 0,
    autoPositioning: false,
    autoRecovery: false,
    autoSplitAllowed: false,
    showVisuals: false,
  },
  standard: {
    mode: 'standard',
    label: '標準輔助（全自動定點 / Standard）',
    shortLabel: '全自動定點',
    magnetRadius: 1.4,
    magnetWeight: 0.45,
    autoPositioning: true,
    autoRecovery: true,
    autoSplitAllowed: false,
    showVisuals: true,
  },
  assisted: {
    mode: 'assisted',
    label: '新手輔助（全自動定點＋啟動步 / Assisted）',
    shortLabel: '全自動+啟動步',
    magnetRadius: 2.4,
    magnetWeight: 0.72,
    autoPositioning: true,
    autoRecovery: true,
    autoSplitAllowed: true,
    showVisuals: true,
  },
};

const MODE_ORDER: readonly FootworkAssistMode[] = ['off', 'standard', 'assisted'];

const ARRIVAL_DEADZONE_M = 0.16;
const SMOOTH_DECEL_OUTER_M = 0.75;
const HYSTERESIS_BAND_M = 0.25;
const TARGET_LPF_TAU_SEC = 0.08;
const GROUND_BRAKE_DECEL = 14.0;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = Math.max(1e-6, edge1 - edge0);
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

export function cycleFootworkAssistMode(current: FootworkAssistMode): FootworkAssistMode {
  const idx = MODE_ORDER.indexOf(current);
  return MODE_ORDER[(idx + 1) % MODE_ORDER.length];
}

export function formatAssistModeLabel(mode: FootworkAssistMode): string {
  return FOOTWORK_ASSIST_PRESETS[mode].shortLabel;
}

export interface FootworkAssistContext {
  player: PlayerState;
  shuttle: ShuttleState;
  simTime: number;
  /** Render / control frame delta (s) used for 0.08 s exponential target low-pass filtering */
  dtSec?: number;
  isRallyActive: boolean;
  myTeamHitLast: boolean;
  lastOurShotTarget: Vec3 | null;
  matchMode: MatchMode;
  partnerPos?: Vec3;
  partnerState?: PlayerState;
  partnerIsHuman?: boolean;
  isServeFlight?: boolean;
  activeReceiverSlot?: PlayerSlotId;
  lastTeamShotWasHighDefense?: boolean;
  simOptions?: ShuttleSimOptions;
  /** Raw horizontal move vector before assist */
  rawMoveX: number;
  rawMoveZ: number;
  /** Raw manual Split-Step press */
  rawSplitStepPressed: boolean;
  /** Predicted time until opponent makes contact when shuttle flies away (s), null otherwise */
  timeToOpponentHitSec?: number | null;
}

export interface FootworkAssistOutput {
  mode: FootworkAssistMode;
  moveX: number;
  moveZ: number;
  splitStepPressed: boolean;
  /** 1.0 for manual Q/Shift, 0.5 for Assisted auto Split-Step */
  splitStepPower: number;
  autoSplitTriggered: boolean;
  autoPositioningActive: boolean;
  autoRecoveryActive: boolean;
  magnetismActive: boolean;
  showVisuals: boolean;
  prediction: LookaheadPrediction | null;
  reachZone: ReachZone | null;
  distToOptimalM: number | null;
  baseRecoveryPos: Vec3;
  /** 0..1 contraction progress across the 220 ms pre-hit Split-Step timing window, else null */
  splitCueProgress: number | null;
  /** Doubles ownership indicator: 'mine', 'partner', or null in singles / dead ball */
  doublesOwnership: 'mine' | 'partner' | null;
  doublesFormation: DoublesFormation | null;
}

export class FootworkAssistEngine {
  private mode: FootworkAssistMode;
  private autoSplitEnabled: boolean;

  private cachedSide: number | null = null;
  private cachedPos: Vec3 | null = null;
  private cachedVel: Vec3 | null = null;
  private cachedResult: LookaheadPrediction | null = null;

  private smoothedOptimalPos: Vec3 | null = null;
  private smoothedBasePos: Vec3 | null = null;
  private assistPhaseState: 'chase' | 'recover' = 'recover';
  private chaseSettled = false;
  private recoverySettled = false;

  private autoSplitUsedForCue = false;

  constructor(initialMode: FootworkAssistMode = 'standard', autoSplitEnabled = true) {
    this.mode = initialMode;
    this.autoSplitEnabled = autoSplitEnabled;
  }

  public setMode(mode: FootworkAssistMode): void {
    this.mode = mode;
  }

  public getMode(): FootworkAssistMode {
    return this.mode;
  }

  public cycleMode(): FootworkAssistMode {
    this.mode = cycleFootworkAssistMode(this.mode);
    return this.mode;
  }

  public setAutoSplitEnabled(enabled: boolean): void {
    this.autoSplitEnabled = enabled;
  }

  public isAutoSplitEnabled(): boolean {
    return this.autoSplitEnabled;
  }

  public resetRally(): void {
    this.cachedResult = null;
    this.cachedPos = null;
    this.cachedVel = null;
    this.smoothedOptimalPos = null;
    this.smoothedBasePos = null;
    this.assistPhaseState = 'recover';
    this.chaseSettled = false;
    this.recoverySettled = false;
    this.autoSplitUsedForCue = false;
  }

  private getPrediction(
    shuttle: ShuttleState,
    side: PlayerState['side'],
    simOptions?: ShuttleSimOptions,
  ): LookaheadPrediction {
    if (
      this.cachedResult &&
      this.cachedSide === side &&
      this.cachedPos &&
      this.cachedVel &&
      Math.abs(shuttle.position.x - this.cachedPos.x) < 0.04 &&
      Math.abs(shuttle.position.y - this.cachedPos.y) < 0.04 &&
      Math.abs(shuttle.position.z - this.cachedPos.z) < 0.04 &&
      Math.abs(shuttle.velocity.x - this.cachedVel.x) < 0.25 &&
      Math.abs(shuttle.velocity.y - this.cachedVel.y) < 0.25 &&
      Math.abs(shuttle.velocity.z - this.cachedVel.z) < 0.25
    ) {
      return this.cachedResult;
    }

    const res = predictShuttleLookahead(shuttle, side, simOptions);
    this.cachedSide = side;
    this.cachedPos = { ...shuttle.position };
    this.cachedVel = { ...shuttle.velocity };
    this.cachedResult = res;
    return res;
  }

  private lowPassVec3(prev: Vec3 | null, target: Vec3, dtSec: number): Vec3 {
    if (!prev) {
      return { ...target };
    }
    const alpha = 1 - Math.exp(-Math.max(1 / 240, Math.min(0.1, dtSec)) / TARGET_LPF_TAU_SEC);
    return {
      x: prev.x + (target.x - prev.x) * alpha,
      y: prev.y + (target.y - prev.y) * alpha,
      z: prev.z + (target.z - prev.z) * alpha,
    };
  }

  public evaluate(ctx: FootworkAssistContext): FootworkAssistOutput {
    const preset = FOOTWORK_ASSIST_PRESETS[this.mode];
    const dtSec = ctx.dtSec ?? 1 / 60;

    // Clamp & normalize raw player input first
    let moveX = clamp(ctx.rawMoveX, -1, 1);
    let moveZ = clamp(ctx.rawMoveZ, -1, 1);
    const rawMag = Math.hypot(moveX, moveZ);
    if (rawMag > 1) {
      moveX /= rawMag;
      moveZ /= rawMag;
    }
    const clampedMag = Math.min(1, rawMag);
    const hasHumanMoveInput = clampedMag > 0.05;

    const partnerPlayer: PlayerState | null =
      ctx.partnerState ??
      (ctx.partnerPos
        ? {
            ...ctx.player,
            id: ctx.player.id === 'playerA1' ? 'playerA2' : ctx.player.id === 'playerB1' ? 'playerB2' : 'playerA1',
            position: ctx.partnerPos,
          }
        : null);

    // Hysteresis between 'chase' and 'recover' states (0.25 m spatial / velocity margin near net)
    const vzTowardMe = ctx.shuttle.velocity.z * ctx.player.side;
    const zInMyHalf = ctx.shuttle.position.z * ctx.player.side;
    if (this.assistPhaseState === 'recover') {
      const enterChase =
        ctx.isRallyActive &&
        !ctx.shuttle.isGrounded &&
        !ctx.myTeamHitLast &&
        (vzTowardMe > 0.45 || zInMyHalf > HYSTERESIS_BAND_M);
      if (enterChase) {
        this.assistPhaseState = 'chase';
        this.chaseSettled = false;
        this.recoverySettled = false;
      }
    } else {
      const exitToRecover =
        !ctx.isRallyActive ||
        ctx.shuttle.isGrounded ||
        ctx.myTeamHitLast ||
        (vzTowardMe < -0.25 && zInMyHalf < -HYSTERESIS_BAND_M);
      if (exitToRecover) {
        this.assistPhaseState = 'recover';
        this.chaseSettled = false;
        this.smoothedOptimalPos = null;
      }
    }

    const needPred =
      (preset.showVisuals || (ctx.matchMode === 'doubles' && partnerPlayer !== null)) &&
      this.assistPhaseState === 'chase';
    const rawPrediction = needPred
      ? this.getPrediction(ctx.shuttle, ctx.player.side, ctx.simOptions)
      : null;

    let doublesOwnership: 'mine' | 'partner' | null = null;
    let doublesFormation: DoublesFormation | null = null;
    if (ctx.matchMode === 'doubles' && partnerPlayer && ctx.isRallyActive && !ctx.shuttle.isGrounded) {
      if (!ctx.myTeamHitLast) {
        const ownershipTarget =
          rawPrediction && rawPrediction.isIncoming ? rawPrediction.optimalHitPos : ctx.shuttle.position;
        const ownership = arbitrateDoublesShotOwnership({
          me: ctx.player,
          partner: partnerPlayer,
          shuttleTarget: ownershipTarget,
          isServeFlight: Boolean(ctx.isServeFlight),
          activeReceiverSlot: ctx.activeReceiverSlot ?? (ctx.player.id as PlayerSlotId),
          partnerIsHuman: Boolean(ctx.partnerIsHuman),
          meIsHuman: true,
        });
        doublesOwnership = ownership.meClaims ? 'mine' : 'partner';
        if (doublesOwnership === 'partner') {
          this.assistPhaseState = 'recover';
          this.smoothedOptimalPos = null;
        }
      }
    }

    let rawBasePos: Vec3;
    if (ctx.matchMode === 'doubles' && partnerPlayer) {
      const cover = computeDoublesPartnerTarget(
        ctx.player,
        partnerPlayer,
        ctx.shuttle,
        ctx.myTeamHitLast,
        Boolean(ctx.lastTeamShotWasHighDefense),
      );
      rawBasePos = cover.target;
      doublesFormation = cover.formation;
    } else {
      rawBasePos = computeDynamicBasePosition(
        ctx.lastOurShotTarget,
        ctx.player.side,
        ctx.matchMode,
        ctx.partnerPos,
      );
    }
    // M8.1: Clamp recovery target Z >= 0.48 m from net so footwork assist never causes net touch
    const safeBaseZ =
      ctx.player.side === -1
        ? Math.min(-PLAYER_NET_CLEARANCE_M, rawBasePos.z)
        : Math.max(PLAYER_NET_CLEARANCE_M, rawBasePos.z);
    this.smoothedBasePos = this.lowPassVec3(
      this.smoothedBasePos,
      { ...rawBasePos, z: safeBaseZ },
      dtSec,
    );
    const baseRecoveryPos = this.smoothedBasePos;

    let prediction: LookaheadPrediction | null = null;
    if (
      preset.showVisuals &&
      doublesOwnership !== 'partner' &&
      rawPrediction &&
      rawPrediction.isIncoming
    ) {
      const safeOptZ =
        ctx.player.side === -1
          ? Math.min(-PLAYER_NET_CLEARANCE_M, rawPrediction.optimalHitPos.z)
          : Math.max(PLAYER_NET_CLEARANCE_M, rawPrediction.optimalHitPos.z);
      this.smoothedOptimalPos = this.lowPassVec3(
        this.smoothedOptimalPos,
        { ...rawPrediction.optimalHitPos, z: safeOptZ },
        dtSec,
      );
      const clampedSmoothedZ =
        ctx.player.side === -1
          ? Math.min(-PLAYER_NET_CLEARANCE_M, this.smoothedOptimalPos.z)
          : Math.max(PLAYER_NET_CLEARANCE_M, this.smoothedOptimalPos.z);
      prediction = {
        ...rawPrediction,
        optimalHitPos: { ...this.smoothedOptimalPos, z: clampedSmoothedZ },
      };
    }

    let reachZone: ReachZone | null = null;
    let distToOptimalM: number | null = null;
    if (prediction && prediction.isIncoming) {
      const dx = prediction.optimalHitPos.x - ctx.player.position.x;
      const dz = prediction.optimalHitPos.z - ctx.player.position.z;
      const dist = Math.hypot(dx, dz);
      distToOptimalM = dist;
      if (dist <= NORMAL_REACH) {
        reachZone = 'sweet';
      } else if (dist <= LUNGE_REACH) {
        reachZone = 'stretch';
      } else {
        reachZone = 'extreme';
      }
    }

    // 1. Soft Steering Magnetism with Anti-Oscillation Deadzone (< 0.16 m) & smoothstep ramp (0.16..0.75 m)
    let magnetismActive = false;
    if (
      preset.magnetWeight > 0 &&
      hasHumanMoveInput &&
      prediction &&
      prediction.isIncoming &&
      distToOptimalM !== null &&
      distToOptimalM > ARRIVAL_DEADZONE_M &&
      distToOptimalM <= preset.magnetRadius
    ) {
      const toOptX = (prediction.optimalHitPos.x - ctx.player.position.x) / distToOptimalM;
      const toOptZ = (prediction.optimalHitPos.z - ctx.player.position.z) / distToOptimalM;
      const rawDirX = moveX / Math.max(clampedMag, 1e-6);
      const rawDirZ = moveZ / Math.max(clampedMag, 1e-6);

      if (rawDirX * toOptX + rawDirZ * toOptZ > 0.05) {
        const innerFade = smoothstep(ARRIVAL_DEADZONE_M, SMOOTH_DECEL_OUTER_M, distToOptimalM);
        const outerFade = 1 - smoothstep(Math.max(ARRIVAL_DEADZONE_M + 0.1, preset.magnetRadius - 0.25), preset.magnetRadius, distToOptimalM);
        const w = preset.magnetWeight * innerFade * outerFade;
        if (w > 1e-3) {
          const bx = rawDirX * (1 - w) + toOptX * w;
          const bz = rawDirZ * (1 - w) + toOptZ * w;
          const bMag = Math.hypot(bx, bz);
          if (bMag > 1e-6) {
            moveX = (bx / bMag) * clampedMag;
            moveZ = (bz / bMag) * clampedMag;
            magnetismActive = true;
          }
        }
      }
    }

    // 2. Full-Auto Positioning & Anti-Oscillation Dynamic Base Recovery:
    //    - Incoming ball: automatically navigates player to predicted optimalHitPos (standard/assisted)
    //    - Post-hit / partner turn: automatically recovers to base/cover position
    //    - 0.16 m arrival deadzone + 0.25 m hysteresis + smoothstep braking -> zero oscillation
    //    - Instant zero-delay cancellation when human presses WASD or drags virtual joystick
    let autoPositioningActive = false;
    let autoRecoveryActive = false;
    if (hasHumanMoveInput) {
      this.chaseSettled = false;
      this.recoverySettled = false;
    } else if (
      preset.autoPositioning &&
      ctx.isRallyActive &&
      this.assistPhaseState === 'chase' &&
      doublesOwnership !== 'partner' &&
      prediction &&
      prediction.isIncoming &&
      !ctx.player.isAirborne &&
      ctx.player.recoveryRemaining === 0
    ) {
      const tx = prediction.optimalHitPos.x - ctx.player.position.x;
      const tz = prediction.optimalHitPos.z - ctx.player.position.z;
      const tDist = Math.hypot(tx, tz);

      if (tDist < ARRIVAL_DEADZONE_M) {
        this.chaseSettled = true;
      } else if (this.chaseSettled && tDist >= ARRIVAL_DEADZONE_M + HYSTERESIS_BAND_M) {
        this.chaseSettled = false;
      }

      if (!this.chaseSettled && tDist >= ARRIVAL_DEADZONE_M) {
        const dirX = tx / tDist;
        const dirZ = tz / tDist;
        const radialVel = ctx.player.velocity.x * dirX + ctx.player.velocity.z * dirZ;
        const stoppingDist =
          radialVel > 0 ? (radialVel * radialVel) / (2 * GROUND_BRAKE_DECEL) : 0;

        if (tDist > stoppingDist + ARRIVAL_DEADZONE_M * 0.5) {
          const decelFactor = smoothstep(ARRIVAL_DEADZONE_M, SMOOTH_DECEL_OUTER_M, tDist);
          const throttle = clamp(0.24 + 0.76 * decelFactor, 0, 1.0);
          moveX = dirX * throttle;
          moveZ = dirZ * throttle;
          autoPositioningActive = true;
        } else {
          moveX = 0;
          moveZ = 0;
          autoPositioningActive = false;
        }
      }
    } else if (
      preset.autoRecovery &&
      ctx.isRallyActive &&
      (this.assistPhaseState === 'recover' || doublesOwnership === 'partner') &&
      !ctx.player.isAirborne &&
      ctx.player.recoveryRemaining === 0
    ) {
      const rx = baseRecoveryPos.x - ctx.player.position.x;
      const rz = baseRecoveryPos.z - ctx.player.position.z;
      const rDist = Math.hypot(rx, rz);

      if (rDist < ARRIVAL_DEADZONE_M) {
        this.recoverySettled = true;
      } else if (this.recoverySettled && rDist >= ARRIVAL_DEADZONE_M + HYSTERESIS_BAND_M) {
        this.recoverySettled = false;
      }

      if (!this.recoverySettled && rDist >= ARRIVAL_DEADZONE_M) {
        const dirX = rx / rDist;
        const dirZ = rz / rDist;
        const radialVel = ctx.player.velocity.x * dirX + ctx.player.velocity.z * dirZ;
        const stoppingDist =
          radialVel > 0 ? (radialVel * radialVel) / (2 * GROUND_BRAKE_DECEL) : 0;

        // Coast cleanly via ground friction if current momentum already carries into the deadzone
        if (rDist > stoppingDist + ARRIVAL_DEADZONE_M * 0.5) {
          const decelFactor = smoothstep(ARRIVAL_DEADZONE_M, SMOOTH_DECEL_OUTER_M, rDist);
          const throttle = clamp(0.18 + 0.54 * decelFactor, 0, 0.72);
          moveX = dirX * throttle;
          moveZ = dirZ * throttle;
          autoRecoveryActive = true;
        } else {
          // Braking into arrival pocket: output strict zero to eliminate overshoot & bounce
          moveX = 0;
          moveZ = 0;
          autoRecoveryActive = false;
        }
      }
    }

    // 3. Split-Step 220 ms Timing Cue & Optional 50% Auto Split-Step in Assisted Mode
    let splitCueProgress: number | null = null;
    let splitStepPressed = ctx.rawSplitStepPressed;
    let splitStepPower = 1.0;
    let autoSplitTriggered = false;

    const tOpp = ctx.timeToOpponentHitSec;
    if (
      preset.showVisuals &&
      ctx.isRallyActive &&
      ctx.myTeamHitLast &&
      tOpp !== null &&
      tOpp !== undefined &&
      tOpp <= 0.22 &&
      tOpp >= -0.08
    ) {
      splitCueProgress = clamp((0.22 - tOpp) / 0.22, 0, 1);
      if (
        preset.autoSplitAllowed &&
        this.autoSplitEnabled &&
        !splitStepPressed &&
        !this.autoSplitUsedForCue &&
        tOpp <= 0.06 &&
        tOpp >= -0.05 &&
        !ctx.player.isAirborne &&
        ctx.player.recoveryRemaining === 0
      ) {
        splitStepPressed = true;
        splitStepPower = 0.5;
        autoSplitTriggered = true;
        this.autoSplitUsedForCue = true;
      }
    } else if (tOpp === null || tOpp === undefined || tOpp > 0.28 || !ctx.myTeamHitLast) {
      this.autoSplitUsedForCue = false;
    }

    // Final safety normalization guarantee: |(moveX, moveZ)| <= 1.0
    const finalMag = Math.hypot(moveX, moveZ);
    if (finalMag > 1) {
      moveX /= finalMag;
      moveZ /= finalMag;
    }

    return {
      mode: this.mode,
      moveX,
      moveZ,
      splitStepPressed,
      splitStepPower,
      autoSplitTriggered,
      autoPositioningActive,
      autoRecoveryActive,
      magnetismActive,
      showVisuals: preset.showVisuals,
      prediction,
      reachZone,
      distToOptimalM,
      baseRecoveryPos,
      splitCueProgress,
      doublesOwnership,
      doublesFormation,
    };
  }
}
