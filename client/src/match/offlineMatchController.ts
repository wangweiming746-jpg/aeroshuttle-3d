import {
  ARCADE_ENERGY_GAINS,
  BWF_COURT,
  BWF_SHUTTLE,
  BwfMatchStateMachine,
  DEFAULT_EGREGIOUS_ERROR_RATE,
  DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
  DIVE_REACH,
  FIXED_DT,
  LUNGE_REACH,
  NORMAL_REACH,
  RallyTrajectoryRecorder,
  SWING_WHIFF_STAMINA_COST,
  SparringAI,
  UNIVERSAL_CHARGE_FULL_SEC,
  Vec3Math,
  addArcadeEnergy,
  applyMeteorSmashModifier,
  canLocalPlayerChallenge,
  canStartCharge,
  canTriggerUltimate,
  clampEgregiousErrorRate,
  computeContactSweetSpotOffset,
  computeMirageClonePositions,
  computeMirageDecoyPositions,
  consumeArcadeEnergy,
  createActiveUltimate,
  createArcadeEnergyState,
  createArmedUltimate,
  createMatchRuleConfig,
  createPlayerState,
  createShuttleState,
  createSwingState,
  getActiveBalanceConfig,
  getGaleShiftWindVector,
  getRacketPhysicsModifiers,
  getSwingCooldownProgress,
  getTimeFreezeScales,
  intentToTacticalCategory,
  isPlayerJumpAirborne,
  isSwingLocked,
  normalizeChargeFromHold,
  notifySwingHitConnected,
  predictShuttleLookahead,
  requestSwing,
  resetSwingState,
  resolveContextualShot,
  resolveRacketHit,
  resolveServePreview,
  resolveServeTarget,
  resolveWind,
  shouldAIChallenge,
  slotToTeam,
  stepActiveUltimate,
  stepArmedUltimate,
  stepPhantomDropModifier,
  stepPlayerFootwork,
  stepShuttle,
  stepSwingState,
  type AIDifficulty,
  type ActiveUltimateState,
  type ArcadeEnergyState,
  type ArcadeUltimateId,
  type ArcadeWeaponId,
  type ArmedUltimateState,
  type ChargeZone,
  type CompetitorId,
  type ContextualShotDecision,
  type FootworkAction,
  type FootworkAssistMode,
  type GamePlayMode,
  type HawkEyeChallengeOutcome,
  type HitQuality,
  type HitResolutionResult,
  type LineJudgeCallResult,
  type LineJudgeMode,
  type MatchMode,
  type MatchRuleState,
  type PlayerMoveInput,
  type PlayerSlotId,
  type PlayerState,
  type PointEligibilityEvent,
  type PointReasonCode,
  type RacketModelId,
  type RacketPhysicsModifiers,
  type RulePresetId,
  type ServiceCourt,
  type ShotCategory,
  type ShotIntent,
  type ShuttleSimOptions,
  type ShuttleState,
  type SplitStepStatus,
  type SwingLockContext,
  type SwingState,
  type TacticalShotCategory,
  type Vec3,
} from '@aeroshuttle/shared';
import type { SpatialAudioEvent } from '../audio/spatialAudio.js';
import {
  FootworkAssistEngine,
  type FootworkAssistOutput,
} from '../assist/footworkAssist.js';
import type { PlayerFrameInput } from '../input/inputManager.js';
import type { GhostSnapshot, TrailSample } from '../sandbox/sandboxController.js';

export type MatchPhase =
  | 'SERVE_READY'
  | 'IN_RALLY'
  | 'POINT_SCORED'
  | 'CHALLENGE_WINDOW'
  | 'HAWKEYE_REPLAY'
  | 'INTERVAL'
  | 'GAME_END_SUMMARY'
  | 'MATCH_OVER';

export interface GameEndSummary {
  gameNumber: number;
  winner: 'human' | 'ai';
  humanScore: number;
  aiScore: number;
  humanGamesWon: number;
  aiGamesWon: number;
  humanWinners: number;
  aiErrors: number;
  longestRally: number;
  sidesWillSwap: boolean;
}

export interface MatchEndSummary {
  winner: 'human' | 'ai';
  humanGamesWon: number;
  aiGamesWon: number;
  gameScores: Array<{
    game: number;
    human: number;
    ai: number;
    winner: 'human' | 'ai';
  }>;
  totalHumanWinners: number;
  totalAiErrors: number;
  longestRally: number;
}

export interface HitFeedbackInfo {
  quality: HitQuality;
  shotCategory: ShotCategory;
  launchSpeedMs: number;
  launchSpeedKmh: number;
  spinRadPerSec: number;
  sweetSpotOffset: number;
  hitter: 'human' | 'ai';
  hitterSlotId?: PlayerSlotId;
  ageSec: number;
}

export interface HawkEyeReplayState {
  outcome: HawkEyeChallengeOutcome;
  elapsedSec: number;
  durationSec: number;
  stage: 1 | 2 | 3;
}

export interface MatchHUDState {
  phase: MatchPhase;
  matchMode: MatchMode;
  server: 'human' | 'ai';
  activeServerSlot: PlayerSlotId;
  activeReceiverSlot: PlayerSlotId;
  isHumanTurnToServe: boolean;
  doublesCourtSide: Record<PlayerSlotId, ServiceCourt>;
  rulePresetId: RulePresetId;
  ruleLabel: string;
  lineJudgeMode: LineJudgeMode;
  egregiousErrorRate: number;
  currentGame: number;
  humanGamesWon: number;
  aiGamesWon: number;
  humanScore: number;
  aiScore: number;
  humanChallenges: number;
  aiChallenges: number;
  sidesSwapped: boolean;
  windZ: number;
  rallyCount: number;
  gameLongestRally: number;
  gameHumanWinners?: number;
  gameAiErrors?: number;
  pointBanner: string | null;
  lineJudgeAnnouncement: string | null;
  challengeWindowSecRemaining: number;
  canHumanChallenge: boolean;
  lastPoint: PointEligibilityEvent | null;
  lastLineCall: LineJudgeCallResult | null;
  hawkEyeReplay: HawkEyeReplayState | null;
  intervalBanner: string | null;
  gameEndSummary: GameEndSummary | null;
  matchEndSummary: MatchEndSummary | null;
  matchWinner: 'human' | 'ai' | null;
  humanBurstStamina: number;
  humanFatigue: number;
  splitStepStatus: SplitStepStatus;
  splitStepBoostMs: number;
  footworkAction: FootworkAction;
  recoveryRatio: number;
  isHoldingSwing: boolean;
  holdChargeRatio: number;
  holdShotCategory: TacticalShotCategory | null;
  previewContextualShot: ContextualShotDecision | null;
  holdPreviewLabel: string | null;
  holdGoldenRange: [number, number];
  holdChargeZone: ChargeZone;
  lastHitFeedback: HitFeedbackInfo | null;
  shuttleSpeedKmh: number;
  aiDifficulty: AIDifficulty;
  gamepadConnected: boolean;
  assistMode: FootworkAssistMode;
  autoSplitEnabled: boolean;
  doublesOwnership: 'mine' | 'partner' | null;
  playMode?: GamePlayMode;
  arcadeEnergy?: ArcadeEnergyState;
  humanUltimateReady?: boolean;
  armedUltimate?: ArmedUltimateState | null;
  activeUltimate?: ActiveUltimateState | null;
  equippedUltimateId?: ArcadeUltimateId;
  mirageDecoyPositions?: [Vec3, Vec3] | null;
  mirageClonePositions?: [Vec3, Vec3, Vec3] | null;
  lastPointUsedUltimate?: boolean;
  swingCooldownRatio?: number;
  swingIsWhiff?: boolean;
  swingLocked?: boolean;
}

const ALL_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerA2', 'playerB1', 'playerB2'];
const SINGLES_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerB1'];

const NON_CHALLENGEABLE_PAUSE_SEC = 1.35;
const AUTO_SKIP_POINT_PAUSE_SEC = 1.2;
export const HAWKEYE_REPLAY_TOTAL_SEC = 5.4;

export interface GroundRippleEvent {
  pos: Vec3;
  inBounds: boolean;
}

export class OfflineMatchController {
  private simTime = 0;
  private accumulator = 0;
  private phase: MatchPhase = 'SERVE_READY';
  private matchMode: MatchMode;
  private lastHitterTeam: CompetitorId = 'playerA';
  private lastTeamShotWasHighDefense = false;
  private isServeFlight = false;

  private readonly ruleMachine: BwfMatchStateMachine;
  private readonly trajectoryRecorder = new RallyTrajectoryRecorder();
  private readonly assistEngine = new FootworkAssistEngine('standard', true);
  private readonly audioEvents: SpatialAudioEvent[] = [];
  private readonly groundRipples: GroundRippleEvent[] = [];
  private lateRescueRemaining = 0;
  private wasShuttleNearHuman = false;
  private baseWind: Vec3 = { x: 0, y: 0, z: 1.2 };
  private lastAssistOutput: FootworkAssistOutput | null = null;
  private lastHumanShotTarget: Vec3 | null = null;

  private rallyId = 0;
  private rallyCount = 0;
  private challengeWindowRemaining = 0;
  private aiChallengeTimer = -1;
  private nonChallengePauseTimer = 0;
  private aiServeWaitTimer = 0.85;
  private pointBanner: string | null = '輪到你發球（右發球區）：左鍵偷發／中鍵高遠／右鍵短發';
  private lineJudgeAnnouncement: string | null = null;
  private intervalBanner: string | null = null;
  private gameEndSummary: GameEndSummary | null = null;
  private matchEndSummary: MatchEndSummary | null = null;

  private gameHumanWinners = 0;
  private gameAiErrors = 0;
  private gameLongestRally = 0;
  private matchHumanWinners = 0;
  private matchAiErrors = 0;
  private matchLongestRally = 0;

  private hawkEyeReplay: HawkEyeReplayState | null = null;
  private verdictCuePlayed = false;

  private players: Record<PlayerSlotId, PlayerState>;
  private readonly aiBots: Record<'playerA2' | 'playerB1' | 'playerB2', SparringAI>;
  private shuttle: ShuttleState;
  private axialSpinAngle = 0;

  private lastTeamHitTime: Record<CompetitorId, number> = { playerA: -999, playerB: -999 };
  private humanSwingState: SwingState = createSwingState();
  private humanSwingIntent: ShotIntent = 'attack';
  private humanSwingCategory: TacticalShotCategory | undefined = undefined;
  private humanSwingChargeLevel = 0;
  private humanSwingIsHoldRelease = false;
  private humanSwingInputMode: 'DESKTOP' | 'TOUCH' = 'DESKTOP';
  private humanSwingHoldSec = 0;
  private humanSwingSlice: Vec3 = { x: 0, y: 0, z: 0 };
  private humanAimTarget: Vec3 = { x: 0, y: 0, z: 4.5 };
  private humanHoldCategory: TacticalShotCategory | null = null;
  private humanLiveChargeLevel = 0;
  private humanLiveSlice: Vec3 = { x: 0, y: 0, z: 0 };

