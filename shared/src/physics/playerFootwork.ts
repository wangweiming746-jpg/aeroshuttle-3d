import type { CourtSide } from '../rules/courtGeometry.js';
import { FIXED_DT, GRAVITY_MAGNITUDE } from './constants.js';
import type { Vec3 } from './types.js';
import { clone } from './vec3.js';

export type FootworkAction = 'normal' | 'split_step' | 'lunge' | 'dive' | 'jump';

/** M8.1: Hard player net clearance boundary (0.48 m) to prevent frequent net touch faults. */
export const PLAYER_NET_CLEARANCE_M = 0.48;

export type SplitStepStatus = 'none' | 'hop' | 'boost' | 'missed';

export interface PlayerMoveInput {
  /** Normalized lateral move input (-1..1, world X) */
  moveX: number;
  /** Normalized depth move input (-1..1, world Z) */
  moveZ: number;
  /** Rising edge or pressed state for Split-Step trigger */
  splitStepPressed: boolean;
  /** Optional Split-Step burst factor (0.25..1.0; manual Q/Shift = 1.0, auto-split = 0.5) */
  splitStepPower?: number;
  /** Trigger directional Lunge */
  lungePressed: boolean;
  /** Trigger directional Dive */
  divePressed: boolean;
  /** Trigger Jump (for Jump Smash) */
  jumpPressed: boolean;
  /** Dead-ball between rallies -> rapid burst stamina recovery */
  isDeadBall?: boolean;
  /** Simulation time of opponent's most recent shot for Split-Step timing evaluation */
  opponentLastHitTime?: number;
  /** Optional racket stamina cost multiplier (default 1.0) */
  staminaCostMult?: number;
  /** Optional local time scale for Arcade TIME_FREEZE (default 1.0) */
  timeScale?: number;
}

export interface PlayerState {
  id: string;
  side: CourtSide;
  position: Vec3;
  velocity: Vec3;
  facing: Vec3;
  /** Short-term explosive stamina (0..100) */
  burstStamina: number;
  /** Cumulative whole-match fatigue (0..100) */
  fatigue: number;
  action: FootworkAction;
  splitStepStatus: SplitStepStatus;
  splitStepHopRemaining: number;
  splitStepBoostRemaining: number;
  /** Burst power scaling factor applied to Split-Step speed & accel bonus (0.25..1.0) */
  splitStepBoostStrength?: number;
  /** Transient UI feedback timer for Split-Step status */
  splitStepFeedbackTimer: number;
  recoveryRemaining: number;
  recoveryDuration: number;
  isAirborne: boolean;
  holdChargeTime: number;
  isHoldingSwing: boolean;
  swingCooldown: number;
  swingTimer: number;
  lastSwingOrigin: Vec3;
  lastSwingDir: Vec3;
}

export const SPLIT_STEP_BOOST_DURATION = 0.35; // 350 ms boost window
export const SPLIT_STEP_HOP_DURATION = 0.11;
export const SPLIT_STEP_TIMING_BEFORE = 0.14;
export const SPLIT_STEP_TIMING_AFTER = 0.38;
export const LUNGE_RECOVERY_SEC = 0.32;
export const DIVE_RECOVERY_SEC = 0.65;

export const NORMAL_REACH = 1.25;
export const LUNGE_REACH = 2.05;
export const DIVE_REACH = 2.7;

const BASE_MAX_SPEED = 5.6;
const BASE_ACCEL = 22.0;
const GROUND_BRAKE = 14.0;
const SPLIT_ACCEL_MULT = 1.65;
const SPLIT_SPEED_MULT = 1.3;
const JUMP_BASE_VY = 3.65;

