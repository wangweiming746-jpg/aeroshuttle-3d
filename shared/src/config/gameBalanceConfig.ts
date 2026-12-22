export interface AeroAndChargeBalanceConfig {
  universalChargeFullSec: number;
  maxBaselineOvershootM: number;
  maxSidelineOvershootM: number;
  clearApexMinM: number;
  clearApexMaxM: number;
  attackGoldenStart: number;
  attackGoldenEnd: number;
  netGoldenStart: number;
  netGoldenEnd: number;
}

export interface ShotBalanceConfig {
  smashMinContactHeightM: number;
  smashAutoHopBoostMinM: number;
  smashAutoHopBoostMaxM: number;
  backcourtSmashInsetM: number;
  smashSidelineInsetM: number;
  backcourtSmashMinClearanceM: number;
  backcourtSmashMaxClearanceM: number;
  netShotMinClearanceM: number;
  netShotMaxClearanceM: number;
  netShotMinSpinRadS: number;
  netShotMaxSpinRadS: number;
  hitReachHorizontalScale: number;
  hitReachMinYM: number;
  hitReachMaxYM: number;
  inputBufferSec: number;
  lateRescueWindowSec: number;
  /** Racket string tension in lbs (main tactical range 24–30 lbs, supported bounds 22–34 lbs) */
  stringTensionLbs: number;
}

export interface StringTensionModifiers {
  tensionLbs: number;
  sweetSpotToleranceScale: number;
  aimDispersionScale: number;
  acousticPitchMult: number;
  acousticBodyShelfDb: number;
  acousticCrispHighDb: number;
  acousticDecayScale: number;
}

export function computeStringTensionModifiers(tensionLbs: number): StringTensionModifiers {
  const safe = Number.isFinite(tensionLbs) ? Math.max(22, Math.min(34, tensionLbs)) : 26;
  const lowFactor = Math.max(0, Math.min(1, (26 - safe) / 2));
  const highFactor = Math.max(0, Math.min(1, (safe - 26) / 4));
  // Smooth pitch curve: 22->~0.945, 24->0.965, 26->1.000, 30->1.075, 34->~1.10
  let acousticPitchMult = 1.0;
  if (safe < 26) {
    acousticPitchMult = safe >= 24 ? 0.965 + ((safe - 24) / 2) * 0.035 : 0.945 + ((safe - 22) / 2) * 0.02;
  } else if (safe > 26) {
    acousticPitchMult = safe <= 30 ? 1.0 + ((safe - 26) / 4) * 0.075 : 1.075 + ((safe - 30) / 4) * 0.025;
  }
  return {
    tensionLbs: safe,
    sweetSpotToleranceScale: 1 + 0.02 * lowFactor - 0.02 * highFactor,
    aimDispersionScale: 1 - 0.04 * highFactor + 0.015 * lowFactor,
    acousticPitchMult,
    acousticBodyShelfDb: 2.5 * lowFactor - 1.5 * highFactor,
    acousticCrispHighDb: -1.0 * lowFactor + 2.5 * highFactor,
    acousticDecayScale: 1 + 0.1 * lowFactor - 0.14 * highFactor,
  };
}

export interface FootworkAndAssistBalanceConfig {
  splitStepBoostWindowSec: number;
  assistDeadzoneM: number;
  assistSmoothDecelOuterM: number;
  assistHysteresisM: number;
}

export type AiDifficulty = 'NOVICE' | 'INTERMEDIATE' | 'PRO' | 'MASTER';

export interface AiDifficultyProfileConfig {
  reactionDelayMs: number;
  moveSpeedMult: number;
  sidelineInsetM: number;
  smashConvertRate: number;
  minNetClearanceM: number;
  netShotMinClearanceM: number;
  unforcedNetFaultMaxRate: number;
  recoveryDelaySec: number;
  sweetSpotJitter: number;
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
  aiDifficultyProfiles: Record<AiDifficulty, AiDifficultyProfileConfig>;
}

