import { BWF_COURT } from '../rules/bwfConstants.js';
import { getNetTopHeight, type MatchMode } from '../rules/courtGeometry.js';
import type { Vec3 } from './types.js';

export const UNIVERSAL_CHARGE_FULL_SEC = 0.65;
export const FRONTCOURT_Z_THRESHOLD = 2.4;

export type TacticalShotCategory = 'ATTACK' | 'CLEAR_LIFT' | 'TRANSITION_NET';

export type ContextualShotType =
  | 'NET_KILL'
  | 'SMASH'
  | 'DRIVE'
  | 'CLEAR'
  | 'LIFT'
  | 'NET_SHOT'
  | 'DROP'
  | 'SOFT_TRANSITION';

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
): ContextualShotDecision {
  const absPlayerZ = Math.abs(playerPos.z);
  const isFrontcourt = absPlayerZ <= FRONTCOURT_Z_THRESHOLD;
  const netHeight = getNetTopHeight(contactPos.x);
  const c = clamp(charge, 0, 1);
  const sliceMag = Math.hypot(sliceInput.x, sliceInput.z);
  const lateralSpan = Math.abs(targetPos.x - contactPos.x);
  const hasSlice = sliceMag >= 0.65 || lateralSpan >= 1.25;

  let shotType: ContextualShotType;
  let labelZh: string;
  let goldenRange: [number, number];
  let isNetPush = false;

  if (category === 'ATTACK') {
    goldenRange = [0.85, 0.94];
    if (isFrontcourt && contactPos.y >= netHeight + 0.12) {
      shotType = 'NET_KILL';
      labelZh = '網前撲球';
    } else if (contactPos.y >= 2.05) {
      shotType = 'SMASH';
      labelZh = '重殺';
    } else {
      shotType = 'DRIVE';
      labelZh = '平抽';
    }
  } else if (category === 'CLEAR_LIFT') {
    goldenRange = [0.85, 0.94];
    if (!isFrontcourt && contactPos.y >= 1.45) {
      shotType = 'CLEAR';
      labelZh = '高遠';
    } else {
      shotType = 'LIFT';
      labelZh = '挑球';
    }
  } else {
    if (isFrontcourt) {
      shotType = 'NET_SHOT';
      goldenRange = [0.0, 0.35];
      isNetPush = c >= 0.75 && c < 0.95;
      labelZh = isNetPush ? '網前平推' : '網前小球';
    } else if (contactPos.y >= 1.65) {
      shotType = 'DROP';
      goldenRange = [0.45, 0.94];
      labelZh = '劈吊';
    } else {
      shotType = 'SOFT_TRANSITION';
      goldenRange = [0.45, 0.94];
      labelZh = '軟擋過渡';
    }
  }

  let chargeZone: ChargeZone;
  if (c >= 0.95) {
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
    overchargeStart: 0.95,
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
  const c = clamp(charge, 0, 1);
  if (category === 'ATTACK') {
    const goldenRange: [number, number] = [0.85, 0.94];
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
    const goldenRange: [number, number] = [0.0, 0.35];
    const chargeZone: ChargeZone = c >= 0.95 ? 'overcharge' : c <= 0.35 ? 'sweet_power' : 'controllable';
    return {
      serveType: 'short_serve',
      labelZh: '網前短發',
      goldenRange,
      chargeZone,
    };
  }
  const goldenRange: [number, number] = [0.85, 0.94];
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
    const depth = c <= 0.35 ? 2.28 + (c / 0.35) * 0.28 : 2.56 + ((c - 0.35) / 0.65) * 0.44;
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
