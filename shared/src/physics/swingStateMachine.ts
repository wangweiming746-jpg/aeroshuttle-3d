import type { ShotIntent } from './racketHit.js';
import type { TacticalShotCategory } from './contextualShot.js';
import type { Vec3 } from './types.js';

export const SWING_WINDUP_SEC = 0.045;
export const SWING_ACTIVE_HIT_SEC = 0.11;
export const SWING_RECOVERY_HIT_SEC = 0.36;
export const SWING_RECOVERY_WHIFF_SEC = 0.54;
export const SWING_PREINPUT_WINDOW_SEC = 0.1;
export const SWING_WHIFF_STAMINA_COST = 5;
export const SERVER_MIN_SWING_INTERVAL_SEC = 0.35;

export type SwingPhase = 'IDLE' | 'WINDUP' | 'ACTIVE_HIT' | 'RECOVERY';

export interface SwingPayload {
  intent: ShotIntent;
  category?: TacticalShotCategory;
  chargeLevel: number;
  isHoldRelease: boolean;
  holdDurationSec: number;
  sliceVelocity: Vec3;
  inputDeviceMode: 'DESKTOP' | 'TOUCH';
}

export interface SwingLockContext {
  phase: string;
  isHumanServer: boolean;
  myTeamHitLast: boolean;
  isShuttleGrounded: boolean;
}

export interface SwingState {
  phase: SwingPhase;
  phaseRemainingSec: number;
  phaseDurationSec: number;
  hitConnected: boolean;
  isWhiffRecovery: boolean;
  activePayload: SwingPayload | null;
  bufferedInput: SwingPayload | null;
  totalSwingsTriggered: number;
  totalWhiffs: number;
}

export interface SwingStepResult {
  state: SwingState;
  enteredActiveHit: boolean;
  enteredRecovery: boolean;
  whiffed: boolean;
  consumedBufferedSwing: boolean;
}

export interface SwingCooldownProgress {
  active: boolean;
  remainingRatio: number;
  isWhiff: boolean;
  phase: SwingPhase;
}

export function createSwingState(): SwingState {
  return {
    phase: 'IDLE',
    phaseRemainingSec: 0,
    phaseDurationSec: 0,
    hitConnected: false,
    isWhiffRecovery: false,
    activePayload: null,
    bufferedInput: null,
    totalSwingsTriggered: 0,
    totalWhiffs: 0,
  };
}

export function resetSwingState(state?: SwingState): SwingState {
  return {
    phase: 'IDLE',
    phaseRemainingSec: 0,
    phaseDurationSec: 0,
    hitConnected: false,
    isWhiffRecovery: false,
    activePayload: null,
    bufferedInput: null,
    totalSwingsTriggered: state?.totalSwingsTriggered ?? 0,
    totalWhiffs: state?.totalWhiffs ?? 0,
  };
}

/**
 * Returns true when player swing & charge inputs must be locked:
 *  - Dead-ball / intermission / Hawk-Eye / opponent serve wait
 *  - Active rally where our team just struck the shuttle and it is flying away toward opponent court
 */
export function isSwingLocked(ctx: SwingLockContext): boolean {
  if (ctx.phase === 'SERVE_READY') {
    return !ctx.isHumanServer;
  }
  if (ctx.phase !== 'IN_RALLY') {
    return true;
  }
  if (ctx.myTeamHitLast && !ctx.isShuttleGrounded) {
    return true;
  }
  return false;
}

export function canStartCharge(state: SwingState, ctx: SwingLockContext): boolean {
  if (isSwingLocked(ctx)) {
    return false;
  }
  if (state.phase === 'IDLE') {
    return true;
  }
  // Only allow pre-input charge in the final 100 ms of RECOVERY
  return (
    state.phase === 'RECOVERY' &&
    state.phaseRemainingSec <= SWING_PREINPUT_WINDOW_SEC &&
    state.bufferedInput === null
  );
}

/**
 * Request a swing transition. Rejects repeated clicks before the current cycle finishes,
 * except a single buffered pre-input accepted during the final 100 ms of RECOVERY.
 */
export function requestSwing(
  state: SwingState,
  payload: SwingPayload,
  ctx: SwingLockContext,
): { state: SwingState; accepted: boolean; buffered: boolean } {
  if (isSwingLocked(ctx)) {
    return { state, accepted: false, buffered: false };
  }

  if (state.phase === 'IDLE') {
    return {
      accepted: true,
      buffered: false,
      state: {
        ...state,
        phase: 'WINDUP',
        phaseRemainingSec: SWING_WINDUP_SEC,
        phaseDurationSec: SWING_WINDUP_SEC,
        hitConnected: false,
        isWhiffRecovery: false,
        activePayload: payload,
        bufferedInput: null,
        totalSwingsTriggered: state.totalSwingsTriggered + 1,
      },
    };
  }

  if (
    state.phase === 'RECOVERY' &&
    state.phaseRemainingSec <= SWING_PREINPUT_WINDOW_SEC &&
    state.bufferedInput === null
  ) {
    return {
      accepted: false,
      buffered: true,
      state: {
        ...state,
        bufferedInput: payload,
      },
    };
  }

  return { state, accepted: false, buffered: false };
}