export function createPlayerState(
  id: string,
  side: CourtSide,
  startPos?: Vec3,
): PlayerState {
  const defaultZ = side === -1 ? -3.6 : 3.6;
  return {
    id,
    side,
    position: startPos ? clone(startPos) : { x: 0, y: 0, z: defaultZ },
    velocity: { x: 0, y: 0, z: 0 },
    facing: { x: 0, y: 0, z: -side },
    burstStamina: 100,
    fatigue: 0,
    action: 'normal',
    splitStepStatus: 'none',
    splitStepHopRemaining: 0,
    splitStepBoostRemaining: 0,
    splitStepBoostStrength: 1,
    splitStepFeedbackTimer: 0,
    recoveryRemaining: 0,
    recoveryDuration: 0,
    isAirborne: false,
    holdChargeTime: 0,
    isHoldingSwing: false,
    swingCooldown: 0,
    swingTimer: 0,
    lastSwingOrigin: startPos ? clone(startPos) : { x: 0, y: 1.5, z: defaultZ },
    lastSwingDir: { x: 0, y: 0, z: -side },
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Advance biomechanical player footwork, Split-Step timing, Lunge/Dive recovery,
 * Jump Smash vertical dynamics, and dual-layer stamina over dt (240 Hz).
 */
export function stepPlayerFootwork(
  player: PlayerState,
  input: PlayerMoveInput,
  simTime: number,
  dt: number = FIXED_DT,
): PlayerState {
  const safeTimeScale =
    input.timeScale !== undefined && Number.isFinite(input.timeScale)
      ? clamp(input.timeScale, 0.25, 1.0)
      : 1.0;
  const effDt = dt * safeTimeScale;
  const staminaMult =
    input.staminaCostMult !== undefined && Number.isFinite(input.staminaCostMult)
      ? clamp(input.staminaCostMult, 0.7, 1.4)
      : 1.0;

  const next: PlayerState = {
    ...player,
    position: clone(player.position),
    velocity: clone(player.velocity),
    facing: clone(player.facing),
    lastSwingOrigin: clone(player.lastSwingOrigin),
    lastSwingDir: clone(player.lastSwingDir),
  };

  // Update timers
  if (next.swingCooldown > 0) {
    next.swingCooldown = Math.max(0, next.swingCooldown - effDt);
  }
  if (next.swingTimer > 0) {
    next.swingTimer = Math.max(0, next.swingTimer - effDt);
  }
  if (next.splitStepFeedbackTimer > 0) {
    next.splitStepFeedbackTimer = Math.max(0, next.splitStepFeedbackTimer - effDt);
    if (next.splitStepFeedbackTimer === 0 && next.splitStepBoostRemaining === 0 && next.splitStepHopRemaining === 0) {
      next.splitStepStatus = 'none';
    }
  }

  // Normalize move direction
  let dirX = clamp(input.moveX, -1, 1);
  let dirZ = clamp(input.moveZ, -1, 1);
  const mag = Math.hypot(dirX, dirZ);
  if (mag > 1) {
    dirX /= mag;
    dirZ /= mag;
  }
  const hasMoveInput = mag > 0.08;

  // Tick recovery frames
  if (next.recoveryRemaining > 0) {
    next.recoveryRemaining = Math.max(0, next.recoveryRemaining - effDt);
    if (next.recoveryRemaining === 0 && !next.isAirborne) {
      next.action = 'normal';
      next.recoveryDuration = 0;
    }
  }

  // Tick Split-Step boost window
  if (next.splitStepBoostRemaining > 0) {
    next.splitStepBoostRemaining = Math.max(0, next.splitStepBoostRemaining - effDt);
    if (next.splitStepBoostRemaining === 0 && next.splitStepStatus === 'boost') {
      next.splitStepStatus = 'none';
    }
  }

  // Trigger Split-Step on ground when not recovering
  const requestedSplitPower = clamp(input.splitStepPower ?? 1.0, 0.25, 1.0);
  if (input.splitStepPressed) {
    if (
      !next.isAirborne &&
      next.splitStepHopRemaining === 0 &&
      next.recoveryRemaining === 0 &&
      next.burstStamina >= 4
    ) {
      next.action = 'split_step';
      next.splitStepStatus = 'hop';
      next.splitStepHopRemaining = SPLIT_STEP_HOP_DURATION;
      next.splitStepBoostStrength = requestedSplitPower;
      next.splitStepFeedbackTimer = 0.65;
      next.velocity.y = 0.95; // brief micro-hop
      next.isAirborne = true;
      next.burstStamina = Math.max(0, next.burstStamina - (requestedSplitPower < 0.8 ? 3.5 : 6) * staminaMult);
      next.fatigue = Math.min(100, next.fatigue + 0.15);
    } else if (
      requestedSplitPower > (next.splitStepBoostStrength ?? 1.0) + 0.05 &&
      (next.splitStepHopRemaining > 0 || next.splitStepBoostRemaining > 0)
    ) {
      // Allow a precise manual Q/Shift press to upgrade an active 50% auto Split-Step to 100%
      next.splitStepBoostStrength = requestedSplitPower;
      if (next.splitStepBoostRemaining > 0) {
        next.splitStepBoostRemaining = SPLIT_STEP_BOOST_DURATION;
      }
      next.splitStepFeedbackTimer = Math.max(next.splitStepFeedbackTimer, 0.85);
    }
  }

  // Resolve Split-Step hop landing
  if (next.splitStepHopRemaining > 0) {
    next.splitStepHopRemaining = Math.max(0, next.splitStepHopRemaining - effDt);
    if (next.splitStepHopRemaining === 0) {
      let timedWell = true;
      if (input.opponentLastHitTime !== undefined) {
        const delta = simTime - input.opponentLastHitTime;
        timedWell = delta >= -SPLIT_STEP_TIMING_BEFORE && delta <= SPLIT_STEP_TIMING_AFTER;
      }
      if (timedWell) {
        next.splitStepStatus = 'boost';
        next.splitStepBoostRemaining = SPLIT_STEP_BOOST_DURATION;
        next.splitStepFeedbackTimer = 0.85;
        next.action = 'normal';
      } else {
        next.splitStepStatus = 'missed';
        next.splitStepFeedbackTimer = 0.75;
        next.recoveryRemaining = 0.16;
        next.recoveryDuration = 0.16;
      }
    }
  }

  // Trigger Lunge or Dive when grounded & not already locked in recovery
  if (!next.isAirborne && next.recoveryRemaining === 0) {
    const burstDirX = hasMoveInput ? dirX : 0;
    const burstDirZ = hasMoveInput ? dirZ : -next.side;

    if (input.divePressed && next.burstStamina >= 15) {
      const diveSpeed = 8.4 * (1 - next.fatigue * 0.002);
      next.velocity.x = burstDirX * diveSpeed;
      next.velocity.z = burstDirZ * diveSpeed;
      next.velocity.y = 1.65;
      next.isAirborne = true;
      next.action = 'dive';
      next.recoveryRemaining = DIVE_RECOVERY_SEC;
      next.recoveryDuration = DIVE_RECOVERY_SEC;
      next.burstStamina = Math.max(0, next.burstStamina - 30 * staminaMult);
      next.fatigue = Math.min(100, next.fatigue + 1.8);
    } else if (input.lungePressed && hasMoveInput && next.burstStamina >= 10) {
      const lungeSpeed = 6.8 * (1 - next.fatigue * 0.002);
      next.velocity.x = burstDirX * lungeSpeed;
      next.velocity.z = burstDirZ * lungeSpeed;
      next.action = 'lunge';
      next.recoveryRemaining = LUNGE_RECOVERY_SEC;
      next.recoveryDuration = LUNGE_RECOVERY_SEC;
      next.burstStamina = Math.max(0, next.burstStamina - 18 * staminaMult);
      next.fatigue = Math.min(100, next.fatigue + 0.9);
    } else if (input.jumpPressed && next.burstStamina >= 12) {
      const staminaFactor = 0.72 + 0.28 * (next.burstStamina / 100);
      const fatigueFactor = 1 - next.fatigue * 0.0025;
      next.velocity.y = JUMP_BASE_VY * staminaFactor * fatigueFactor;
      next.isAirborne = true;
      next.action = 'jump';
      next.burstStamina = Math.max(0, next.burstStamina - 22 * staminaMult);
      next.fatigue = Math.min(100, next.fatigue + 1.2);
    }
  }

  // Horizontal movement acceleration & inertia
  const fatigueSpeedMult = 1 - next.fatigue * 0.0022;
  const lowStaminaMult = next.burstStamina < 20 ? 0.75 + 0.25 * (next.burstStamina / 20) : 1;
  const splitActive = next.splitStepBoostRemaining > 0;
  const inRecovery = next.recoveryRemaining > 0;

  let maxSpeed = BASE_MAX_SPEED * fatigueSpeedMult * lowStaminaMult;
  let accel = BASE_ACCEL * fatigueSpeedMult;

  if (splitActive) {
    const str = clamp(next.splitStepBoostStrength ?? 1.0, 0.25, 1.0);
    maxSpeed *= 1 + (SPLIT_SPEED_MULT - 1) * str;
    accel *= 1 + (SPLIT_ACCEL_MULT - 1) * str;
  }
  if (inRecovery) {
    maxSpeed *= 0.45;
    accel *= 0.25;
  } else if (next.isAirborne && next.action === 'jump') {
    accel *= 0.25;
  }

  if (hasMoveInput && next.action !== 'dive') {
    const targetVx = dirX * maxSpeed;
    const targetVz = dirZ * maxSpeed;
    const dvx = targetVx - next.velocity.x;
    const dvz = targetVz - next.velocity.z;
    const dvMag = Math.hypot(dvx, dvz);
    const maxStep = accel * effDt;
    if (dvMag <= maxStep) {
      next.velocity.x = targetVx;
      next.velocity.z = targetVz;
    } else if (dvMag > 1e-8) {
      next.velocity.x += (dvx / dvMag) * maxStep;
      next.velocity.z += (dvz / dvMag) * maxStep;
    }
  } else {
    // Ground friction / braking inertia
    const horizSpeed = Math.hypot(next.velocity.x, next.velocity.z);
    const brakeRate = next.action === 'dive' ? 7.5 : GROUND_BRAKE;
    const drop = brakeRate * effDt;
    if (horizSpeed <= drop) {
      next.velocity.x = 0;
      next.velocity.z = 0;
    } else if (horizSpeed > 1e-8) {
      const ratio = (horizSpeed - drop) / horizSpeed;
      next.velocity.x *= ratio;
      next.velocity.z *= ratio;
    }
  }

  // Vertical integration (Jump / Split-Step Hop / Dive)
  if (next.isAirborne || next.position.y > 0) {
    next.position.y += next.velocity.y * effDt;
    next.velocity.y -= GRAVITY_MAGNITUDE * effDt;
    if (next.position.y <= 0) {
      next.position.y = 0;
      next.velocity.y = 0;
      next.isAirborne = false;
      if (next.action === 'jump') {
        next.action = 'normal';
        next.recoveryRemaining = Math.max(next.recoveryRemaining, 0.14);
        next.recoveryDuration = Math.max(next.recoveryDuration, 0.14);
      } else if (next.action === 'split_step') {
        next.action = 'normal';
      }
    }
  }

  // Horizontal integration & half-court boundaries (M8.1: enforce >= 0.48 m net clearance)
  next.position.x = clamp(next.position.x + next.velocity.x * effDt, -3.75, 3.75);
  const minZ = next.side === -1 ? -7.4 : PLAYER_NET_CLEARANCE_M;
  const maxZ = next.side === -1 ? -PLAYER_NET_CLEARANCE_M : 7.4;
  next.position.z = clamp(next.position.z + next.velocity.z * effDt, minZ, maxZ);

  // Dual-layer Stamina update
  const currentHorizSpeed = Math.hypot(next.velocity.x, next.velocity.z);
  const nowInRecovery = next.recoveryRemaining > 0;
  if (input.isDeadBall) {
    next.burstStamina = Math.min(100, next.burstStamina + 48 * effDt);
  } else if (nowInRecovery) {
    // Pause burst stamina regeneration while actively recovering from Lunge / Dive
  } else if (currentHorizSpeed > 4.4) {
    next.burstStamina = Math.max(0, next.burstStamina - 7.0 * staminaMult * effDt);
    next.fatigue = Math.min(100, next.fatigue + 0.35 * effDt);
  } else if (currentHorizSpeed > 1.2) {
    next.burstStamina = Math.min(100, next.burstStamina + 6.0 * effDt);
    next.fatigue = Math.min(100, next.fatigue + 0.12 * effDt);
  } else {
    next.burstStamina = Math.min(100, next.burstStamina + 20.0 * effDt);
  }

  return next;
}
