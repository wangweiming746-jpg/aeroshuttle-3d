import {
  ARCADE_ULTIMATE_CATALOG,
  type ArcadeUltimateId,
} from '../config/arcadeWeaponCatalog.js';
import type { ShuttleState, Vec3 } from '../physics/types.js';
import type { CourtSide } from '../rules/courtGeometry.js';

export const ARCADE_ENERGY_MAX = 100;

export const ARCADE_ENERGY_GAINS = {
  SWEET_SPOT: 18,
  RESCUE_SAVE: 25,
  POINT_SCORED: 15,
} as const;

export const TIME_FREEZE_SCALE = 0.45;
export const TIME_FREEZE_DURATION_SEC = 3.0;
export const GALE_SHIFT_WIND_SPEED_MS = 4.5;
export const ARMED_ULTIMATE_WINDOW_SEC = 8.0;

export interface ArcadeEnergyState {
  human: number;
  ai: number;
}

export interface ArmedUltimateState {
  id: ArcadeUltimateId;
  caster: 'human' | 'ai';
  remainingSec: number;
  maxWindowSec: number;
}

export function createArmedUltimate(
  id: ArcadeUltimateId,
  caster: 'human' | 'ai',
  windowSec: number = ARMED_ULTIMATE_WINDOW_SEC,
): ArmedUltimateState {
  const safeWindow = Number.isFinite(windowSec) ? Math.max(1.0, windowSec) : ARMED_ULTIMATE_WINDOW_SEC;
  return {
    id,
    caster,
    remainingSec: safeWindow,
    maxWindowSec: safeWindow,
  };
}

export function stepArmedUltimate(
  armed: ArmedUltimateState | null,
  dt: number,
): ArmedUltimateState | null {
  if (!armed) return null;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
  const remainingSec = armed.remainingSec - safeDt;
  if (remainingSec <= 0) {
    return null;
  }
  return {
    ...armed,
    remainingSec,
  };
}

export interface ActiveUltimateState {
  id: ArcadeUltimateId;
  caster: 'human' | 'ai';
  casterSide: CourtSide;
  remainingSec: number;
  durationSec: number;
  elapsedSec: number;
  phantomTriggered: boolean;
}

export function createArcadeEnergyState(): ArcadeEnergyState {
  return { human: 0, ai: 0 };
}

function clampFinite(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

export function addArcadeEnergy(
  state: ArcadeEnergyState,
  actor: 'human' | 'ai',
  amount: number,
): ArcadeEnergyState {
  const safeDelta = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return {
    human: actor === 'human' ? clampFinite(state.human + safeDelta, 0, ARCADE_ENERGY_MAX, state.human) : state.human,
    ai: actor === 'ai' ? clampFinite(state.ai + safeDelta, 0, ARCADE_ENERGY_MAX, state.ai) : state.ai,
  };
}

export function canTriggerUltimate(state: ArcadeEnergyState, actor: 'human' | 'ai'): boolean {
  return state[actor] >= ARCADE_ENERGY_MAX;
}

export function consumeArcadeEnergy(
  state: ArcadeEnergyState,
  actor: 'human' | 'ai',
): ArcadeEnergyState {
  return {
    human: actor === 'human' ? 0 : state.human,
    ai: actor === 'ai' ? 0 : state.ai,
  };
}

export function createActiveUltimate(
  id: ArcadeUltimateId,
  caster: 'human' | 'ai',
  casterSide: CourtSide,
): ActiveUltimateState {
  const spec = ARCADE_ULTIMATE_CATALOG[id];
  const durationSec = id === 'TIME_FREEZE' ? TIME_FREEZE_DURATION_SEC : spec.durationSec;
  return {
    id,
    caster,
    casterSide,
    remainingSec: durationSec,
    durationSec,
    elapsedSec: 0,
    phantomTriggered: false,
  };
}

export function stepActiveUltimate(
  active: ActiveUltimateState | null,
  dt: number,
): ActiveUltimateState | null {
  if (!active) return null;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
  const remainingSec = active.remainingSec - safeDt;
  if (remainingSec <= 0.05) {
    return null;
  }
  return {
    ...active,
    remainingSec,
    elapsedSec: active.elapsedSec + safeDt,
  };
}

/**
 * METEOR_SMASH: high-penetration heavy downward drive (>= 380 km/h feel) staying strictly finite & bounded.
 */
export function applyMeteorSmashModifier(
  shuttle: ShuttleState,
  casterSide: CourtSide,
): ShuttleState {
  const targetDirZ = -casterSide;
  const vx = clampFinite(shuttle.velocity.x * 1.04, -38, 38, 0);
  const vzMag = clampFinite(Math.max(Math.abs(shuttle.velocity.z) * 1.38, 106), 46, 108, 106);
  const vz = targetDirZ * vzMag;
  const vy = clampFinite(Math.min(shuttle.velocity.y - 2.6, -5.8), -18, -5.8, -8.5);
  return {
    ...shuttle,
    velocity: { x: vx, y: vy, z: vz },
  };
}

/**
 * PHANTOM_DROP: once shuttle crosses net plane into opponent's half, applies steep tornado brake + plunge.
 */
export function stepPhantomDropModifier(
  shuttle: ShuttleState,
  active: ActiveUltimateState,
  dt: number,
): { shuttle: ShuttleState; active: ActiveUltimateState } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.05, dt)) : 0;
  const opponentSideZ = -active.casterSide;
  const crossedNet = shuttle.position.z * opponentSideZ > 0.15;
  if (!crossedNet || shuttle.isGrounded) {
    return { shuttle, active };
  }
  const brakeFactor = active.phantomTriggered ? Math.exp(-safeDt * 1.8) : 0.34;
  const nextVx = clampFinite(shuttle.velocity.x * brakeFactor, -40, 40, 0);
  const nextVz = clampFinite(shuttle.velocity.z * brakeFactor, -40, 40, 0);
  const plungeVy = active.phantomTriggered
    ? clampFinite(shuttle.velocity.y - 16.5 * safeDt, -28, 12, -8)
    : clampFinite(Math.min(shuttle.velocity.y - 4.2, -5.4), -28, 12, -5.4);
  return {
    shuttle: {
      ...shuttle,
      velocity: { x: nextVx, y: plungeVy, z: nextVz },
    },
    active: active.phantomTriggered ? active : { ...active, phantomTriggered: true },
  };
}

