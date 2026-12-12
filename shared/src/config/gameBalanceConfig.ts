export interface AeroAndChargeBalanceConfig {
  universalChargeFullSec: number;
  maxBaselineOvershootM: number;
  maxSidelineOvershootM: number;
  clearApexMinM: number;
  clearApexMaxM: number;
}

export interface ShotBalanceConfig {
  backcourtSmashInsetM: number;
  backcourtSmashMinClearanceM: number;
  backcourtSmashMaxClearanceM: number;
  netShotMinClearanceM: number;
  netShotMaxClearanceM: number;
  netShotMinSpinRadS: number;
  netShotMaxSpinRadS: number;
}

export interface FootworkAndAssistBalanceConfig {
  splitStepBoostWindowSec: number;
  assistDeadzoneM: number;
  assistSmoothDecelOuterM: number;
  assistHysteresisM: number;
}

export interface RulesAndJudgeBalanceConfig {
  bwf21Target: number;
  bwf21Cap: number;
  bwf15Target: number;
  bwf15Cap: number;
  challengesPerGame: number;
  challengeWindowSec: number;
  lineJudgeDisputeZoneMm: number;
  egregiousMaxDistanceMm: number;
  egregiousErrorRate: number;
  egregiousMinRate: number;
  egregiousMaxRate: number;
}

export interface GameBalanceConfig {
  version: string;
  aeroAndCharge: AeroAndChargeBalanceConfig;
  shotBalance: ShotBalanceConfig;
  footworkAndAssist: FootworkAndAssistBalanceConfig;
  rulesAndJudge: RulesAndJudgeBalanceConfig;
}

export const DEFAULT_GAME_BALANCE_CONFIG: GameBalanceConfig = {
  version: 'm6.1.0',
  aeroAndCharge: {
    universalChargeFullSec: 0.65,
    maxBaselineOvershootM: 0.65,
    maxSidelineOvershootM: 0.55,
    clearApexMinM: 6.5,
    clearApexMaxM: 9.2,
  },
  shotBalance: {
    backcourtSmashInsetM: 0.3,
    backcourtSmashMinClearanceM: 0.018,
    backcourtSmashMaxClearanceM: 0.038,
    netShotMinClearanceM: 0.025,
    netShotMaxClearanceM: 0.09,
    netShotMinSpinRadS: 35,
    netShotMaxSpinRadS: 85,
  },
  footworkAndAssist: {
    splitStepBoostWindowSec: 0.35,
    assistDeadzoneM: 0.16,
    assistSmoothDecelOuterM: 0.75,
    assistHysteresisM: 0.25,
  },
  rulesAndJudge: {
    bwf21Target: 21,
    bwf21Cap: 30,
    bwf15Target: 15,
    bwf15Cap: 21,
    challengesPerGame: 2,
    challengeWindowSec: 4.5,
    lineJudgeDisputeZoneMm: 35,
    egregiousMaxDistanceMm: 100,
    egregiousErrorRate: 0.0005,
    egregiousMinRate: 0.0001,
    egregiousMaxRate: 0.001,
  },
};

export function cloneGameBalanceConfig(
  src: GameBalanceConfig = DEFAULT_GAME_BALANCE_CONFIG,
): GameBalanceConfig {
  return {
    version: src.version,
    aeroAndCharge: { ...src.aeroAndCharge },
    shotBalance: { ...src.shotBalance },
    footworkAndAssist: { ...src.footworkAndAssist },
    rulesAndJudge: { ...src.rulesAndJudge },
  };
}

let activeBalanceConfig: GameBalanceConfig = cloneGameBalanceConfig(DEFAULT_GAME_BALANCE_CONFIG);

export function getActiveBalanceConfig(): GameBalanceConfig {
  return activeBalanceConfig;
}

export function setActiveBalanceConfig(next: GameBalanceConfig): GameBalanceConfig {
  const checked = validateGameBalanceConfig(next);
  activeBalanceConfig = cloneGameBalanceConfig(checked.config);
  return activeBalanceConfig;
}

function checkBound(
  errors: string[],
  name: string,
  val: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    errors.push(`${name} must be a finite number`);
    return fallback;
  }
  if (val < min || val > max) {
    errors.push(`${name}=${val} out of range [${min}, ${max}]`);
    return Math.max(min, Math.min(max, val));
  }
  return val;
}

/**
 * Validate and sanitize a candidate GameBalanceConfig (supports partial overrides or untrusted JSON).
 * Returns whether all provided fields were valid and within safe bounds, plus a clamped safe config.
 */
