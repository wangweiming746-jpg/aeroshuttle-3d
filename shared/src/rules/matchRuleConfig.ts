import { BWF_SHUTTLE } from './bwfConstants.js';
import type { MatchMode } from './courtGeometry.js';

export type RulePresetId = 'BWF_21' | 'BWF_15';

export type LineJudgeMode = 'realistic' | 'exact';

export const DEFAULT_EGREGIOUS_MAX_DISTANCE_MM = 100;
export const MIN_EGREGIOUS_ERROR_RATE = 0.0001; // 0.01%
export const MAX_EGREGIOUS_ERROR_RATE = 0.001; // 0.1%
export const DEFAULT_EGREGIOUS_ERROR_RATE = 0.0005; // 0.05%

export interface LineJudgeConfig {
  egregiousMaxDistanceMm: number;
  egregiousErrorRate: number;
}

export function clampEgregiousErrorRate(rate: number): number {
  if (!Number.isFinite(rate)) {
    return DEFAULT_EGREGIOUS_ERROR_RATE;
  }
  return Math.max(MIN_EGREGIOUS_ERROR_RATE, Math.min(MAX_EGREGIOUS_ERROR_RATE, rate));
}

export interface MatchRuleConfig {
  presetId: RulePresetId;
  label: string;
  matchMode: MatchMode;
  bestOfGames: number;
  gamesToWin: number;
  targetPoints: number;
  deuceThreshold: number;
  winByMargin: number;
  capPoints: number;
  intervalPoints: number;
  decidingGameChangeEndsPoints: number;
  challengesPerGame: number;
  challengeWindowSec: number;
  lineJudgeMode: LineJudgeMode;
  lineJudgeDisputeZoneMeters: number;
  lineJudge: LineJudgeConfig;
  corkProjectionRadiusMeters: number;
}

export const BWF_21_CONFIG: MatchRuleConfig = {
  presetId: 'BWF_21',
  label: 'BWF 21 分制',
  matchMode: 'singles',
  bestOfGames: 3,
  gamesToWin: 2,
  targetPoints: 21,
  deuceThreshold: 20,
  winByMargin: 2,
  capPoints: 30,
  intervalPoints: 11,
  decidingGameChangeEndsPoints: 11,
  challengesPerGame: 2,
  challengeWindowSec: 4.5,
  lineJudgeMode: 'realistic',
  lineJudgeDisputeZoneMeters: 0.035,
  lineJudge: {
    egregiousMaxDistanceMm: DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
    egregiousErrorRate: DEFAULT_EGREGIOUS_ERROR_RATE,
  },
  corkProjectionRadiusMeters: BWF_SHUTTLE.CORK_RADIUS,
};

export const BWF_15_CONFIG: MatchRuleConfig = {
  presetId: 'BWF_15',
  label: 'BWF 15 分制',
  matchMode: 'singles',
  bestOfGames: 3,
  gamesToWin: 2,
  targetPoints: 15,
  deuceThreshold: 14,
  winByMargin: 2,
  capPoints: 21,
  intervalPoints: 8,
  decidingGameChangeEndsPoints: 8,
  challengesPerGame: 2,
  challengeWindowSec: 4.5,
  lineJudgeMode: 'realistic',
  lineJudgeDisputeZoneMeters: 0.035,
  lineJudge: {
    egregiousMaxDistanceMm: DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
    egregiousErrorRate: DEFAULT_EGREGIOUS_ERROR_RATE,
  },
  corkProjectionRadiusMeters: BWF_SHUTTLE.CORK_RADIUS,
};

export function createMatchRuleConfig(
  presetId: RulePresetId,
  overrides: Partial<MatchRuleConfig> = {},
): MatchRuleConfig {
  const base = presetId === 'BWF_15' ? BWF_15_CONFIG : BWF_21_CONFIG;
  const mergedLineJudge: LineJudgeConfig = {
    egregiousMaxDistanceMm:
      overrides.lineJudge?.egregiousMaxDistanceMm ?? base.lineJudge.egregiousMaxDistanceMm,
    egregiousErrorRate: clampEgregiousErrorRate(
      overrides.lineJudge?.egregiousErrorRate ?? base.lineJudge.egregiousErrorRate,
    ),
  };
  return {
    ...base,
    ...overrides,
    lineJudge: mergedLineJudge,
  };
}
