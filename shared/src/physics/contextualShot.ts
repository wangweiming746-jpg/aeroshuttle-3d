import { getActiveBalanceConfig } from '../config/gameBalanceConfig.js';
import { BWF_COURT } from '../rules/bwfConstants.js';
import { getNetTopHeight, type MatchMode } from '../rules/courtGeometry.js';
import type { Vec3 } from './types.js';

export const UNIVERSAL_CHARGE_FULL_SEC = 0.65;
export const FRONTCOURT_Z_THRESHOLD = 2.4;
export const NET_SHOT_FRONT_MID_MAX_Z = 3.2;

export type TacticalShotCategory = 'ATTACK' | 'CLEAR_LIFT' | 'TRANSITION_NET';

export type ContextualShotType =
  | 'NET_KILL'
  | 'SMASH'
  | 'DRIVE'
  | 'CLEAR'
  | 'LIFT'
  | 'NET_SHOT'
  | 'DROP'
  | 'SOFT_TRANSITION'
  | 'JUMP_DROP'
  | 'ATTACKING_CLEAR';

export const TOUCH_RANDOM_SMASH_Z_MIN = 3.1;
export const TOUCH_RANDOM_SMASH_Z_MAX = 6.15;
export const TOUCH_RANDOM_SMASH_SIDE_INSET = 0.35;

export type ChargeZone = 'controllable' | 'sweet_power' | 'overcharge';

export type LegacyShotIntent = 'attack' | 'control' | 'defense' | 'serve' | 'net_shot';

export interface ContextualShotDecision {
  shotType: ContextualShotType;
  category: TacticalShotCategory;
  labelZh: string;
  goldenRange: [number, number];
  overchargeStart: number;
  chargeZone: ChargeZone;
  isFrontcourt: boolean;
  isNetPush: boolean;
  hasSlice: boolean;
}

export type ServeStyle = 'flick_serve' | 'high_serve' | 'short_serve';