export function validateGameBalanceConfig(
  input: Partial<{
    version: string;
    aeroAndCharge: Partial<AeroAndChargeBalanceConfig>;
    shotBalance: Partial<ShotBalanceConfig>;
    footworkAndAssist: Partial<FootworkAndAssistBalanceConfig>;
    rulesAndJudge: Partial<RulesAndJudgeBalanceConfig>;
  }> | null | undefined,
): { valid: boolean; errors: string[]; config: GameBalanceConfig } {
  const d = DEFAULT_GAME_BALANCE_CONFIG;
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return {
      valid: false,
      errors: ['GameBalanceConfig must be an object'],
      config: cloneGameBalanceConfig(d),
    };
  }

  const aero = input.aeroAndCharge ?? {};
  const shot = input.shotBalance ?? {};
  const foot = input.footworkAndAssist ?? {};
  const rules = input.rulesAndJudge ?? {};

  const aeroOut: AeroAndChargeBalanceConfig = {
    universalChargeFullSec: checkBound(
      errors,
      'aeroAndCharge.universalChargeFullSec',
      aero.universalChargeFullSec ?? d.aeroAndCharge.universalChargeFullSec,
      0.25,
      1.5,
      d.aeroAndCharge.universalChargeFullSec,
    ),
    maxBaselineOvershootM: checkBound(
      errors,
      'aeroAndCharge.maxBaselineOvershootM',
      aero.maxBaselineOvershootM ?? d.aeroAndCharge.maxBaselineOvershootM,
      0.1,
      0.85,
      d.aeroAndCharge.maxBaselineOvershootM,
    ),
    maxSidelineOvershootM: checkBound(
      errors,
      'aeroAndCharge.maxSidelineOvershootM',
      aero.maxSidelineOvershootM ?? d.aeroAndCharge.maxSidelineOvershootM,
      0.1,
      0.8,
      d.aeroAndCharge.maxSidelineOvershootM,
    ),
    clearApexMinM: checkBound(
      errors,
      'aeroAndCharge.clearApexMinM',
      aero.clearApexMinM ?? d.aeroAndCharge.clearApexMinM,
      4.5,
      8.0,
      d.aeroAndCharge.clearApexMinM,
    ),
    clearApexMaxM: checkBound(
      errors,
      'aeroAndCharge.clearApexMaxM',
      aero.clearApexMaxM ?? d.aeroAndCharge.clearApexMaxM,
      7.0,
      10.5,
      d.aeroAndCharge.clearApexMaxM,
    ),
  };
  if (aeroOut.clearApexMinM > aeroOut.clearApexMaxM) {
    errors.push('aeroAndCharge.clearApexMinM cannot exceed clearApexMaxM');
    aeroOut.clearApexMinM = Math.min(aeroOut.clearApexMinM, aeroOut.clearApexMaxM);
  }

  const shotOut: ShotBalanceConfig = {
    backcourtSmashInsetM: checkBound(
      errors,
      'shotBalance.backcourtSmashInsetM',
      shot.backcourtSmashInsetM ?? d.shotBalance.backcourtSmashInsetM,
      0.05,
      0.8,
      d.shotBalance.backcourtSmashInsetM,
    ),
    backcourtSmashMinClearanceM: checkBound(
      errors,
      'shotBalance.backcourtSmashMinClearanceM',
      shot.backcourtSmashMinClearanceM ?? d.shotBalance.backcourtSmashMinClearanceM,
      0.005,
      0.12,
      d.shotBalance.backcourtSmashMinClearanceM,
    ),
    backcourtSmashMaxClearanceM: checkBound(
      errors,
      'shotBalance.backcourtSmashMaxClearanceM',
      shot.backcourtSmashMaxClearanceM ?? d.shotBalance.backcourtSmashMaxClearanceM,
      0.01,
      0.18,
      d.shotBalance.backcourtSmashMaxClearanceM,
    ),
    netShotMinClearanceM: checkBound(
      errors,
      'shotBalance.netShotMinClearanceM',
      shot.netShotMinClearanceM ?? d.shotBalance.netShotMinClearanceM,
      0.005,
      0.08,
      d.shotBalance.netShotMinClearanceM,
    ),
    netShotMaxClearanceM: checkBound(
      errors,
      'shotBalance.netShotMaxClearanceM',
      shot.netShotMaxClearanceM ?? d.shotBalance.netShotMaxClearanceM,
      0.03,
      0.2,
      d.shotBalance.netShotMaxClearanceM,
    ),
    netShotMinSpinRadS: checkBound(
      errors,
      'shotBalance.netShotMinSpinRadS',
      shot.netShotMinSpinRadS ?? d.shotBalance.netShotMinSpinRadS,
      10,
      60,
      d.shotBalance.netShotMinSpinRadS,
    ),
    netShotMaxSpinRadS: checkBound(
      errors,
      'shotBalance.netShotMaxSpinRadS',
      shot.netShotMaxSpinRadS ?? d.shotBalance.netShotMaxSpinRadS,
      40,
      120,
      d.shotBalance.netShotMaxSpinRadS,
    ),
  };
  if (shotOut.backcourtSmashMinClearanceM > shotOut.backcourtSmashMaxClearanceM) {
    errors.push('shotBalance.backcourtSmashMinClearanceM exceeds maxClearance');
    shotOut.backcourtSmashMinClearanceM = shotOut.backcourtSmashMaxClearanceM;
  }

  const footOut: FootworkAndAssistBalanceConfig = {
    splitStepBoostWindowSec: checkBound(
      errors,
      'footworkAndAssist.splitStepBoostWindowSec',
      foot.splitStepBoostWindowSec ?? d.footworkAndAssist.splitStepBoostWindowSec,
      0.15,
      0.6,
      d.footworkAndAssist.splitStepBoostWindowSec,
    ),
    assistDeadzoneM: checkBound(
      errors,
      'footworkAndAssist.assistDeadzoneM',
      foot.assistDeadzoneM ?? d.footworkAndAssist.assistDeadzoneM,
      0.05,
      0.35,
      d.footworkAndAssist.assistDeadzoneM,
    ),
    assistSmoothDecelOuterM: checkBound(
      errors,
      'footworkAndAssist.assistSmoothDecelOuterM',
      foot.assistSmoothDecelOuterM ?? d.footworkAndAssist.assistSmoothDecelOuterM,
      0.3,
      1.5,
      d.footworkAndAssist.assistSmoothDecelOuterM,
    ),
    assistHysteresisM: checkBound(
      errors,
      'footworkAndAssist.assistHysteresisM',
      foot.assistHysteresisM ?? d.footworkAndAssist.assistHysteresisM,
      0.05,
      0.6,
      d.footworkAndAssist.assistHysteresisM,
    ),
  };

  const egregiousMinRate = checkBound(
    errors,
    'rulesAndJudge.egregiousMinRate',
    rules.egregiousMinRate ?? d.rulesAndJudge.egregiousMinRate,
    0.0001,
    0.001,
    d.rulesAndJudge.egregiousMinRate,
  );
  const egregiousMaxRate = checkBound(
    errors,
    'rulesAndJudge.egregiousMaxRate',
    rules.egregiousMaxRate ?? d.rulesAndJudge.egregiousMaxRate,
    egregiousMinRate,
    0.001,
    d.rulesAndJudge.egregiousMaxRate,
  );
  const rulesOut: RulesAndJudgeBalanceConfig = {
    bwf21Target: Math.round(
      checkBound(errors, 'rulesAndJudge.bwf21Target', rules.bwf21Target ?? d.rulesAndJudge.bwf21Target, 11, 30, d.rulesAndJudge.bwf21Target),
    ),
    bwf21Cap: Math.round(
      checkBound(errors, 'rulesAndJudge.bwf21Cap', rules.bwf21Cap ?? d.rulesAndJudge.bwf21Cap, 15, 35, d.rulesAndJudge.bwf21Cap),
    ),
    bwf15Target: Math.round(
      checkBound(errors, 'rulesAndJudge.bwf15Target', rules.bwf15Target ?? d.rulesAndJudge.bwf15Target, 11, 25, d.rulesAndJudge.bwf15Target),
    ),
    bwf15Cap: Math.round(
      checkBound(errors, 'rulesAndJudge.bwf15Cap', rules.bwf15Cap ?? d.rulesAndJudge.bwf15Cap, 15, 30, d.rulesAndJudge.bwf15Cap),
    ),
    challengesPerGame: Math.round(
      checkBound(errors, 'rulesAndJudge.challengesPerGame', rules.challengesPerGame ?? d.rulesAndJudge.challengesPerGame, 0, 5, d.rulesAndJudge.challengesPerGame),
    ),
    challengeWindowSec: checkBound(
      errors,
      'rulesAndJudge.challengeWindowSec',
      rules.challengeWindowSec ?? d.rulesAndJudge.challengeWindowSec,
      1.5,
      10,
      d.rulesAndJudge.challengeWindowSec,
    ),
    lineJudgeDisputeZoneMm: checkBound(
      errors,
      'rulesAndJudge.lineJudgeDisputeZoneMm',
      rules.lineJudgeDisputeZoneMm ?? d.rulesAndJudge.lineJudgeDisputeZoneMm,
      0,
      60,
      d.rulesAndJudge.lineJudgeDisputeZoneMm,
    ),
    egregiousMaxDistanceMm: checkBound(
      errors,
      'rulesAndJudge.egregiousMaxDistanceMm',
      rules.egregiousMaxDistanceMm ?? d.rulesAndJudge.egregiousMaxDistanceMm,
      35,
      150,
      d.rulesAndJudge.egregiousMaxDistanceMm,
    ),
    egregiousErrorRate: checkBound(
      errors,
      'rulesAndJudge.egregiousErrorRate',
      rules.egregiousErrorRate ?? d.rulesAndJudge.egregiousErrorRate,
      0.0001,
      0.001,
      d.rulesAndJudge.egregiousErrorRate,
    ),
    egregiousMinRate,
    egregiousMaxRate,
  };

  return {
    valid: errors.length === 0,
    errors,
    config: {
      version: typeof input.version === 'string' && input.version.length > 0 ? input.version : d.version,
      aeroAndCharge: aeroOut,
      shotBalance: shotOut,
      footworkAndAssist: footOut,
      rulesAndJudge: rulesOut,
    },
  };
}