/**
 * TIME_FREEZE: slows opponent and shuttle to 0.45x for 3.0 s while caster moves at 1.0x.
 */
export function getTimeFreezeScales(
  active: ActiveUltimateState | null,
  actor: 'human' | 'ai',
): { shuttleTimeScale: number; playerTimeScale: number } {
  if (!active || active.id !== 'TIME_FREEZE') {
    return { shuttleTimeScale: 1.0, playerTimeScale: 1.0 };
  }
  return {
    shuttleTimeScale: TIME_FREEZE_SCALE,
    playerTimeScale: actor === active.caster ? 1.0 : TIME_FREEZE_SCALE,
  };
}

/**
 * MIRAGE_SHUTTLE: deterministic visual-only decoy positions (1 real + 2 decoys).
 */
export function computeMirageDecoyPositions(
  realShuttle: ShuttleState,
  elapsedSec: number,
): [Vec3, Vec3] {
  const [left, right] = computeMirageClonePositions(realShuttle, elapsedSec);
  return [left, right];
}

/**
 * MIRAGE_SHUTTLE: 3 flanking/trailing translucent clone positions around the real shuttle.
 */
export function computeMirageClonePositions(
  realShuttle: ShuttleState,
  elapsedSec: number,
): [Vec3, Vec3, Vec3] {
  const t = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const spreadX = Math.min(1.22, 0.32 + Math.sin(Math.min(1, t * 2.4) * Math.PI * 0.5) * 0.88);
  const waveY = Math.sin(t * 7.8) * 0.16;
  const rx = Number.isFinite(realShuttle.position.x) ? realShuttle.position.x : 0;
  const ry = Number.isFinite(realShuttle.position.y) ? realShuttle.position.y : 1.5;
  const rz = Number.isFinite(realShuttle.position.z) ? realShuttle.position.z : 0;
  const vSign = realShuttle.velocity.z >= 0 ? -1 : 1;
  return [
    { x: rx - spreadX, y: Math.max(0.14, ry + waveY), z: rz + vSign * 0.2 },
    { x: rx + spreadX, y: Math.max(0.14, ry - waveY), z: rz + vSign * 0.24 },
    { x: rx + Math.sin(t * 9.2) * 0.24, y: Math.max(0.18, ry + 0.26 + Math.cos(t * 6.5) * 0.1), z: rz + vSign * 0.52 },
  ];
}

/**
 * GALE_SHIFT: adds 4.5 m/s opposing wind vector toward the opponent's half-court.
 */
export function getGaleShiftWindVector(
  active: ActiveUltimateState | null,
  baseWind: Vec3,
): Vec3 {
  const bx = Number.isFinite(baseWind.x) ? baseWind.x : 0;
  const by = Number.isFinite(baseWind.y) ? baseWind.y : 0;
  const bz = Number.isFinite(baseWind.z) ? baseWind.z : 0;
  if (!active || active.id !== 'GALE_SHIFT') {
    return { x: bx, y: by, z: bz };
  }
  // Opposing wind pushes shuttle back toward opponent baseline (-casterSide -> blow toward +casterSide when opposing them)
  const dirZ = active.casterSide;
  return {
    x: bx,
    y: by,
    z: clampFinite(bz + dirZ * GALE_SHIFT_WIND_SPEED_MS, -10, 10, dirZ * GALE_SHIFT_WIND_SPEED_MS),
  };
}
