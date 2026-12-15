import { BWF_SHUTTLE } from './bwfConstants.js';
import type { MatchMode } from './courtGeometry.js';

export type RulePresetId = 'BWF_21' | 'BWF_15' | 'BWF_11_BO3' | 'BWF_11_SINGLE';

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
  windEnabled?: boolean;
  hawkEyeEnabled?: boolean;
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
  windEnabled: true,
  hawkEyeEnabled: true,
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
  windEnabled: true,
  hawkEyeEnabled: true,
};

export const BWF_11_BO3_CONFIG: MatchRuleConfig = {
  presetId: 'BWF_11_BO3',
  label: '11 分快打制（3戰2勝）',
  matchMode: 'singles',
  bestOfGames: 3,
  gamesToWin: 2,
  targetPoints: 11,
  deuceThreshold: 10,
  winByMargin: 2,
  capPoints: 15,
  intervalPoints: 6,
  decidingGameChangeEndsPoints: 6,
  challengesPerGame: 2,
  challengeWindowSec: 4.5,
  lineJudgeMode: 'realistic',
  lineJudgeDisputeZoneMeters: 0.035,
  lineJudge: {
    egregiousMaxDistanceMm: DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
    egregiousErrorRate: DEFAULT_EGREGIOUS_ERROR_RATE,
  },
  corkProjectionRadiusMeters: BWF_SHUTTLE.CORK_RADIUS,
  windEnabled: true,
  hawkEyeEnabled: true,
};

export const BWF_11_SINGLE_CONFIG: MatchRuleConfig = {
  presetId: 'BWF_11_SINGLE',
  label: '11 分單局決勝',
  matchMode: 'singles',
  bestOfGames: 1,
  gamesToWin: 1,
  targetPoints: 11,
  deuceThreshold: 10,
  winByMargin: 2,
  capPoints: 15,
  intervalPoints: 6,
  decidingGameChangeEndsPoints: 6,
  challengesPerGame: 2,
  challengeWindowSec: 4.5,
  lineJudgeMode: 'realistic',
  lineJudgeDisputeZoneMeters: 0.035,
  lineJudge: {
    egregiousMaxDistanceMm: DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
    egregiousErrorRate: DEFAULT_EGREGIOUS_ERROR_RATE,
  },
  corkProjectionRadiusMeters: BWF_SHUTTLE.CORK_RADIUS,
  windEnabled: true,
  hawkEyeEnabled: true,
};

export function createMatchRuleConfig(
  presetId: RulePresetId,
  overrides: Partial<MatchRuleConfig> = {},
): MatchRuleConfig {
  const base =
    presetId === 'BWF_15'
      ? BWF_15_CONFIG
      : presetId === 'BWF_11_BO3'
        ? BWF_11_BO3_CONFIG
        : presetId === 'BWF_11_SINGLE'
          ? BWF_11_SINGLE_CONFIG
          : BWF_21_CONFIG;
  const mergedLineJudge: LineJudgeConfig = {
    egregiousMaxDistanceMm:
      overrides.lineJudge?.egregiousMaxDistanceMm ?? base.lineJudge.egregiousMaxDistanceMm,
    egregiousErrorRate: clampEgregiousErrorRate(
      overrides.lineJudge?.egregiousErrorRate ?? base.lineJudge.egregiousErrorRate,
    ),
  };
  const hawkEyeEnabled = overrides.hawkEyeEnabled ?? base.hawkEyeEnabled ?? true;
  const challengesPerGame = hawkEyeEnabled
    ? (overrides.challengesPerGame ?? base.challengesPerGame)
    : 0;
  return {
    ...base,
    ...overrides,
    hawkEyeEnabled,
    windEnabled: overrides.windEnabled ?? base.windEnabled ?? true,
    challengesPerGame,
    lineJudge: mergedLineJudge,
  };
}