export const AI_DIFFICULTY_PROFILES_DEFAULT: Record<AiDifficulty, AiDifficultyProfileConfig> = {
  NOVICE: {
    reactionDelayMs: 320,
    moveSpeedMult: 0.72,
    sidelineInsetM: 0.9,
    smashConvertRate: 0.15,
    minNetClearanceM: 0.16,
    netShotMinClearanceM: 0.08,
    unforcedNetFaultMaxRate: 0.06,
    recoveryDelaySec: 0.35,
    sweetSpotJitter: 0.32,
  },
  INTERMEDIATE: {
    reactionDelayMs: 210,
    moveSpeedMult: 0.85,
    sidelineInsetM: 0.55,
    smashConvertRate: 0.42,
    minNetClearanceM: 0.12,
    netShotMinClearanceM: 0.07,
    unforcedNetFaultMaxRate: 0.035,
    recoveryDelaySec: 0.16,
    sweetSpotJitter: 0.2,
  },
  PRO: {
    reactionDelayMs: 125,
    moveSpeedMult: 0.95,
    sidelineInsetM: 0.38,
    smashConvertRate: 0.7,
    minNetClearanceM: 0.1,
    netShotMinClearanceM: 0.06,
    unforcedNetFaultMaxRate: 0.015,
    recoveryDelaySec: 0.06,
    sweetSpotJitter: 0.06,
  },
  MASTER: {
    reactionDelayMs: 65,
    moveSpeedMult: 1.0,
    sidelineInsetM: 0.32,
    smashConvertRate: 0.9,
    minNetClearanceM: 0.08,
    netShotMinClearanceM: 0.05,
    unforcedNetFaultMaxRate: 0.005,
    recoveryDelaySec: 0.0,
    sweetSpotJitter: 0.025,
  },
};