/**
 * Called immediately when ACTIVE_HIT makes valid racket-shuttle contact.
 * Transitions to normal 360 ms RECOVERY (skipping the 540 ms whiff penalty).
 */
export function notifySwingHitConnected(state: SwingState): SwingState {
  if (state.phase !== 'ACTIVE_HIT' && state.phase !== 'WINDUP') {
    return state;
  }
  return {
    ...state,
    phase: 'RECOVERY',
    phaseRemainingSec: SWING_RECOVERY_HIT_SEC,
    phaseDurationSec: SWING_RECOVERY_HIT_SEC,
    hitConnected: true,
    isWhiffRecovery: false,
    activePayload: null,
  };
}

/**
 * Advance the deterministic non-interruptible swing state machine by dtSec.
 */
export function stepSwingState(
  state: SwingState,
  dtSec: number,
  ctx: SwingLockContext,
): SwingStepResult {
  const safeDt = Math.max(0, dtSec);
  if (state.phase === 'IDLE' || safeDt <= 0) {
    return {
      state,
      enteredActiveHit: false,
      enteredRecovery: false,
      whiffed: false,
      consumedBufferedSwing: false,
    };
  }

  let phase: SwingPhase = state.phase;
  let remaining = state.phaseRemainingSec - safeDt;
  let duration = state.phaseDurationSec;
  let hitConnected = state.hitConnected;
  let isWhiffRecovery = state.isWhiffRecovery;
  let activePayload = state.activePayload;
  let bufferedInput = state.bufferedInput;
  let totalSwingsTriggered = state.totalSwingsTriggered;
  let totalWhiffs = state.totalWhiffs;

  let enteredActiveHit = false;
  let enteredRecovery = false;
  let whiffed = false;
  let consumedBufferedSwing = false;

  // Handle transitions cleanly even if a larger dt spans a phase boundary
  let guard = 0;
  while (remaining <= 1e-9 && phase !== 'IDLE' && guard < 4) {
    guard += 1;
    const overflow = -remaining;
    if (phase === 'WINDUP') {
      phase = 'ACTIVE_HIT';
      duration = SWING_ACTIVE_HIT_SEC;
      remaining = SWING_ACTIVE_HIT_SEC - overflow;
      enteredActiveHit = true;
    } else if (phase === 'ACTIVE_HIT') {
      const missed = !hitConnected;
      phase = 'RECOVERY';
      isWhiffRecovery = missed;
      duration = missed ? SWING_RECOVERY_WHIFF_SEC : SWING_RECOVERY_HIT_SEC;
      remaining = duration - overflow;
      activePayload = null;
      enteredRecovery = true;
      if (missed) {
        whiffed = true;
        totalWhiffs += 1;
      }
    } else if (phase === 'RECOVERY') {
      if (bufferedInput && !isSwingLocked(ctx)) {
        const nextPayload = bufferedInput;
        bufferedInput = null;
        phase = 'WINDUP';
        duration = SWING_WINDUP_SEC;
        remaining = SWING_WINDUP_SEC - overflow;
        hitConnected = false;
        isWhiffRecovery = false;
        activePayload = nextPayload;
        totalSwingsTriggered += 1;
        consumedBufferedSwing = true;
      } else {
        phase = 'IDLE';
        duration = 0;
        remaining = 0;
        hitConnected = false;
        isWhiffRecovery = false;
        activePayload = null;
        bufferedInput = null;
      }
    }
  }

  return {
    state: {
      phase,
      phaseRemainingSec: Math.max(0, remaining),
      phaseDurationSec: duration,
      hitConnected,
      isWhiffRecovery,
      activePayload,
      bufferedInput,
      totalSwingsTriggered,
      totalWhiffs,
    },
    enteredActiveHit,
    enteredRecovery,
    whiffed,
    consumedBufferedSwing,
  };
}

export function getSwingCooldownProgress(state: SwingState): SwingCooldownProgress {
  if (state.phase === 'IDLE' || state.phaseDurationSec <= 0) {
    return {
      active: false,
      remainingRatio: 0,
      isWhiff: false,
      phase: 'IDLE',
    };
  }
  const totalLockWindow =
    state.phase === 'RECOVERY'
      ? state.phaseDurationSec
      : state.phase === 'ACTIVE_HIT'
        ? SWING_ACTIVE_HIT_SEC + SWING_RECOVERY_HIT_SEC
        : SWING_WINDUP_SEC + SWING_ACTIVE_HIT_SEC + SWING_RECOVERY_HIT_SEC;
  const remainingTotal =
    state.phase === 'RECOVERY'
      ? state.phaseRemainingSec
      : state.phase === 'ACTIVE_HIT'
        ? state.phaseRemainingSec + SWING_RECOVERY_HIT_SEC
        : state.phaseRemainingSec + SWING_ACTIVE_HIT_SEC + SWING_RECOVERY_HIT_SEC;

  return {
    active: true,
    remainingRatio: Math.max(0, Math.min(1, remainingTotal / Math.max(0.05, totalLockWindow))),
    isWhiff: state.phase === 'RECOVERY' && state.isWhiffRecovery,
    phase: state.phase,
  };
}