  private lastHitFeedback: HitFeedbackInfo | null = null;
  private lastHitFeedbackTime = -999;
  private trailPoints: TrailSample[] = [];
  private lastTrailTime = 0;
  private gamepadConnected = false;

  private debugModeCount = 0;
  private debugEdgeActive = false;
  private debugForceError = false;
  private debugForceBlunder = false;

  // M9 Dual-mode & Arcade Ultimate state (strictly isolated from REALISTIC mode)
  private playMode: GamePlayMode = 'ARCADE';
  private equippedRacketModifiers: RacketPhysicsModifiers | undefined = undefined;
  private equippedArcadeWeaponId: ArcadeWeaponId | null = null;
  private equippedUltimateId: ArcadeUltimateId = 'METEOR_SMASH';
  private aiUltimateId: ArcadeUltimateId = 'GALE_SHIFT';
  private arcadeEnergy: ArcadeEnergyState = createArcadeEnergyState();
  private armedUltimate: ArmedUltimateState | null = null;
  private activeUltimate: ActiveUltimateState | null = null;
  private mirageDecoyPositions: [Vec3, Vec3] | null = null;
  private mirageClonePositions: [Vec3, Vec3, Vec3] | null = null;
  private ultimateActivatedThisTick: ActiveUltimateState | null = null;
  private lastPointUsedUltimate = false;
  private lastCountedHitKey = '';

  constructor(
    difficulty: AIDifficulty = 'normal',
    presetId: RulePresetId = 'BWF_21',
    lineJudgeMode: LineJudgeMode = 'realistic',
    matchMode: MatchMode = 'singles',
  ) {
    this.matchMode = matchMode;
    this.aiBots = {
      playerA2: new SparringAI(difficulty),
      playerB1: new SparringAI(difficulty),
      playerB2: new SparringAI(difficulty),
    };
    this.ruleMachine = new BwfMatchStateMachine(
      createMatchRuleConfig(presetId, { lineJudgeMode, matchMode }),
    );
    this.players = {
      playerA1: createPlayerState('playerA1', -1, { x: -0.85, y: 0, z: -2.45 }),
      playerA2: createPlayerState('playerA2', -1, { x: 0.85, y: 0, z: -4.2 }),
      playerB1: createPlayerState('playerB1', 1, { x: 0.85, y: 0, z: 2.55 }),
      playerB2: createPlayerState('playerB2', 1, { x: -0.85, y: 0, z: 4.2 }),
    };
    this.shuttle = this.makeServeReadyShuttle('playerA1');
    this.prepareNextPoint();
  }

  public configureMatch(
    presetId: RulePresetId,
    lineJudgeMode: LineJudgeMode,
    difficulty?: AIDifficulty,
    matchMode?: MatchMode,
    egregiousErrorRate?: number,
  ): void {
    if (difficulty) {
      this.setAIDifficulty(difficulty);
    }
    if (matchMode) {
      this.matchMode = matchMode;
    }
    const prevRate = this.ruleMachine.getState().config.lineJudge.egregiousErrorRate;
    const blunderRate = clampEgregiousErrorRate(egregiousErrorRate ?? prevRate ?? DEFAULT_EGREGIOUS_ERROR_RATE);
    this.ruleMachine.reset(
      createMatchRuleConfig(presetId, {
        lineJudgeMode,
        matchMode: this.matchMode,
        lineJudge: {
          egregiousMaxDistanceMm: DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
          egregiousErrorRate: blunderRate,
        },
      }),
    );
    this.hawkEyeReplay = null;
    this.intervalBanner = null;
    this.gameEndSummary = null;
    this.matchEndSummary = null;
    this.gameHumanWinners = 0;
    this.gameAiErrors = 0;
    this.gameLongestRally = 0;
    this.matchHumanWinners = 0;
    this.matchAiErrors = 0;
    this.matchLongestRally = 0;
    this.lineJudgeAnnouncement = null;
    this.debugEdgeActive = false;
    this.debugForceError = false;
    this.debugForceBlunder = false;
    this.prepareNextPoint();
  }

  public setAIDifficulty(difficulty: AIDifficulty): void {
    this.aiBots.playerA2.setDifficulty(difficulty);
    this.aiBots.playerB1.setDifficulty(difficulty);
    this.aiBots.playerB2.setDifficulty(difficulty);
  }

  public getAIDifficulty(): AIDifficulty {
    return this.aiBots.playerB1.getDifficulty();
  }

  public getMatchMode(): MatchMode {
    return this.matchMode;
  }

  public setPlayMode(mode: GamePlayMode): void {
    this.playMode = mode;
    this.arcadeEnergy = createArcadeEnergyState();
    this.armedUltimate = null;
    this.activeUltimate = null;
    this.mirageDecoyPositions = null;
    this.mirageClonePositions = null;
  }

  public getPlayMode(): GamePlayMode {
    return this.playMode;
  }

  public setEquipment(params: {
    racketId?: RacketModelId | null;
    applyRacketMods?: boolean;
    arcadeWeaponId?: ArcadeWeaponId | null;
    ultimateId?: ArcadeUltimateId;
  }): void {
    if (params.applyRacketMods && params.racketId) {
      this.equippedRacketModifiers = getRacketPhysicsModifiers(params.racketId);
    } else if (params.applyRacketMods === false) {
      this.equippedRacketModifiers = undefined;
    }
    if (params.arcadeWeaponId !== undefined) {
      this.equippedArcadeWeaponId = params.arcadeWeaponId;
    }
    if (params.ultimateId) {
      this.equippedUltimateId = params.ultimateId;
    }
  }

  public getEquippedArcadeWeaponId(): ArcadeWeaponId | null {
    return this.equippedArcadeWeaponId;
  }

  public configureCustomMatch(params: {
    targetPoints: number;
    bestOfGames: number;
    aiDifficulty: AIDifficulty;
    hawkEyeEnabled: boolean;
    windEnabled: boolean;
    windStrengthZ: number;
    playMode: GamePlayMode;
    matchMode?: MatchMode;
  }): void {
    this.setPlayMode(params.playMode);
    this.setAIDifficulty(params.aiDifficulty);
    if (params.matchMode) {
      this.matchMode = params.matchMode;
    }
    this.baseWind = { x: 0, y: 0, z: params.windEnabled ? params.windStrengthZ : 0 };
    const gamesToWin = Math.max(1, Math.ceil(params.bestOfGames / 2));
    const capPoints = params.targetPoints + 6;
    const presetId: RulePresetId =
      params.targetPoints >= 21 ? 'BWF_21' : params.targetPoints >= 15 ? 'BWF_15' : 'BWF_11_SINGLE';
    this.ruleMachine.reset(
      createMatchRuleConfig(presetId, {
        label: `${params.targetPoints} 分制${params.bestOfGames > 1 ? `（${params.bestOfGames}戰${gamesToWin}勝）` : '（單局）'}`,
        matchMode: this.matchMode,
        bestOfGames: params.bestOfGames,
        gamesToWin,
        targetPoints: params.targetPoints,
        deuceThreshold: params.targetPoints - 1,
        capPoints,
        intervalPoints: Math.ceil(params.targetPoints / 2),
        decidingGameChangeEndsPoints: Math.ceil(params.targetPoints / 2),
        hawkEyeEnabled: params.hawkEyeEnabled,
        windEnabled: params.windEnabled,
        challengesPerGame: params.hawkEyeEnabled ? 2 : 0,
      }),
    );
    this.hawkEyeReplay = null;
    this.intervalBanner = null;
    this.gameEndSummary = null;
    this.matchEndSummary = null;
    this.gameHumanWinners = 0;
    this.gameAiErrors = 0;
    this.gameLongestRally = 0;
    this.matchHumanWinners = 0;
    this.matchAiErrors = 0;
    this.matchLongestRally = 0;
    this.lineJudgeAnnouncement = null;
    this.debugEdgeActive = false;
    this.prepareNextPoint();
  }

  public triggerHumanUltimate(): boolean {
    if (this.playMode !== 'ARCADE') return false;
    if (this.phase !== 'IN_RALLY' && this.phase !== 'SERVE_READY') return false;
    if (this.armedUltimate) return false;
    if (!canTriggerUltimate(this.arcadeEnergy, 'human')) return false;
    // M9.2: Arm next valid strike (8 s window); energy stays 100% until actual shuttle impact
    this.armedUltimate = createArmedUltimate(this.equippedUltimateId, 'human');
    return true;
  }

  public consumeUltimateActivatedEvent(): ActiveUltimateState | null {
    const evt = this.ultimateActivatedThisTick;
    this.ultimateActivatedThisTick = null;
    return evt;
  }

  private activateUltimate(id: ArcadeUltimateId, caster: 'human' | 'ai'): void {
    this.arcadeEnergy = consumeArcadeEnergy(this.arcadeEnergy, caster);
    const casterSide = this.ruleMachine.getCompetitorSide(caster === 'human' ? 'playerA' : 'playerB');
    const created = createActiveUltimate(id, caster, casterSide);
    this.activeUltimate = created;
    this.ultimateActivatedThisTick = created;
    this.lastPointUsedUltimate = true;

    if (id === 'METEOR_SMASH') {
      this.shuttle = applyMeteorSmashModifier(this.shuttle, casterSide);
      const nextSpd = Vec3Math.length(this.shuttle.velocity);
      if (this.lastHitFeedback) {
        this.lastHitFeedback.launchSpeedMs = nextSpd;
        this.lastHitFeedback.launchSpeedKmh = nextSpd * 3.6;
      }
      for (let i = this.audioEvents.length - 1; i >= 0; i--) {
        const ev = this.audioEvents[i];
        if (ev.type === 'hit') {
          this.audioEvents[i] = {
            ...ev,
            speedMs: Math.max(ev.speedMs, nextSpd),
            quality: 'sweet_spot',
            shotCategory: 'jump_smash',
          };
          break;
        }
      }
    } else if (id === 'MIRAGE_SHUTTLE') {
      this.mirageClonePositions = computeMirageClonePositions(this.shuttle, 0);
      this.mirageDecoyPositions = computeMirageDecoyPositions(this.shuttle, 0);
    }
  }

  public setAssistMode(mode: FootworkAssistMode): void {
    this.assistEngine.setMode(mode);
  }