export interface ServePreviewDecision {
  serveType: ServeStyle;
  labelZh: string;
  goldenRange: [number, number];
  chargeZone: ChargeZone;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeChargeFromHold(holdDurationSec: number, explicitCharge?: number): number {
  if (explicitCharge !== undefined && Number.isFinite(explicitCharge)) {
    return clamp(explicitCharge, 0, 1);
  }
  return clamp(holdDurationSec / UNIVERSAL_CHARGE_FULL_SEC, 0, 1);
}

export function intentToTacticalCategory(intent: LegacyShotIntent): TacticalShotCategory {
  if (intent === 'attack') return 'ATTACK';
  if (intent === 'control' || intent === 'net_shot') return 'TRANSITION_NET';
  return 'CLEAR_LIFT';
}

export function tacticalCategoryToIntent(
  cat: TacticalShotCategory,
  forceNetShot = false,
): LegacyShotIntent {
  if (cat === 'ATTACK') return 'attack';
  if (cat === 'TRANSITION_NET') return forceNetShot ? 'net_shot' : 'control';
  return 'defense';
}

export function isPlayerJumpAirborne(player: {
  isAirborne?: boolean;
  action?: string;
  position: Vec3;
}): boolean {
  if (player.action === 'split_step' || player.action === 'dive') {
    return false;
  }
  return Boolean(player.isAirborne) || player.position.y >= 0.12;
}

/**
 * Sample an unpredictable valid mid/backcourt target for touch-mode smashes
 * (|Z| in [3.10 m, 6.15 m], X inside effective sidelines - 0.35 m).
 */
export function sampleTouchRandomSmashTarget(
  oppSide: 1 | -1,
  matchMode: MatchMode = 'singles',
  rng: () => number = Math.random,
): Vec3 {
  const courtHalfW =
    matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
  const maxAbsX = Math.max(0.5, courtHalfW - TOUCH_RANDOM_SMASH_SIDE_INSET);
  const rx = clamp(rng(), 0, 1);
  const rz = clamp(rng(), 0, 1);
  const targetX = (rx * 2 - 1) * maxAbsX;
  const targetAbsZ =
    TOUCH_RANDOM_SMASH_Z_MIN + rz * (TOUCH_RANDOM_SMASH_Z_MAX - TOUCH_RANDOM_SMASH_Z_MIN);
  return {
    x: targetX,
    y: 0,
    z: oppSide * targetAbsZ,
  };
}

/**
 * Clamp/validate a touch-mode random smash target on the authoritative server so
 * both client and server simulate the exact same legal mid/backcourt target.
 */
export function clampTouchRandomSmashTarget(
  target: Vec3,
  oppSide: 1 | -1,
  matchMode: MatchMode = 'singles',
): Vec3 {
  const courtHalfW =
    matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
  const maxAbsX = Math.max(0.5, courtHalfW - TOUCH_RANDOM_SMASH_SIDE_INSET);
  const absZ = clamp(Math.abs(target.z), TOUCH_RANDOM_SMASH_Z_MIN, TOUCH_RANDOM_SMASH_Z_MAX);
  return {
    x: clamp(target.x, -maxAbsX, maxAbsX),
    y: 0,
    z: oppSide * absZ,
  };
}

/**
 * Shared deterministic contextual shot decision engine used identically by
 * client prediction, HUD preview, and authoritative game server.
 */
export function resolveContextualShot(
  category: TacticalShotCategory,
  playerPos: Vec3,
  contactPos: Vec3,
  targetPos: Vec3,
  charge: number,
  sliceInput: Vec3 = { x: 0, y: 0, z: 0 },
  isJumpAirborne = false,
): ContextualShotDecision {
  const cfg = getActiveBalanceConfig();
  const absPlayerZ = Math.abs(playerPos.z);
  const isFrontcourt = absPlayerZ <= FRONTCOURT_Z_THRESHOLD;
  const netHeight = getNetTopHeight(contactPos.x);
  const c = clamp(charge, 0, 1);
  const sliceMag = Math.hypot(sliceInput.x, sliceInput.z);
  const lateralSpan = Math.abs(targetPos.x - contactPos.x);
  const hasSlice = sliceMag >= 0.65 || lateralSpan >= 1.25;

  const attackGolden: [number, number] = [
    cfg.aeroAndCharge.attackGoldenStart,
    cfg.aeroAndCharge.attackGoldenEnd,
  ];
  const netGolden: [number, number] = [
    cfg.aeroAndCharge.netGoldenStart,
    cfg.aeroAndCharge.netGoldenEnd,
  ];

  let shotType: ContextualShotType;
  let labelZh: string;
  let goldenRange: [number, number];
  let overchargeStart = 0.95;
  let isNetPush = false;

  if (category === 'ATTACK') {
    goldenRange = [...attackGolden];
    if (isFrontcourt && contactPos.y >= netHeight + 0.08) {
      shotType = 'NET_KILL';
      labelZh = '網前撲球';
    } else if (contactPos.y >= cfg.shotBalance.smashMinContactHeightM) {
      shotType = 'SMASH';
      labelZh = isJumpAirborne ? '跳殺' : '重殺';
    } else {
      shotType = 'DRIVE';
      labelZh = '平抽';
    }
  } else if (category === 'CLEAR_LIFT') {
    goldenRange = [...attackGolden];
    if (isJumpAirborne) {
      shotType = 'ATTACKING_CLEAR';
      labelZh = '跳起平高球';
    } else if (!isFrontcourt && contactPos.y >= 1.45) {
      shotType = 'CLEAR';
      labelZh = '高遠';
    } else {
      shotType = 'LIFT';
      labelZh = '挑球';
    }
  } else {
    // M8.1: Dedicated 小球 button (TRANSITION_NET) MUST NEVER convert into LIFT or CLEAR.
    // Front/Midcourt (|playerZ| <= 3.20 m): 100% NET_SHOT (no high-charge pop-up/push).
    // Backcourt (|playerZ| > 3.20 m): grounded -> DROP, airborne -> JUMP_DROP.
    if (absPlayerZ <= NET_SHOT_FRONT_MID_MAX_Z) {
      shotType = 'NET_SHOT';
      goldenRange = [...netGolden];
      overchargeStart = 1.01;
      isNetPush = false;
      labelZh = '網前小球';
    } else if (isJumpAirborne) {
      shotType = 'JUMP_DROP';
      goldenRange = [...attackGolden];
      labelZh = '跳起切球';
    } else {
      shotType = 'DROP';
      goldenRange = [...attackGolden];
      labelZh = '劈吊';
    }
  }

  let chargeZone: ChargeZone;
  if (c >= overchargeStart) {
    chargeZone = 'overcharge';
  } else if (c >= goldenRange[0] && c <= goldenRange[1] + 1e-6) {
    chargeZone = 'sweet_power';
  } else {
    chargeZone = 'controllable';
  }

  return {
    shotType,
    category,
    labelZh,
    goldenRange,
    overchargeStart,
    chargeZone,
    isFrontcourt,
    isNetPush,
    hasSlice,
  };
}

export function resolveServePreview(
  category: TacticalShotCategory,
  charge: number,
): ServePreviewDecision {
  const cfg = getActiveBalanceConfig();
  const c = clamp(charge, 0, 1);
  if (category === 'ATTACK') {
    const goldenRange: [number, number] = [
      cfg.aeroAndCharge.attackGoldenStart,
      cfg.aeroAndCharge.attackGoldenEnd,
    ];
    const chargeZone: ChargeZone =
      c >= 0.95 ? 'overcharge' : c >= goldenRange[0] ? 'sweet_power' : 'controllable';
    return {
      serveType: 'flick_serve',
      labelZh: '平快偷發',
      goldenRange,
      chargeZone,
    };
  }
  if (category === 'TRANSITION_NET') {
    const goldenRange: [number, number] = [
      cfg.aeroAndCharge.netGoldenStart,
      cfg.aeroAndCharge.netGoldenEnd,
    ];
    const chargeZone: ChargeZone =
      c >= 0.9 ? 'overcharge' : c <= goldenRange[1] + 1e-6 ? 'sweet_power' : 'controllable';
    return {
      serveType: 'short_serve',
      labelZh: '網前短發',
      goldenRange,
      chargeZone,
    };
  }
  const goldenRange: [number, number] = [
    cfg.aeroAndCharge.attackGoldenStart,
    cfg.aeroAndCharge.attackGoldenEnd,
  ];
  const chargeZone: ChargeZone =
    c >= 0.95 ? 'overcharge' : c >= goldenRange[0] ? 'sweet_power' : 'controllable';
  return {
    serveType: 'high_serve',
    labelZh: '高遠發球',
    goldenRange,
    chargeZone,
  };
}

export function resolveServeTarget(params: {
  category: TacticalShotCategory;
  rawAim: Vec3;
  charge: number;
  serviceCourt: 'left' | 'right';
  oppSide: 1 | -1;
  matchMode: MatchMode;
}): { targetX: number; targetZ: number; serveStyle: ServeStyle } {
  const { category, rawAim, charge, serviceCourt, oppSide, matchMode } = params;
  const c = clamp(charge, 0, 1);
  const courtHalfW =
    matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
  const targetSign = (serviceCourt === 'right' ? 1 : -1) * oppSide;
  const fallbackX = targetSign * (category === 'TRANSITION_NET' ? 0.95 : 1.3);
  const targetX = clamp(
    Math.abs(rawAim.x) > 0.25 ? rawAim.x : fallbackX,
    -courtHalfW + 0.18,
    courtHalfW - 0.18,
  );

  if (category === 'TRANSITION_NET') {
    const depth = c <= 0.5 ? 2.26 + (c / 0.5) * 0.28 : 2.54 + ((c - 0.5) / 0.5) * 0.42;
    return {
      targetX,
      targetZ: oppSide * depth,
      serveStyle: 'short_serve',
    };
  }

  if (category === 'ATTACK') {
    const maxDepth = matchMode === 'doubles' ? 5.65 : 6.15;
    const minDepth = matchMode === 'doubles' ? 4.95 : 5.25;
    const depth = minDepth + (maxDepth - minDepth) * c;
    return {
      targetX,
      targetZ: oppSide * depth,
      serveStyle: 'flick_serve',
    };
  }

  const maxDepth = matchMode === 'doubles' ? 5.65 : 6.3;
  const minDepth = matchMode === 'doubles' ? 4.35 : 4.75;
  const depth = minDepth + (maxDepth - minDepth) * c;
  return {
    targetX,
    targetZ: oppSide * depth,
    serveStyle: 'high_serve',
  };
}