export const DEFAULT_GAME_BALANCE_CONFIG: GameBalanceConfig = {
  version: 'm7.2.0',
  aeroAndCharge: {
    universalChargeFullSec: 0.65,
    maxBaselineOvershootM: 0.35,
    maxSidelineOvershootM: 0.35,
    clearApexMinM: 6.5,
    clearApexMaxM: 9.2,
    attackGoldenStart: 0.45,
    attackGoldenEnd: 0.95,
    netGoldenStart: 0.0,
    netGoldenEnd: 0.5,
  },
  shotBalance: {
    smashMinContactHeightM: 1.55,
    smashAutoHopBoostMinM: 0.25,
    smashAutoHopBoostMaxM: 0.45,
    backcourtSmashInsetM: 0.55,
    smashSidelineInsetM: 0.35,
    backcourtSmashMinClearanceM: 0.045,
    backcourtSmashMaxClearanceM: 0.075,
    netShotMinClearanceM: 0.025,
    netShotMaxClearanceM: 0.09,
    netShotMinSpinRadS: 35,
    netShotMaxSpinRadS: 85,
    hitReachHorizontalScale: 1.45,
    hitReachMinYM: 0.25,
    hitReachMaxYM: 3.25,
    inputBufferSec: 0.18,
    lateRescueWindowSec: 0.1,
    stringTensionLbs: 26,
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
  aiDifficultyProfiles: {
    NOVICE: { ...AI_DIFFICULTY_PROFILES_DEFAULT.NOVICE },
    INTERMEDIATE: { ...AI_DIFFICULTY_PROFILES_DEFAULT.INTERMEDIATE },
    PRO: { ...AI_DIFFICULTY_PROFILES_DEFAULT.PRO },
    MASTER: { ...AI_DIFFICULTY_PROFILES_DEFAULT.MASTER },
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
    aiDifficultyProfiles: {
      NOVICE: { ...src.aiDifficultyProfiles.NOVICE },
      INTERMEDIATE: { ...src.aiDifficultyProfiles.INTERMEDIATE },
      PRO: { ...src.aiDifficultyProfiles.PRO },
      MASTER: { ...src.aiDifficultyProfiles.MASTER },
    },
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

export function getActiveStringTensionLbs(): number {
  return activeBalanceConfig.shotBalance.stringTensionLbs;
}

export function setActiveStringTensionLbs(tensionLbs: number): StringTensionModifiers {
  const clamped = Number.isFinite(tensionLbs) ? Math.max(22, Math.min(34, tensionLbs)) : 26;
  activeBalanceConfig.shotBalance.stringTensionLbs = clamped;
  return computeStringTensionModifiers(clamped);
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
    aiDifficultyProfiles: Partial<Record<AiDifficulty, Partial<AiDifficultyProfileConfig>>>;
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
    attackGoldenStart: checkBound(
      errors,
      'aeroAndCharge.attackGoldenStart',
      aero.attackGoldenStart ?? d.aeroAndCharge.attackGoldenStart,
      0.1,
      0.85,
      d.aeroAndCharge.attackGoldenStart,
    ),
    attackGoldenEnd: checkBound(
      errors,
      'aeroAndCharge.attackGoldenEnd',
      aero.attackGoldenEnd ?? d.aeroAndCharge.attackGoldenEnd,
      0.4,
      0.98,
      d.aeroAndCharge.attackGoldenEnd,
    ),
    netGoldenStart: checkBound(
      errors,
      'aeroAndCharge.netGoldenStart',
      aero.netGoldenStart ?? d.aeroAndCharge.netGoldenStart,
      0.0,
      0.35,
      d.aeroAndCharge.netGoldenStart,
    ),
    netGoldenEnd: checkBound(
      errors,
      'aeroAndCharge.netGoldenEnd',
      aero.netGoldenEnd ?? d.aeroAndCharge.netGoldenEnd,
      0.2,
      0.8,
      d.aeroAndCharge.netGoldenEnd,
    ),
  };
  if (aeroOut.clearApexMinM > aeroOut.clearApexMaxM) {
    errors.push('aeroAndCharge.clearApexMinM cannot exceed clearApexMaxM');
    aeroOut.clearApexMinM = Math.min(aeroOut.clearApexMinM, aeroOut.clearApexMaxM);
  }
  if (aeroOut.attackGoldenStart > aeroOut.attackGoldenEnd) {
    errors.push('aeroAndCharge.attackGoldenStart cannot exceed attackGoldenEnd');
    aeroOut.attackGoldenStart = Math.min(aeroOut.attackGoldenStart, aeroOut.attackGoldenEnd);
  }
  if (aeroOut.netGoldenStart > aeroOut.netGoldenEnd) {
    errors.push('aeroAndCharge.netGoldenStart cannot exceed netGoldenEnd');
    aeroOut.netGoldenStart = Math.min(aeroOut.netGoldenStart, aeroOut.netGoldenEnd);
  }

  const shotOut: ShotBalanceConfig = {
    smashMinContactHeightM: checkBound(
      errors,
      'shotBalance.smashMinContactHeightM',
      shot.smashMinContactHeightM ?? d.shotBalance.smashMinContactHeightM,
      1.2,
      2.3,
      d.shotBalance.smashMinContactHeightM,
    ),
    smashAutoHopBoostMinM: checkBound(
      errors,
      'shotBalance.smashAutoHopBoostMinM',
      shot.smashAutoHopBoostMinM ?? d.shotBalance.smashAutoHopBoostMinM,
      0.0,
      0.6,
      d.shotBalance.smashAutoHopBoostMinM,
    ),
    smashAutoHopBoostMaxM: checkBound(
      errors,
      'shotBalance.smashAutoHopBoostMaxM',
      shot.smashAutoHopBoostMaxM ?? d.shotBalance.smashAutoHopBoostMaxM,
      0.1,
      0.8,
      d.shotBalance.smashAutoHopBoostMaxM,
    ),
    backcourtSmashInsetM: checkBound(
      errors,
      'shotBalance.backcourtSmashInsetM',
      shot.backcourtSmashInsetM ?? d.shotBalance.backcourtSmashInsetM,
      0.05,
      0.9,
      d.shotBalance.backcourtSmashInsetM,
    ),
    smashSidelineInsetM: checkBound(
      errors,
      'shotBalance.smashSidelineInsetM',
      shot.smashSidelineInsetM ?? d.shotBalance.smashSidelineInsetM,
      0.05,
      0.7,
      d.shotBalance.smashSidelineInsetM,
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
    hitReachHorizontalScale: checkBound(
      errors,
      'shotBalance.hitReachHorizontalScale',
      shot.hitReachHorizontalScale ?? d.shotBalance.hitReachHorizontalScale,
      1.0,
      1.75,
      d.shotBalance.hitReachHorizontalScale,
    ),
    hitReachMinYM: checkBound(
      errors,
      'shotBalance.hitReachMinYM',
      shot.hitReachMinYM ?? d.shotBalance.hitReachMinYM,
      0.05,
      0.6,
      d.shotBalance.hitReachMinYM,
    ),
    hitReachMaxYM: checkBound(
      errors,
      'shotBalance.hitReachMaxYM',
      shot.hitReachMaxYM ?? d.shotBalance.hitReachMaxYM,
      2.6,
      3.8,
      d.shotBalance.hitReachMaxYM,
    ),
    inputBufferSec: checkBound(
      errors,
      'shotBalance.inputBufferSec',
      shot.inputBufferSec ?? d.shotBalance.inputBufferSec,
      0.05,
      0.35,
      d.shotBalance.inputBufferSec,
    ),
    lateRescueWindowSec: checkBound(
      errors,
      'shotBalance.lateRescueWindowSec',
      shot.lateRescueWindowSec ?? d.shotBalance.lateRescueWindowSec,
      0.0,
      0.25,
      d.shotBalance.lateRescueWindowSec,
    ),
    stringTensionLbs: checkBound(
      errors,
      'shotBalance.stringTensionLbs',
      shot.stringTensionLbs ?? d.shotBalance.stringTensionLbs,
      22,
      34,
      d.shotBalance.stringTensionLbs,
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

  const aiIn = input.aiDifficultyProfiles ?? {};
  const sanitizeTier = (tier: AiDifficulty): AiDifficultyProfileConfig => {
    const def = d.aiDifficultyProfiles[tier];
    const src = aiIn[tier] ?? {};
    return {
      reactionDelayMs: checkBound(errors, `ai.${tier}.reactionDelayMs`, src.reactionDelayMs ?? def.reactionDelayMs, 40, 600, def.reactionDelayMs),
      moveSpeedMult: checkBound(errors, `ai.${tier}.moveSpeedMult`, src.moveSpeedMult ?? def.moveSpeedMult, 0.5, 1.0, def.moveSpeedMult),
      sidelineInsetM: checkBound(errors, `ai.${tier}.sidelineInsetM`, src.sidelineInsetM ?? def.sidelineInsetM, 0.05, 1.5, def.sidelineInsetM),
      smashConvertRate: checkBound(errors, `ai.${tier}.smashConvertRate`, src.smashConvertRate ?? def.smashConvertRate, 0, 1, def.smashConvertRate),
      minNetClearanceM: checkBound(errors, `ai.${tier}.minNetClearanceM`, src.minNetClearanceM ?? def.minNetClearanceM, 0.04, 0.4, def.minNetClearanceM),
      netShotMinClearanceM: checkBound(errors, `ai.${tier}.netShotMinClearanceM`, src.netShotMinClearanceM ?? def.netShotMinClearanceM, 0.02, 0.25, def.netShotMinClearanceM),
      unforcedNetFaultMaxRate: checkBound(errors, `ai.${tier}.unforcedNetFaultMaxRate`, src.unforcedNetFaultMaxRate ?? def.unforcedNetFaultMaxRate, 0, 0.2, def.unforcedNetFaultMaxRate),
      recoveryDelaySec: checkBound(errors, `ai.${tier}.recoveryDelaySec`, src.recoveryDelaySec ?? def.recoveryDelaySec, 0, 0.8, def.recoveryDelaySec),
      sweetSpotJitter: checkBound(errors, `ai.${tier}.sweetSpotJitter`, src.sweetSpotJitter ?? def.sweetSpotJitter, 0, 0.5, def.sweetSpotJitter),
    };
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
      aiDifficultyProfiles: {
        NOVICE: sanitizeTier('NOVICE'),
        INTERMEDIATE: sanitizeTier('INTERMEDIATE'),
        PRO: sanitizeTier('PRO'),
        MASTER: sanitizeTier('MASTER'),
      },
    },
  };
}