  public getAssistMode(): FootworkAssistMode {
    return this.assistEngine.getMode();
  }

  public cycleAssistMode(): FootworkAssistMode {
    return this.assistEngine.cycleMode();
  }

  public setAutoSplitEnabled(enabled: boolean): void {
    this.assistEngine.setAutoSplitEnabled(enabled);
  }

  public isAutoSplitEnabled(): boolean {
    return this.assistEngine.isAutoSplitEnabled();
  }

  public getLastAssistOutput(): FootworkAssistOutput | null {
    return this.lastAssistOutput;
  }

  public getRuleState(): MatchRuleState {
    return this.ruleMachine.getState();
  }

  public getHumanPlayer(): PlayerState {
    return this.players.playerA1;
  }

  public getAIPlayer(): PlayerState {
    return this.players.playerB1;
  }

  public getRosterPlayers(): Array<{
    slot: PlayerSlotId;
    state: PlayerState;
    roleBadge: 'server' | 'receiver' | 'none';
  }> {
    const rs = this.ruleMachine.getState();
    const active = this.matchMode === 'doubles' ? ALL_SLOTS : SINGLES_SLOTS;
    return active.map((slot) => ({
      slot,
      state: this.players[slot],
      roleBadge:
        this.phase === 'SERVE_READY'
          ? slot === rs.activeServerSlot
            ? 'server'
            : slot === rs.activeReceiverSlot
              ? 'receiver'
              : 'none'
          : 'none',
    }));
  }

  public consumeAudioEvents(): SpatialAudioEvent[] {
    if (this.audioEvents.length === 0) {
      return [];
    }
    return this.audioEvents.splice(0, this.audioEvents.length);
  }

  public getShuttle(): ShuttleState {
    return this.shuttle;
  }

  public getAxialSpinAngle(): number {
    return this.axialSpinAngle;
  }

  public getTrailPoints(): readonly TrailSample[] {
    return this.trailPoints;
  }

  public getGhostSnapshots(): readonly GhostSnapshot[] {
    return [];
  }

  public getPhase(): MatchPhase {
    return this.phase;
  }

  public resetMatch(): void {
    this.ruleMachine.reset();
    this.hawkEyeReplay = null;
    this.intervalBanner = null;
    this.gameEndSummary = null;
    this.matchEndSummary = null;
    this.gameHumanWinners = 0;
    this.gameAiErrors = 0;
    this.gameLongestRally = 0;
    this.matchHumanWinners = 0;
    this.matchAiErrors = 0;
    this.matchLongestRally = 0;
    this.lineJudgeAnnouncement = null;
    this.debugEdgeActive = false;
    this.prepareNextPoint();
  }

  public restartRallyServe(): void {
    if (this.phase === 'HAWKEYE_REPLAY') {
      return;
    }
    this.hawkEyeReplay = null;
    this.debugEdgeActive = false;
    this.prepareNextPoint();
  }

  public setBaseWind(wind: Vec3): void {
    this.baseWind = Vec3Math.clone(wind);
  }

  public getBaseWind(): Vec3 {
    return Vec3Math.clone(this.baseWind);
  }

  private getEffectiveSimOptions(): ShuttleSimOptions {
    const mult = this.ruleMachine.getState().windMultiplier;
    const base = {
      x: this.baseWind.x * mult,
      y: 0,
      z: this.baseWind.z * mult,
    };
    const wind =
      this.playMode === 'ARCADE'
        ? getGaleShiftWindVector(this.activeUltimate, base)
        : base;
    return {
      wind,
      stopOnGround: true,
    };
  }

  private makeServeReadyShuttle(serverSlot: PlayerSlotId): ShuttleState {
    const p = this.players[serverSlot];
    const forwardZ = -p.side;
    return createShuttleState({
      position: {
        x: p.position.x + 0.15 * p.side,
        y: 1.02,
        z: p.position.z + 0.34 * forwardZ,
      },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.15, z: forwardZ },
      time: this.simTime,
    });
  }

  private prepareNextPoint(): void {
    const rs = this.ruleMachine.getState();
    if (rs.matchWinner) {
      this.phase = 'MATCH_OVER';
      this.pointBanner =
        rs.matchWinner === 'playerA' ? '恭喜！你方贏得整場比賽！' : '比賽結束，對手贏得本場勝利';
      return;
    }

    const sideA = this.ruleMachine.getCompetitorSide('playerA');
    const sideB = this.ruleMachine.getCompetitorSide('playerB');
    const serverTeam = rs.server;
    const serverSlot = rs.activeServerSlot;
    const receiverSlot = rs.activeReceiverSlot;
    const serviceCourt = this.ruleMachine.getServerServiceCourt();

    if (this.matchMode === 'singles') {
      const rightSign = serviceCourt === 'right' ? 1 : -1;
      const serverSide = serverTeam === 'playerA' ? sideA : sideB;
      const serverX = serverSide * rightSign * 0.85;
      const receiverX = -serverX;

      this.players.playerA1 = {
        ...createPlayerState('playerA1', sideA, {
          x: serverTeam === 'playerA' ? serverX : receiverX,
          y: 0,
          z: sideA * 2.45,
        }),
        burstStamina: Math.max(82, this.players.playerA1.burstStamina),
        fatigue: this.players.playerA1.fatigue,
      };
      this.players.playerB1 = {
        ...createPlayerState('playerB1', sideB, {
          x: serverTeam === 'playerB' ? serverX : receiverX,
          y: 0,
          z: sideB * 2.45,
        }),
        burstStamina: Math.max(85, this.players.playerB1.burstStamina),
        fatigue: this.players.playerB1.fatigue,
      };
    } else {
      for (const s of ALL_SLOTS) {
        const team = slotToTeam(s);
        const side = team === 'playerA' ? sideA : sideB;
        const boxSign = rs.doublesCourtSide[s] === 'right' ? 1 : -1;
        const isActiveServer = s === serverSlot;
        const isActiveReceiver = s === receiverSlot;
        const depth = isActiveServer ? 2.35 : isActiveReceiver ? 3.25 : team === serverTeam ? 4.4 : 4.2;
        const xCoord = side * boxSign * (isActiveServer ? 0.9 : 1.35);

        this.players[s] = {
          ...createPlayerState(s, side, { x: xCoord, y: 0, z: side * depth }),
          burstStamina: Math.max(82, this.players[s].burstStamina),
          fatigue: this.players[s].fatigue,
        };
      }
    }

    this.aiBots.playerA2.reset();
    this.aiBots.playerB1.reset();
    this.aiBots.playerB2.reset();
    this.assistEngine.resetRally();
    this.lastAssistOutput = null;
    this.lastHumanShotTarget = null;
    this.trajectoryRecorder.clear();
    this.armedUltimate = null;
    this.activeUltimate = null;
    this.mirageDecoyPositions = null;
    this.mirageClonePositions = null;
    this.lastPointUsedUltimate = false;
    this.lastCountedHitKey = '';
    this.phase = 'SERVE_READY';
    this.rallyId += 1;
    this.rallyCount = 0;
    this.isServeFlight = false;
    this.lastTeamShotWasHighDefense = false;
    this.trailPoints = [];
    this.humanSwingState = resetSwingState(this.humanSwingState);
    this.aiServeWaitTimer = 0.85;
    this.challengeWindowRemaining = 0;
    this.aiChallengeTimer = -1;
    this.nonChallengePauseTimer = 0;
    this.lineJudgeAnnouncement = null;
    this.debugEdgeActive = false;
    this.clearHumanCharge();
    this.shuttle = this.makeServeReadyShuttle(serverSlot);

    const boxLabel = serviceCourt === 'right' ? '右發球區' : '左發球區';
    if (serverSlot === 'playerA1') {
      this.pointBanner = `輪到你發球（${boxLabel}）：左鍵偷發／中鍵高遠／右鍵短發`;
    } else if (serverSlot === 'playerA2') {
      this.pointBanner = `AI 隊友 (${boxLabel}) 發球準備中…`;
    } else {
      this.pointBanner = `對手 ${serverSlot.replace('player', '')} (${boxLabel}) 發球準備中…`;
    }
  }

  public requestHumanChallenge(): boolean {
    if (this.phase !== 'CHALLENGE_WINDOW') {
      return false;
    }
    return this.startChallenge('playerA');
  }

  private startChallenge(challenger: CompetitorId): boolean {
    const frames = this.trajectoryRecorder.getFinalFlightFrames(0.4);
    const res = this.ruleMachine.requestChallenge(
      challenger,
      frames,
      this.lastHitterTeam,
      this.isServeFlight,
    );

    if (!res.accepted || !res.outcome) {
      return false;
    }

    this.phase = 'HAWKEYE_REPLAY';
    this.aiChallengeTimer = -1;
    this.challengeWindowRemaining = 0;
    this.lineJudgeAnnouncement = null;
    this.verdictCuePlayed = false;
    this.audioEvents.push({ type: 'hawkeye_start' });
    this.hawkEyeReplay = {
      outcome: res.outcome,
      elapsedSec: 0,
      durationSec: HAWKEYE_REPLAY_TOTAL_SEC,
      stage: 1,
    };
    this.pointBanner =
      challenger === 'playerA' ? '我方提出鷹眼挑戰！' : '對手 AI 提出鷹眼挑戰！';
    return true;
  }

  public skipChallengeWindowOrBreak(): void {
    if (this.phase === 'CHALLENGE_WINDOW' || this.phase === 'POINT_SCORED') {
      this.finishChallengeWindow();
    } else if (this.phase === 'INTERVAL') {
      this.ruleMachine.acknowledgeBreak();
      this.intervalBanner = null;
      this.prepareNextPoint();
    } else if (this.phase === 'GAME_END_SUMMARY') {
      this.proceedFromGameSummary();
    }
  }

  public proceedFromGameSummary(): void {
    if (this.phase !== 'GAME_END_SUMMARY') {
      return;
    }
    this.ruleMachine.commitPendingTransitions();
    this.ruleMachine.acknowledgeBreak();
    this.gameEndSummary = null;
    this.gameHumanWinners = 0;
    this.gameAiErrors = 0;
    this.gameLongestRally = 0;
    this.prepareNextPoint();
  }

  /**
   * M7.7 P0-5: Immediately force-zero active swing charge state on dead-ball/pause/opponent-serve.
   */
  public clearHumanCharge(): void {
    const human = this.players.playerA1;
    human.isHoldingSwing = false;
    human.holdChargeTime = 0;
    this.humanHoldCategory = null;
    this.humanLiveChargeLevel = 0;
    this.humanLiveSlice = { x: 0, y: 0, z: 0 };
  }

  /**
   * Reset full match state cleanly to Game 1 0:0 and zero all per-game stats.
   */
  public restartMatchZero(): void {
    this.ruleMachine.reset();
    this.gameEndSummary = null;
    this.matchEndSummary = null;
    this.intervalBanner = null;
    this.hawkEyeReplay = null;
    this.gameHumanWinners = 0;
    this.gameAiErrors = 0;
    this.gameLongestRally = 0;
    this.matchHumanWinners = 0;
    this.matchAiErrors = 0;
    this.matchLongestRally = 0;
    this.prepareNextPoint();
  }

  public triggerDebugEdgeShot(): void {
    if (this.phase === 'HAWKEYE_REPLAY' || this.phase === 'MATCH_OVER') {
      return;
    }
    if (this.phase === 'INTERVAL') {
      this.ruleMachine.acknowledgeBreak();
      this.intervalBanner = null;
    }

    this.debugModeCount += 1;
    const cycle = this.debugModeCount % 3; // 1: 1.8mm IN error, 2: 2.4mm OUT accurate, 0: 78mm IN blunder
    const humanSide = this.ruleMachine.getCompetitorSide('playerA');
    const oppSide = -humanSide;

    const edgeLine =
      this.matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
    const desiredX =
      cycle === 1
        ? edgeLine + BWF_SHUTTLE.CORK_RADIUS - 0.0018
        : cycle === 2
          ? edgeLine + BWF_SHUTTLE.CORK_RADIUS + 0.0024
          : edgeLine + BWF_SHUTTLE.CORK_RADIUS - 0.078;

    this.players.playerA1 = {
      ...createPlayerState('playerA1', humanSide, { x: desiredX - 0.15, y: 0, z: humanSide * 1.6 }),
      burstStamina: this.players.playerA1.burstStamina,
      fatigue: this.players.playerA1.fatigue,
    };
    this.players.playerB1 = {
      ...createPlayerState('playerB1', oppSide as 1 | -1, { x: -1.8, y: 0, z: oppSide * 3.5 }),
      burstStamina: this.players.playerB1.burstStamina,
      fatigue: this.players.playerB1.fatigue,
    };

    const vy = 1.2;
    const vz = oppSide * 14.0;
    const speedMs = Math.hypot(vy, vz);
    const launchShuttle = createShuttleState({
      position: { x: desiredX, y: 2.05, z: humanSide * 1.4 },
      velocity: { x: 0, y: vy, z: vz },
      noseAxis: { x: 0, y: -0.1, z: -oppSide },
      angularVelocity: { x: oppSide * 18, y: 0, z: 24 },
      time: this.simTime,
    });

    const hitRes: HitResolutionResult = {
      shuttle: launchShuttle,
      quality: 'sweet_spot',
      shotCategory: 'slice_drop',
      launchSpeedMs: speedMs,
      launchSpeedKmh: speedMs * 3.6,
      spinRadPerSec: 24,
      sweetSpotOffset: 0.12,
      deceptionFactor: 0,
      bodyMomentumBonus: 0,
      extraRecoverySec: 0,
    };

    this.trajectoryRecorder.clear();
    this.isServeFlight = false;
    this.debugEdgeActive = true;
    this.debugForceError = cycle === 1;
    this.debugForceBlunder = cycle === 0;
    this.applyHitResult(hitRes, 'playerA1');
    this.phase = 'IN_RALLY';
    this.pointBanner =
      cycle === 1
        ? '【測試 1/3】壓線 1.8 mm（將模擬司線誤判 OUT，請按 V 挑戰推翻！）'
        : cycle === 2
          ? '【測試 2/3】界外 2.4 mm（司線判 OUT，按 V 測試挑戰失敗扣次）'
          : '【測試 3/3】距離邊線 78.0 mm IN（觸發離譜反判 OUT！按 V 立即鷹眼打臉裁判）';
  }

  /**
   * Launch an ~11.5 m high clear from AI to human backcourt for camera & lookahead inspection.
   */
  public triggerDebugHighClear(): void {
    if (this.phase === 'HAWKEYE_REPLAY' || this.phase === 'MATCH_OVER') {
      return;
    }
    if (this.phase === 'INTERVAL') {
      this.ruleMachine.acknowledgeBreak();
      this.intervalBanner = null;
    }

    const humanSide = this.ruleMachine.getCompetitorSide('playerA');
    const oppSide = -humanSide as 1 | -1;
    const launchShuttle = createShuttleState({
      position: { x: 0.2, y: 1.9, z: oppSide * 5.6 },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.2, z: humanSide },
      time: this.simTime,
    });
    const res = resolveRacketHit({
      player: { ...this.players.playerB1, side: oppSide },
      shuttle: launchShuttle,
      intent: 'defense',
      aimTarget: { x: -0.35, y: 0, z: humanSide * 5.95 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.22,
      sweetSpotOffset: 0.1,
      reachUsed: 'normal',
      matchMode: this.matchMode,
      wind: resolveWind(this.getEffectiveSimOptions().wind, launchShuttle.position, this.simTime),
    });

    this.trajectoryRecorder.clear();
    this.isServeFlight = false;
    this.debugEdgeActive = false;
    this.debugForceError = false;
    this.applyHitResult(res, 'playerB1');
    this.phase = 'IN_RALLY';
    this.pointBanner = '【高遠球視野測試】觀察智慧攝影機 FOV/後退收斂與雙層落點環！';
  }

  private finishChallengeWindow(): void {
    this.challengeWindowRemaining = 0;
    this.aiChallengeTimer = -1;
    this.clearHumanCharge();

    const preCommit = this.ruleMachine.getState();
    if (preCommit.matchWinner) {
      this.matchEndSummary = {
        winner: preCommit.matchWinner === 'playerA' ? 'human' : 'ai',
        humanGamesWon: preCommit.gamesWon.playerA,
        aiGamesWon: preCommit.gamesWon.playerB,
        gameScores: preCommit.gameHistory.map((g) => ({
          game: g.game,
          human: g.playerA,
          ai: g.playerB,
          winner: g.winner === 'playerA' ? 'human' : 'ai',
        })),
        totalHumanWinners: this.matchHumanWinners,
        totalAiErrors: this.matchAiErrors,
        longestRally: Math.max(this.matchLongestRally, this.gameLongestRally),
      };
      this.gameEndSummary = null;
      this.ruleMachine.commitPendingTransitions();
      this.phase = 'MATCH_OVER';
      this.pointBanner =
        preCommit.matchWinner === 'playerA' ? '恭喜！你方贏得整場比賽！' : '比賽結束，對手贏得本場勝利';
      return;
    }

    // P0-7: Dedicated Game-End Summary card BEFORE resetting scoreboard to 0:0 (never mislabel as 技術暫停!)
    if (preCommit.pendingNextGame) {
      const prevGame = preCommit.gameHistory[preCommit.gameHistory.length - 1];
      const winner = (prevGame?.winner ?? (preCommit.scores.playerA >= preCommit.scores.playerB ? 'playerA' : 'playerB')) === 'playerA'
        ? 'human'
        : 'ai';
      this.gameEndSummary = {
        gameNumber: prevGame?.game ?? preCommit.currentGame,
        winner,
        humanScore: prevGame?.playerA ?? preCommit.scores.playerA,
        aiScore: prevGame?.playerB ?? preCommit.scores.playerB,
        humanGamesWon: preCommit.gamesWon.playerA,
        aiGamesWon: preCommit.gamesWon.playerB,
        humanWinners: this.gameHumanWinners,
        aiErrors: this.gameAiErrors,
        longestRally: this.gameLongestRally,
        sidesWillSwap: true,
      };
      this.phase = 'GAME_END_SUMMARY';
      this.intervalBanner = null;
      this.pointBanner = null;
      return;
    }

    this.ruleMachine.commitPendingTransitions();
    const rs = this.ruleMachine.getState();

    if (rs.pendingInterval || rs.pendingChangeOfEnds) {
      this.phase = 'INTERVAL';
      const parts: string[] = [];
      if (rs.pendingInterval) {
        parts.push(`第 ${rs.currentGame} 局 · 技術暫停（${rs.config.intervalPoints} 分）`);
      }
      if (rs.pendingChangeOfEnds) {
        parts.push('雙方換邊（場館風場反轉）');
      }
      this.intervalBanner = parts.join(' · ');
      this.pointBanner = null;
      return;
    }

    this.prepareNextPoint();
  }

  public update(deltaSec: number, frameInput: PlayerFrameInput): number {
    this.gamepadConnected = frameInput.gamepadConnected;
    this.humanAimTarget = frameInput.aimTarget;

    if (this.phase === 'HAWKEYE_REPLAY' && this.hawkEyeReplay) {
      this.clearHumanCharge();
      this.hawkEyeReplay.elapsedSec += Math.min(deltaSec, 0.08);
      const t = this.hawkEyeReplay.elapsedSec;
      this.hawkEyeReplay.stage = t < 1.5 ? 1 : t < 3.7 ? 2 : 3;

      if (this.hawkEyeReplay.stage === 3 && !this.verdictCuePlayed) {
        this.verdictCuePlayed = true;
        this.audioEvents.push({ type: 'verdict', inBounds: this.hawkEyeReplay.outcome.trueInBounds });
      }

      if (t >= this.hawkEyeReplay.durationSec) {
        this.hawkEyeReplay = null;
        this.finishChallengeWindow();
      }
      return 0;
    }

    if (this.phase === 'POINT_SCORED') {
      this.clearHumanCharge();
      const dt = Math.min(deltaSec, 0.08);
      this.challengeWindowRemaining = Math.max(0, this.challengeWindowRemaining - dt);
      if (this.challengeWindowRemaining <= 0) {
        this.finishChallengeWindow();
      }
      return 0;
    }

    if (this.phase === 'CHALLENGE_WINDOW') {
      this.clearHumanCharge();
      const dt = Math.min(deltaSec, 0.08);
      this.challengeWindowRemaining = Math.max(0, this.challengeWindowRemaining - dt);
      if (this.aiChallengeTimer > 0) {
        this.aiChallengeTimer -= dt;
        if (this.aiChallengeTimer <= 0) {
          this.aiChallengeTimer = -1;
          if (this.startChallenge('playerB')) {
            return 0;
          }
        }
      }
      if (this.challengeWindowRemaining <= 0) {
        this.finishChallengeWindow();
      }
      return 0;
    }

    if (this.phase === 'INTERVAL' || this.phase === 'GAME_END_SUMMARY' || this.phase === 'MATCH_OVER') {
      this.clearHumanCharge();
      return 0;
    }

    const rs = this.ruleMachine.getState();
    const isHumanServer = rs.activeServerSlot === 'playerA1';
    const swingLockCtx: SwingLockContext = {
      phase: this.phase,
      isHumanServer,
      myTeamHitLast: this.lastHitterTeam === 'playerA',
      isShuttleGrounded: this.shuttle.isGrounded,
    };
    const allowHoldInput = canStartCharge(this.humanSwingState, swingLockCtx);

    const human = this.players.playerA1;
    if (frameInput.ultimatePressed && this.playMode === 'ARCADE') {
      this.triggerHumanUltimate();
    }
    if (allowHoldInput && frameInput.holdIntent !== null) {
      human.isHoldingSwing = true;
      human.holdChargeTime = frameInput.holdDurationSec;
      this.humanHoldCategory =
        frameInput.holdCategory ?? intentToTacticalCategory(frameInput.holdIntent);
      this.humanLiveChargeLevel = normalizeChargeFromHold(
        frameInput.holdDurationSec,
        frameInput.chargeLevel,
      );
      this.humanLiveSlice = frameInput.sliceVelocity;
    } else {
      this.clearHumanCharge();
    }
    const serveSpaceTrigger =
      this.phase === 'SERVE_READY' && isHumanServer && frameInput.jumpPressed;

    if (frameInput.releaseIntent || serveSpaceTrigger) {
      const intent: ShotIntent = frameInput.releaseIntent ?? 'defense';
      const relCategory: TacticalShotCategory =
        frameInput.releaseCategory ?? intentToTacticalCategory(intent);
      const relCharge = normalizeChargeFromHold(frameInput.holdDurationSec, frameInput.chargeLevel);
      const relIsHold = frameInput.isHoldRelease ?? frameInput.holdDurationSec >= 0.15;

      if (this.phase === 'SERVE_READY' && isHumanServer) {
        this.executeHumanServe(intent, relCategory, frameInput.aimTarget, frameInput.holdDurationSec, relCharge, relIsHold);
      } else if (this.phase === 'IN_RALLY') {
        const req = requestSwing(
          this.humanSwingState,
          {
            intent,
            category: frameInput.releaseCategory ?? undefined,
            chargeLevel: relCharge,
            isHoldRelease: relIsHold,
            holdDurationSec: frameInput.holdDurationSec,
            sliceVelocity: Vec3Math.clone(frameInput.sliceVelocity),
            inputDeviceMode: frameInput.inputDeviceMode ?? (frameInput.touchAimActive ? 'TOUCH' : 'DESKTOP'),
          },
          swingLockCtx,
        );
        this.humanSwingState = req.state;
        if (req.accepted) {
          this.humanSwingIntent = intent;
          this.humanSwingCategory = frameInput.releaseCategory ?? undefined;
          this.humanSwingChargeLevel = relCharge;
          this.humanSwingIsHoldRelease = relIsHold;
          this.humanSwingInputMode = frameInput.inputDeviceMode ?? (frameInput.touchAimActive ? 'TOUCH' : 'DESKTOP');
          this.humanSwingHoldSec = frameInput.holdDurationSec;
          this.humanSwingSlice = Vec3Math.clone(frameInput.sliceVelocity);
          human.swingTimer = 0.22;
        }
      }
      this.clearHumanCharge();
    }

    const clampedDt = Math.max(0, Math.min(deltaSec, 0.1));
    this.accumulator += clampedDt;
    let steps = 0;

    const simOpts = this.getEffectiveSimOptions();
    let timeToOpponentHitSec: number | null = null;
    if (this.phase === 'IN_RALLY' && this.lastHitterTeam === 'playerA' && !this.shuttle.isGrounded) {
      const oppPred = predictShuttleLookahead(
        this.shuttle,
        (-human.side) as 1 | -1,
        simOpts,
      );
      if (oppPred.isIncoming) {
        timeToOpponentHitSec = oppPred.timeToInterceptSec;
      }
    }

    const rsForAssist = this.ruleMachine.getState();
    const partnerState =
      this.matchMode === 'doubles' ? this.players.playerA2 : undefined;
    const assistOut = this.assistEngine.evaluate({
      player: human,
      shuttle: this.shuttle,
      simTime: this.simTime,
      dtSec: clampedDt,
      isRallyActive: this.phase === 'IN_RALLY',
      myTeamHitLast: this.lastHitterTeam === 'playerA',
      lastOurShotTarget: this.lastHumanShotTarget,
      matchMode: this.matchMode,
      partnerPos: partnerState?.position,
      partnerState,
      partnerIsHuman: false,
      isServeFlight: this.isServeFlight,
      activeReceiverSlot: rsForAssist.activeReceiverSlot,
      lastTeamShotWasHighDefense: this.lastHitterTeam === 'playerA' && this.lastTeamShotWasHighDefense,
      simOptions: simOpts,
      rawMoveX: frameInput.moveX,
      rawMoveZ: frameInput.moveZ,
      rawSplitStepPressed: frameInput.splitStepPressed,
      timeToOpponentHitSec,
    });
    this.lastAssistOutput = assistOut;

    let splitConsumed = false;
    let lungeConsumed = false;
    let diveConsumed = false;
    let jumpConsumed = false;

    while (this.accumulator + 1e-12 >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      const moveInput: PlayerMoveInput = {
        moveX: assistOut.moveX,
        moveZ: assistOut.moveZ,
        splitStepPressed: !splitConsumed && assistOut.splitStepPressed,
        splitStepPower: assistOut.splitStepPower,
        lungePressed: !lungeConsumed && frameInput.lungePressed,
        divePressed: !diveConsumed && frameInput.divePressed,
        jumpPressed: !jumpConsumed && this.phase !== 'SERVE_READY' && frameInput.jumpPressed,
        isDeadBall: this.phase !== 'IN_RALLY',
        opponentLastHitTime:
          this.lastTeamHitTime.playerB > -100 ? this.lastTeamHitTime.playerB : undefined,
        staminaCostMult: this.equippedRacketModifiers?.staminaCostMult,
        timeScale:
          this.playMode === 'ARCADE'
            ? getTimeFreezeScales(this.activeUltimate, 'human').playerTimeScale
            : 1.0,
      };
      splitConsumed = true;
      lungeConsumed = true;
      diveConsumed = true;
      jumpConsumed = true;

      this.stepFixedTick(moveInput);
      steps += 1;

      if (this.phase !== 'IN_RALLY' && this.phase !== 'SERVE_READY') {
        break;
      }
    }

    return steps;
  }

  private executeHumanServe(
    _intent: ShotIntent,
    category: TacticalShotCategory,
    rawAim: Vec3,
    holdSec: number,
    chargeLevel: number,
    isHoldRelease: boolean,
  ): void {
    const human = this.players.playerA1;
    const humanSide = this.ruleMachine.getCompetitorSide('playerA');
    const oppSide = (-humanSide) as 1 | -1;
    const serviceCourt = this.ruleMachine.getServerServiceCourt();
    const { targetX, targetZ, serveStyle } = resolveServeTarget({
      category,
      rawAim,
      charge: chargeLevel,
      serviceCourt,
      oppSide,
      matchMode: this.matchMode,
    });

    const serveShuttle = createShuttleState({
      position: {
        x: human.position.x + 0.15 * humanSide,
        y: 1.04,
        z: human.position.z + 0.34 * oppSide,
      },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.1, z: oppSide },
      time: this.simTime,
    });

    const check = this.ruleMachine.validateServePreconditions({
      serverSlot: 'playerA1',
      serverPos: human.position,
      shuttleY: serveShuttle.position.y,
      shuttleNoseY: serveShuttle.noseAxis.y,
    });
    if (!check.legal) {
      this.handleNonChallengeableFault('playerA', check.reason ?? '發球違例！對手得分', 'SERVICE_FAULT');
      return;
    }

    const res = resolveRacketHit({
      player: human,
      shuttle: serveShuttle,
      intent: 'serve',
      shotCategory: category,
      serveStyle,
      isHoldRelease,
      aimTarget: { x: targetX, y: 0, z: targetZ },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: holdSec,
      charge: chargeLevel,
      sweetSpotOffset: 0.16,
      reachUsed: 'normal',
      matchMode: this.matchMode,
      wind: resolveWind(this.getEffectiveSimOptions().wind, serveShuttle.position, this.simTime),
    });

    this.trajectoryRecorder.clear();
    this.isServeFlight = true;
    this.lastHumanShotTarget = { x: targetX, y: 0, z: targetZ };
    this.applyHitResult(res, 'playerA1');
    this.phase = 'IN_RALLY';
    this.pointBanner = null;
  }

  private applyHitResult(res: HitResolutionResult, hitterSlot: PlayerSlotId): void {
    const team = slotToTeam(hitterSlot);
    const isHumanTeam = team === 'playerA';
    this.shuttle = res.shuttle;
    this.lastHitterTeam = team;
    this.lastTeamShotWasHighDefense =
      res.shotCategory === 'clear' || res.shotCategory === 'lift';
    // Guard against double-counting rally strokes on the same contact tick
    const hitKey = `${this.rallyId}:${hitterSlot}:${Math.round(this.simTime * 100)}`;
    if (hitKey !== this.lastCountedHitKey) {
      this.lastCountedHitKey = hitKey;
      this.rallyCount += 1;
      this.gameLongestRally = Math.max(this.gameLongestRally, this.rallyCount);
      this.matchLongestRally = Math.max(this.matchLongestRally, this.rallyCount);
    }
    this.trailPoints = [
      {
        position: Vec3Math.clone(res.shuttle.position),
        speed: res.launchSpeedMs,
        time: this.simTime,
      },
    ];
    this.lastTrailTime = this.simTime;

    this.audioEvents.push({
      type: 'hit',
      pos: Vec3Math.clone(res.shuttle.position),
      quality: res.quality,
      speedMs: res.launchSpeedMs,
      shotCategory: res.shotCategory,
      contactKey: `off:${this.rallyId}:${this.rallyCount}`,
    });

    this.lastHitFeedback = {
      quality: res.quality,
      shotCategory: res.shotCategory,
      launchSpeedMs: res.launchSpeedMs,
      launchSpeedKmh: res.launchSpeedKmh,
      spinRadPerSec: res.spinRadPerSec,
      sweetSpotOffset: res.sweetSpotOffset,
      hitter: isHumanTeam ? 'human' : 'ai',
      hitterSlotId: hitterSlot,
      ageSec: 0,
    };
    this.lastHitFeedbackTime = this.simTime;
    this.lastTeamHitTime[team] = this.simTime;
    this.players[hitterSlot].swingTimer = 0.22;

    if (res.extraRecoverySec > 0) {
      this.players[hitterSlot].recoveryRemaining = Math.max(
        this.players[hitterSlot].recoveryRemaining,
        res.extraRecoverySec,
      );
      this.players[hitterSlot].recoveryDuration = Math.max(
        this.players[hitterSlot].recoveryDuration,
        res.extraRecoverySec,
      );
    }

    if (isHumanTeam) {
      if (this.playMode === 'ARCADE') {
        if (hitterSlot === 'playerA1' && this.armedUltimate?.caster === 'human') {
          const armedId = this.armedUltimate.id;
          this.armedUltimate = null;
          this.activateUltimate(armedId, 'human');
        } else {
          if (res.quality === 'sweet_spot') {
            this.arcadeEnergy = addArcadeEnergy(this.arcadeEnergy, 'human', ARCADE_ENERGY_GAINS.SWEET_SPOT);
          }
          const hitter = this.players[hitterSlot];
          if (hitter.action === 'lunge' || hitter.action === 'dive') {
            this.arcadeEnergy = addArcadeEnergy(this.arcadeEnergy, 'human', ARCADE_ENERGY_GAINS.RESCUE_SAVE);
          }
        }
      }
      this.aiBots.playerB1.onOpponentHit(this.simTime, res.deceptionFactor);
      this.aiBots.playerB2.onOpponentHit(this.simTime, res.deceptionFactor);
    } else {
      if (this.playMode === 'ARCADE') {
        if (res.quality === 'sweet_spot') {
          this.arcadeEnergy = addArcadeEnergy(this.arcadeEnergy, 'ai', ARCADE_ENERGY_GAINS.SWEET_SPOT);
        }
        if (canTriggerUltimate(this.arcadeEnergy, 'ai') && !this.activeUltimate && this.phase === 'IN_RALLY') {
          const aiPool: ArcadeUltimateId[] = ['METEOR_SMASH', 'PHANTOM_DROP', 'GALE_SHIFT', 'MIRAGE_SHUTTLE'];
          const pick = aiPool[this.rallyCount % aiPool.length];
          this.aiUltimateId = pick;
          this.activateUltimate(this.aiUltimateId, 'ai');
        }
      }
      this.aiBots.playerA2.onOpponentHit(this.simTime, res.deceptionFactor);
    }
  }

  private handleNonChallengeableFault(
    faultWho: CompetitorId,
    reason: string,
    reasonCode?: PointReasonCode,
  ): void {
    this.trailPoints = [];
    this.clearHumanCharge();
    this.gameLongestRally = Math.max(this.gameLongestRally, this.rallyCount);
    this.matchLongestRally = Math.max(this.matchLongestRally, this.rallyCount);
    if (faultWho !== 'playerA') {
      this.gameAiErrors += 1;
      this.matchAiErrors += 1;
    }
    this.ruleMachine.recordNonChallengeableFault(faultWho, reason, reasonCode);
    if (this.playMode === 'ARCADE') {
      this.arcadeEnergy = addArcadeEnergy(
        this.arcadeEnergy,
        faultWho === 'playerA' ? 'ai' : 'human',
        ARCADE_ENERGY_GAINS.POINT_SCORED,
      );
    }
    this.armedUltimate = null;
    this.activeUltimate = null;
    this.mirageDecoyPositions = null;
    this.mirageClonePositions = null;
    this.humanSwingState = resetSwingState(this.humanSwingState);
    this.audioEvents.push({ type: 'point', winnerIsMe: faultWho !== 'playerA' });
    this.pointBanner = reason;
    this.lineJudgeAnnouncement = null;
    this.nonChallengePauseTimer = NON_CHALLENGEABLE_PAUSE_SEC;
    this.phase = 'POINT_SCORED';
    this.challengeWindowRemaining = NON_CHALLENGEABLE_PAUSE_SEC;
    this.aiChallengeTimer = -1;
  }

  private stepSlotWithSqueakCheck(
    slot: PlayerSlotId,
    moveInput: PlayerMoveInput,
  ): void {
    const prev = this.players[slot];
    const next = stepPlayerFootwork(prev, moveInput, this.simTime, FIXED_DT);
    this.players[slot] = next;

    // Detect sharp court braking deceleration for spatial shoe squeak audio
    if (!next.isAirborne && !prev.isAirborne) {
      const prevSpeed = Math.hypot(prev.velocity.x, prev.velocity.z);
      const dvx = (next.velocity.x - prev.velocity.x) / FIXED_DT;
      const dvz = (next.velocity.z - prev.velocity.z) / FIXED_DT;
      const decel = Math.hypot(dvx, dvz);
      const braking = dvx * prev.velocity.x + dvz * prev.velocity.z < -2.0;
      const isReal = this.playMode === 'REALISTIC';
      const minSpeed = isReal ? 1.5 : 2.2;
      const minDecel = isReal ? 10.2 : 14.5;
      if (prevSpeed > minSpeed && braking && decel > minDecel) {
        this.audioEvents.push({
          type: 'squeak',
          pos: Vec3Math.clone(next.position),
          intensity: Math.min(1, decel / (isReal ? 19 : 24)),
        });
      }
    }
  }

  private stepFixedTick(humanMoveInput: PlayerMoveInput): void {
    this.simTime += FIXED_DT;
    if (this.lastHitFeedback) {
      this.lastHitFeedback.ageSec = this.simTime - this.lastHitFeedbackTime;
    }

    const rs = this.ruleMachine.getState();

    if (this.phase === 'SERVE_READY') {
      if (this.playMode === 'ARCADE' && this.armedUltimate) {
        this.armedUltimate = stepArmedUltimate(this.armedUltimate, FIXED_DT);
      }
      const serverSlot = rs.activeServerSlot;
      const moveA1 =
        serverSlot === 'playerA1'
          ? { ...humanMoveInput, moveX: humanMoveInput.moveX * 0.25, moveZ: 0 }
          : humanMoveInput;
      this.stepSlotWithSqueakCheck('playerA1', moveA1);

      if (serverSlot !== 'playerA1') {
        this.aiServeWaitTimer -= FIXED_DT;
        if (this.aiServeWaitTimer <= 0) {
          const bot = this.aiBots[serverSlot as 'playerA2' | 'playerB1' | 'playerB2'];
          const serveRight = this.ruleMachine.getServerServiceCourt() === 'right';
          const serveRes = bot.executeServe(
            this.players[serverSlot],
            this.players[rs.activeReceiverSlot],
            serveRight,
            this.matchMode,
            this.getEffectiveSimOptions(),
          );
          this.trajectoryRecorder.clear();
          this.isServeFlight = true;
          this.applyHitResult(serveRes, serverSlot);
          this.phase = 'IN_RALLY';
          this.pointBanner = null;
        } else {
          this.shuttle = this.makeServeReadyShuttle(serverSlot);
        }
      } else {
        this.shuttle = this.makeServeReadyShuttle('playerA1');
      }
      return;
    }

    // IN_RALLY
    if (this.playMode === 'ARCADE' && this.armedUltimate) {
      this.armedUltimate = stepArmedUltimate(this.armedUltimate, FIXED_DT);
    }
    if (this.playMode === 'ARCADE' && this.activeUltimate) {
      this.activeUltimate = stepActiveUltimate(this.activeUltimate, FIXED_DT);
      if (this.activeUltimate?.id === 'MIRAGE_SHUTTLE') {
        this.mirageClonePositions = computeMirageClonePositions(
          this.shuttle,
          this.activeUltimate.elapsedSec,
        );
        this.mirageDecoyPositions = [
          this.mirageClonePositions[0],
          this.mirageClonePositions[1],
        ];
      } else {
        this.mirageDecoyPositions = null;
        this.mirageClonePositions = null;
      }
    } else {
      this.mirageDecoyPositions = null;
      this.mirageClonePositions = null;
    }

    this.stepSlotWithSqueakCheck('playerA1', humanMoveInput);

    const simOpts = this.getEffectiveSimOptions();
    const shuttleTimeScale =
      this.playMode === 'ARCADE'
        ? getTimeFreezeScales(this.activeUltimate, 'human').shuttleTimeScale
        : 1.0;
    const shuttleRes = stepShuttle(this.shuttle, simOpts, FIXED_DT * shuttleTimeScale);
    this.shuttle = shuttleRes.state;
    if (this.playMode === 'ARCADE' && this.activeUltimate?.id === 'PHANTOM_DROP') {
      const ph = stepPhantomDropModifier(this.shuttle, this.activeUltimate, FIXED_DT * shuttleTimeScale);
      this.shuttle = ph.shuttle;
      this.activeUltimate = ph.active;
    }
    const axialRate = Vec3Math.dot(this.shuttle.angularVelocity, this.shuttle.noseAxis);
    this.axialSpinAngle += axialRate * FIXED_DT;

    if (shuttleRes.netCollision) {
      this.audioEvents.push({
        type: 'net',
        pos: Vec3Math.clone(shuttleRes.netCollision.position),
        kind: shuttleRes.netCollision.kind,
      });
    }

    this.trajectoryRecorder.record(
      this.simTime,
      this.shuttle.position,
      this.shuttle.velocity,
      this.shuttle.noseAxis,
      this.axialSpinAngle,
    );

    if (this.simTime - this.lastTrailTime >= 1 / 90) {
      this.trailPoints.push({
        position: Vec3Math.clone(this.shuttle.position),
        speed: Vec3Math.length(this.shuttle.velocity),
        time: this.simTime,
      });
      while (
        this.trailPoints.length > 28 ||
        (this.trailPoints.length > 0 && this.simTime - this.trailPoints[0].time > 0.3)
      ) {
        this.trailPoints.shift();
      }
      this.lastTrailTime = this.simTime;
    }

    // Check human active 180 ms input-buffered swing window & 100 ms late rescue window
    const human = this.players.playerA1;
    const cfg = getActiveBalanceConfig();
    const reachScale = cfg.shotBalance.hitReachHorizontalScale;
    const expandedDiveReach = DIVE_REACH * reachScale;
    const expandedLungeReach = LUNGE_REACH * reachScale;
    const expandedNormalReach = NORMAL_REACH * reachScale;
    const horizDistNow = Math.hypot(
      this.shuttle.position.x - human.position.x,
      this.shuttle.position.z - human.position.z,
    );
    const shuttleOnHumanSideNow = this.shuttle.position.z * human.side > -0.55;
    if (this.lastHitterTeam === 'playerB' && !this.shuttle.isGrounded && shuttleOnHumanSideNow) {
      const foreAftNow = (this.shuttle.position.z - human.position.z) * -human.side;
      if (horizDistNow <= expandedDiveReach) {
        this.wasShuttleNearHuman = true;
      }
      if (this.wasShuttleNearHuman && (foreAftNow < -0.15 || this.shuttle.position.y < 0.65)) {
        if (this.lateRescueRemaining <= 0) {
          this.lateRescueRemaining = cfg.shotBalance.lateRescueWindowSec;
        }
      }
    } else {
      this.wasShuttleNearHuman = false;
      this.lateRescueRemaining = 0;
    }
    if (this.lateRescueRemaining > 0) {
      this.lateRescueRemaining = Math.max(0, this.lateRescueRemaining - FIXED_DT);
    }

    // M8.1: Non-interruptible swing state machine (IDLE -> WINDUP 45ms -> ACTIVE_HIT 110ms -> RECOVERY 360/540ms)
    const swingLockCtx: SwingLockContext = {
      phase: this.phase,
      isHumanServer: rs.activeServerSlot === 'playerA1',
      myTeamHitLast: this.lastHitterTeam === 'playerA',
      isShuttleGrounded: this.shuttle.isGrounded,
    };
    const swingStep = stepSwingState(this.humanSwingState, FIXED_DT, swingLockCtx);
    this.humanSwingState = swingStep.state;
    if (swingStep.consumedBufferedSwing && this.humanSwingState.activePayload) {
      const p = this.humanSwingState.activePayload;
      this.humanSwingIntent = p.intent;
      this.humanSwingCategory = p.category;
      this.humanSwingChargeLevel = p.chargeLevel;
      this.humanSwingIsHoldRelease = p.isHoldRelease;
      this.humanSwingInputMode = p.inputDeviceMode;
      this.humanSwingHoldSec = p.holdDurationSec;
      this.humanSwingSlice = Vec3Math.clone(p.sliceVelocity);
      human.swingTimer = 0.22;
    }
    if (swingStep.whiffed) {
      human.burstStamina = Math.max(0, human.burstStamina - SWING_WHIFF_STAMINA_COST);
      this.audioEvents.push({ type: 'whiff', pos: Vec3Math.clone(human.position) });
    }

    if (this.humanSwingState.phase === 'ACTIVE_HIT') {
      if (this.lastHitterTeam === 'playerB' && !this.shuttle.isGrounded) {
        const timingErr =
          this.humanSwingState.phaseRemainingSec - this.humanSwingState.phaseDurationSec * 0.5;
        const contact = computeContactSweetSpotOffset(human, this.shuttle.position, timingErr);
        const inLateRescue =
          this.lateRescueRemaining > 0 && horizDistNow <= expandedDiveReach + 0.25 && this.shuttle.position.y >= 0.04;

        if (shuttleOnHumanSideNow && ((contact.reachable && horizDistNow <= expandedDiveReach) || inLateRescue)) {
          const recvCheck = this.ruleMachine.validateServeReturnReceiver('playerA1', this.isServeFlight);
          if (!recvCheck.legal) {
            this.handleNonChallengeableFault(
              'playerA',
              recvCheck.faultReason ?? '雙打發球違例：非指定接發球員！',
              'SERVICE_FAULT',
            );
            this.humanSwingState = resetSwingState(this.humanSwingState);
            return;
          }
          if (horizDistNow > expandedNormalReach && horizDistNow <= expandedLungeReach && human.action === 'normal') {
            human.action = 'lunge';
            human.recoveryRemaining = 0.18;
            human.recoveryDuration = 0.18;
            human.burstStamina = Math.max(0, human.burstStamina - 10);
          } else if (horizDistNow > expandedLungeReach && human.action === 'normal') {
            human.action = 'dive';
            human.recoveryRemaining = 0.36;
            human.recoveryDuration = 0.36;
            human.burstStamina = Math.max(0, human.burstStamina - 18);
          }

          // M8.1: Preserve TRANSITION_NET (小球) even during late rescue — never swap to CLEAR_LIFT
          const effectiveIntent: ShotIntent =
            inLateRescue && this.humanSwingIntent === 'attack' ? 'defense' : this.humanSwingIntent;
          const effectiveCategory: TacticalShotCategory | undefined =
            this.humanSwingCategory === 'TRANSITION_NET'
              ? 'TRANSITION_NET'
              : inLateRescue
                ? 'CLEAR_LIFT'
                : this.humanSwingCategory;
          const hitRes = resolveRacketHit({
            player: human,
            shuttle: this.shuttle,
            intent: effectiveIntent,
            shotCategory: effectiveCategory,
            isHoldRelease: this.humanSwingIsHoldRelease,
            aimTarget: this.humanAimTarget,
            sliceVelocity: this.humanSwingSlice,
            holdDurationSec: this.humanSwingHoldSec,
            charge: this.humanSwingChargeLevel,
            sweetSpotOffset: contact.offset,
            localOffsetX: contact.localX,
            localOffsetY: contact.localY,
            reachUsed: contact.reachUsed,
            matchMode: this.matchMode,
            wind: resolveWind(simOpts.wind, this.shuttle.position, this.simTime),
            inputMode: this.humanSwingInputMode,
            racketModifiers: this.equippedRacketModifiers,
          });
          this.isServeFlight = false;
          this.wasShuttleNearHuman = false;
          this.lateRescueRemaining = 0;
          this.lastHumanShotTarget = Vec3Math.clone(this.humanAimTarget);
          this.applyHitResult(hitRes, 'playerA1');
          this.humanSwingState = notifySwingHitConnected(this.humanSwingState);
          return;
        }
      }
    }

    // Step AI sparring bots (singles vs 2v2 doubles)
    if (!this.debugEdgeActive) {
      if (this.matchMode === 'singles') {
        const aiOut = this.aiBots.playerB1.update(
          this.players.playerB1,
          this.players.playerA1,
          this.shuttle,
          this.lastHitterTeam === 'playerB' ? 'ai' : 'human',
          this.lastTeamHitTime.playerA,
          false,
          simOpts,
          FIXED_DT,
          this.isServeFlight,
        );
        this.stepSlotWithSqueakCheck('playerB1', {
          ...aiOut.moveInput,
          timeScale:
            this.playMode === 'ARCADE'
              ? getTimeFreezeScales(this.activeUltimate, 'ai').playerTimeScale
              : 1.0,
        });
        if (aiOut.hitResult) {
          this.isServeFlight = false;
          this.applyHitResult(aiOut.hitResult, 'playerB1');
        }
      } else {
        // AI teammate playerA2 (yields to human playerA1!)
        const a2Out = this.aiBots.playerA2.updateDoubles({
          me: this.players.playerA2,
          partner: this.players.playerA1,
          opponents: [this.players.playerB1, this.players.playerB2],
          shuttle: this.shuttle,
          myTeamHitLast: this.lastHitterTeam === 'playerA',
          lastTeamShotWasHighDefense: this.lastHitterTeam === 'playerA' && this.lastTeamShotWasHighDefense,
          isServeFlight: this.isServeFlight,
          activeReceiverSlot: rs.activeReceiverSlot,
          partnerIsHuman: true,
          opponentLastHitTime: this.lastTeamHitTime.playerB,
          isDeadBall: false,
          simOptions: simOpts,
          dt: FIXED_DT,
        });
        this.stepSlotWithSqueakCheck('playerA2', a2Out.moveInput);
        if (a2Out.hitResult) {
          this.isServeFlight = false;
          this.applyHitResult(a2Out.hitResult, 'playerA2');
        }

        // AI opponents playerB1 & playerB2
        for (const oppSlot of ['playerB1', 'playerB2'] as const) {
          const partnerSlot = oppSlot === 'playerB1' ? 'playerB2' : 'playerB1';
          const bOut = this.aiBots[oppSlot].updateDoubles({
            me: this.players[oppSlot],
            partner: this.players[partnerSlot],
            opponents: [this.players.playerA1, this.players.playerA2],
            shuttle: this.shuttle,
            myTeamHitLast: this.lastHitterTeam === 'playerB',
            lastTeamShotWasHighDefense: this.lastHitterTeam === 'playerB' && this.lastTeamShotWasHighDefense,
            isServeFlight: this.isServeFlight,
            activeReceiverSlot: rs.activeReceiverSlot,
            partnerIsHuman: false,
            opponentLastHitTime: this.lastTeamHitTime.playerA,
            isDeadBall: false,
            simOptions: simOpts,
            dt: FIXED_DT,
          });
          this.stepSlotWithSqueakCheck(oppSlot, bOut.moveInput);
          if (bOut.hitResult) {
            this.isServeFlight = false;
            this.applyHitResult(bOut.hitResult, oppSlot);
          }
        }
      }
    }

    // Net mesh/post fault
    if (shuttleRes.netCollision && !shuttleRes.netCollision.crossedOver) {
      if (shuttleRes.netCollision.kind === 'mesh' || shuttleRes.netCollision.kind === 'post') {
        const msg =
          this.lastHitterTeam === 'playerA' ? '我方觸網失誤！對手得分' : '對手下網失誤！我方得分';
        this.handleNonChallengeableFault(this.lastHitterTeam, msg, 'NET_HIT');
        return;
      }
    }

    // Ground impact -> Line Judge initial call + Challenge Window
    if (shuttleRes.groundImpact) {
      this.trailPoints = [];
      this.clearHumanCharge();
      this.gameLongestRally = Math.max(this.gameLongestRally, this.rallyCount);
      this.matchLongestRally = Math.max(this.matchLongestRally, this.rallyCount);
      const impact = shuttleRes.groundImpact;
      const forceErr = this.debugEdgeActive && this.debugForceError;
      const forceBlunder = this.debugEdgeActive && this.debugForceBlunder;
      this.debugEdgeActive = false;
      this.debugForceError = false;
      this.debugForceBlunder = false;

      const resolution = this.ruleMachine.recordGroundLanding({
        impactPos: impact.position,
        lastHitter: this.lastHitterTeam,
        isServeShot: this.isServeFlight,
        forceLineJudgeError: forceErr,
        forceEgregiousBlunder: forceBlunder,
      });
      if (resolution.winner === 'playerA') {
        if (resolution.lineCall?.calledInBounds) {
          this.gameHumanWinners += 1;
          this.matchHumanWinners += 1;
        } else {
          this.gameAiErrors += 1;
          this.matchAiErrors += 1;
        }
      }

      const updatedRs = this.ruleMachine.getState();
      if (this.playMode === 'ARCADE') {
        this.arcadeEnergy = addArcadeEnergy(
          this.arcadeEnergy,
          resolution.winner === 'playerA' ? 'human' : 'ai',
          ARCADE_ENERGY_GAINS.POINT_SCORED,
        );
      }
      this.armedUltimate = null;
      this.activeUltimate = null;
      this.mirageDecoyPositions = null;
      this.mirageClonePositions = null;
      this.humanSwingState = resetSwingState(this.humanSwingState);
      const lineCall = resolution.lineCall;
      this.groundRipples.push({
        pos: Vec3Math.clone(impact.position),
        inBounds: Boolean(lineCall?.trueInBounds ?? impact.singlesCall.inBounds),
      });
      this.audioEvents.push({ type: 'floor_drop', pos: Vec3Math.clone(impact.position) });
      this.audioEvents.push({ type: 'point', winnerIsMe: resolution.winner === 'playerA' });
      const callText = lineCall?.calledInBounds ? 'IN（界內）' : 'OUT（出界）';
      const isBlunder = lineCall?.callType === 'EGREGIOUS_BLUNDER';

      this.lineJudgeAnnouncement = isBlunder
        ? `⚠ 司線作出高度爭議判決：${callText}！（建議提出鷹眼挑戰）`
        : `司線初判：${callText}`;
      this.pointBanner =
        resolution.winner === 'playerA' ? `${callText} · 我方得分` : `${callText} · 對手得分`;

      const aiIsWinner = resolution.winner === 'playerB';
      const aiWantsChallenge = shouldAIChallenge(
        lineCall,
        aiIsWinner,
        updatedRs.challengesRemaining.playerB,
      );
      const humanCanChallenge = canLocalPlayerChallenge(
        {
          phase: 'CHALLENGE_WINDOW',
          lastPoint: updatedRs.lastPoint,
          challengesRemaining: updatedRs.challengesRemaining,
          alreadyChallengedThisPoint: updatedRs.challengeUsedOnCurrentPoint,
        },
        'playerA',
      );

      if (!humanCanChallenge && !aiWantsChallenge) {
        this.phase = 'POINT_SCORED';
        this.challengeWindowRemaining = AUTO_SKIP_POINT_PAUSE_SEC;
        this.nonChallengePauseTimer = AUTO_SKIP_POINT_PAUSE_SEC;
        this.aiChallengeTimer = -1;
      } else {
        this.phase = 'CHALLENGE_WINDOW';
        this.challengeWindowRemaining = updatedRs.config.challengeWindowSec;
        this.nonChallengePauseTimer = 0;
        this.aiChallengeTimer = aiWantsChallenge ? (isBlunder ? 0.65 : 1.15) : -1;
      }
    }
  }

  public consumeGroundRipples(): GroundRippleEvent[] {
    if (this.groundRipples.length === 0) return [];
    const copy = this.groundRipples.slice();
    this.groundRipples.length = 0;
    return copy;
  }

  public getHUDState(): MatchHUDState {
    const rs = this.ruleMachine.getState();
    const human = this.players.playerA1;
    const recoveryRatio =
      human.recoveryDuration > 0
        ? Math.min(1, human.recoveryRemaining / human.recoveryDuration)
        : 0;

    const canHumanChallenge =
      this.nonChallengePauseTimer === 0 &&
      canLocalPlayerChallenge(
        {
          phase: this.phase,
          lastPoint: rs.lastPoint,
          challengesRemaining: rs.challengesRemaining,
          alreadyChallengedThisPoint: rs.challengeUsedOnCurrentPoint,
        },
        'playerA',
      );

    let previewContextualShot: ContextualShotDecision | null = null;
    let holdPreviewLabel: string | null = null;
    let holdGoldenRange: [number, number] = [0.85, 0.94];
    let holdChargeZone: ChargeZone = 'controllable';
    const chargeRatio = human.isHoldingSwing
      ? this.humanLiveChargeLevel || Math.min(1, human.holdChargeTime / UNIVERSAL_CHARGE_FULL_SEC)
      : 0;

    if (human.isHoldingSwing && this.humanHoldCategory) {
      if (this.phase === 'SERVE_READY') {
        const sp = resolveServePreview(this.humanHoldCategory, chargeRatio);
        holdPreviewLabel = sp.labelZh;
        holdGoldenRange = sp.goldenRange;
        holdChargeZone = sp.chargeZone;
      } else {
        const shuttleOnHumanHalf = this.shuttle.position.z * human.side > -0.35;
        const estContact: Vec3 =
          this.phase === 'IN_RALLY' && !this.shuttle.isGrounded && shuttleOnHumanHalf
            ? this.shuttle.position
            : { x: human.position.x, y: human.position.y + 1.85, z: human.position.z };
        previewContextualShot = resolveContextualShot(
          this.humanHoldCategory,
          human.position,
          estContact,
          this.humanAimTarget,
          chargeRatio,
          this.humanLiveSlice,
          isPlayerJumpAirborne(human),
        );
        holdPreviewLabel = previewContextualShot.labelZh;
        holdGoldenRange = previewContextualShot.goldenRange;
        holdChargeZone = previewContextualShot.chargeZone;
      }
    }

    return {
      phase: this.phase,
      matchMode: this.matchMode,
      server: rs.server === 'playerA' ? 'human' : 'ai',
      activeServerSlot: rs.activeServerSlot,
      activeReceiverSlot: rs.activeReceiverSlot,
      isHumanTurnToServe: rs.activeServerSlot === 'playerA1',
      doublesCourtSide: { ...rs.doublesCourtSide },
      rulePresetId: rs.config.presetId,
      ruleLabel: rs.config.label,
      lineJudgeMode: rs.config.lineJudgeMode,
      egregiousErrorRate: rs.config.lineJudge.egregiousErrorRate,
      currentGame: rs.currentGame,
      humanGamesWon: rs.gamesWon.playerA,
      aiGamesWon: rs.gamesWon.playerB,
      humanScore: rs.scores.playerA,
      aiScore: rs.scores.playerB,
      humanChallenges: rs.challengesRemaining.playerA,
      aiChallenges: rs.challengesRemaining.playerB,
      sidesSwapped: rs.sidesSwapped,
      windZ: this.baseWind.z * rs.windMultiplier,
      rallyCount: this.rallyCount,
      gameLongestRally: this.gameLongestRally,
      gameHumanWinners: this.gameHumanWinners,
      gameAiErrors: this.gameAiErrors,
      pointBanner: this.pointBanner,
      lineJudgeAnnouncement: this.lineJudgeAnnouncement,
      challengeWindowSecRemaining: this.challengeWindowRemaining,
      canHumanChallenge,
      lastPoint: rs.lastPoint ? { ...rs.lastPoint } : null,
      lastLineCall: rs.lastLineCall,
      hawkEyeReplay: this.hawkEyeReplay ? { ...this.hawkEyeReplay } : null,
      intervalBanner: this.intervalBanner,
      gameEndSummary: this.gameEndSummary ? { ...this.gameEndSummary } : null,
      matchEndSummary: this.matchEndSummary
        ? {
            ...this.matchEndSummary,
            gameScores: this.matchEndSummary.gameScores.map((g) => ({ ...g })),
          }
        : null,
      matchWinner: rs.matchWinner ? (rs.matchWinner === 'playerA' ? 'human' : 'ai') : null,
      humanBurstStamina: human.burstStamina,
      humanFatigue: human.fatigue,
      splitStepStatus: human.splitStepStatus,
      splitStepBoostMs: Math.round(human.splitStepBoostRemaining * 1000),
      footworkAction: human.action,
      recoveryRatio,
      isHoldingSwing: human.isHoldingSwing,
      holdChargeRatio: chargeRatio,
      holdShotCategory: this.humanHoldCategory,
      previewContextualShot,
      holdPreviewLabel,
      holdGoldenRange,
      holdChargeZone,
      lastHitFeedback: this.lastHitFeedback ? { ...this.lastHitFeedback } : null,
      shuttleSpeedKmh: Vec3Math.length(this.shuttle.velocity) * 3.6,
      aiDifficulty: this.aiBots.playerB1.getDifficulty(),
      gamepadConnected: this.gamepadConnected,
      assistMode: this.assistEngine.getMode(),
      autoSplitEnabled: this.assistEngine.isAutoSplitEnabled(),
      doublesOwnership: this.lastAssistOutput?.doublesOwnership ?? null,
      playMode: this.playMode,
      arcadeEnergy: { ...this.arcadeEnergy },
      humanUltimateReady:
        this.playMode === 'ARCADE' && canTriggerUltimate(this.arcadeEnergy, 'human'),
      armedUltimate: this.armedUltimate ? { ...this.armedUltimate } : null,
      activeUltimate: this.activeUltimate ? { ...this.activeUltimate } : null,
      equippedUltimateId: this.equippedUltimateId,
      mirageDecoyPositions: this.mirageDecoyPositions
        ? [{ ...this.mirageDecoyPositions[0] }, { ...this.mirageDecoyPositions[1] }]
        : null,
      mirageClonePositions: this.mirageClonePositions
        ? [
            { ...this.mirageClonePositions[0] },
            { ...this.mirageClonePositions[1] },
            { ...this.mirageClonePositions[2] },
          ]
        : null,
      lastPointUsedUltimate: this.lastPointUsedUltimate,
      ...(() => {
        const cd = getSwingCooldownProgress(this.humanSwingState);
        const locked = isSwingLocked({
          phase: this.phase,
          isHumanServer: rs.activeServerSlot === 'playerA1',
          myTeamHitLast: this.lastHitterTeam === 'playerA',
          isShuttleGrounded: this.shuttle.isGrounded,
        });
        return {
          swingCooldownRatio: cd.remainingRatio,
          swingIsWhiff: cd.isWhiff,
          swingLocked: locked,
        };
      })(),
    };
  }
}

export function formatShotCategoryLabel(cat: ShotCategory): string {
  switch (cat) {
    case 'jump_smash':
      return '跳殺重扣';
    case 'jump_drop':
      return '跳起切球';
    case 'attacking_clear':
      return '跳起平高球';
    case 'smash':
      return '下壓殺球';
    case 'drive':
      return '平抽快壓';
    case 'net_kill':
      return '網前撲殺';
    case 'slice_drop':
      return '滑板劈吊';
    case 'soft_transition':
      return '軟擋過渡';
    case 'net_drop':
      return '貼網放網';
    case 'net_tumble':
      return '貼網搓球';
    case 'cross_net':
      return '網前勾對角';
    case 'net_push':
      return '網前平推';
    case 'clear':
      return '高遠球';
    case 'lift':
      return '防守挑球';
    case 'short_serve':
      return '網前短發';
    case 'high_serve':
      return '高遠發球';
    case 'flick_serve':
      return '平快偷發';
    case 'frame_mishit':
      return '木框折射';
  }
}

export const BWF_SINGLES_HALF_W = BWF_COURT.SINGLES_HALF_WIDTH;
export const BWF_COURT_HALF_L = BWF_COURT.HALF_COURT_LENGTH;
