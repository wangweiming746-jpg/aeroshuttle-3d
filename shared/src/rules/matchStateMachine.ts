import type { Vec3 } from '../physics/types.js';
import {
  isPointInServiceBox,
  isWholeShuttleBelowServeLine,
  type CourtSide,
  type MatchMode,
  type ServiceCourt,
} from './courtGeometry.js';
import {
  canLocalPlayerChallenge,
  computeDistanceToActiveOuterLineMm,
  evaluateLineJudgeCall,
  evaluateTrueGroundCall,
  isHawkEyeEligibleCall,
  type HawkEyeChallengeOutcome,
  type LineJudgeCallResult,
  type PointEligibilityEvent,
  type PointReasonCode,
  type TrajectoryFrame,
} from './hawkEye.js';
import { createMatchRuleConfig, type MatchRuleConfig } from './matchRuleConfig.js';

export type CompetitorId = 'playerA' | 'playerB';

export type PlayerSlotId = 'playerA1' | 'playerA2' | 'playerB1' | 'playerB2';

export function slotToTeam(slot: PlayerSlotId): CompetitorId {
  return slot === 'playerA1' || slot === 'playerA2' ? 'playerA' : 'playerB';
}

export function getTeamSlots(team: CompetitorId, mode: MatchMode): PlayerSlotId[] {
  if (mode === 'singles') {
    return [team === 'playerA' ? 'playerA1' : 'playerB1'];
  }
  return team === 'playerA' ? ['playerA1', 'playerA2'] : ['playerB1', 'playerB2'];
}

export interface GameScoreEntry {
  game: number;
  playerA: number;
  playerB: number;
  winner: CompetitorId;
}

export interface MatchRuleEvent {
  type:
    | 'POINT_AWARDED'
    | 'INTERVAL_TRIGGERED'
    | 'CHANGE_OF_ENDS'
    | 'GAME_WON'
    | 'MATCH_WON'
    | 'CHALLENGE_OVERTURNED'
    | 'CHALLENGE_UPHELD';
  message: string;
  winner?: CompetitorId;
}

export interface MatchRuleState {
  config: MatchRuleConfig;
  currentGame: number;
  gamesWon: Record<CompetitorId, number>;
  scores: Record<CompetitorId, number>;
  gameHistory: GameScoreEntry[];
  server: CompetitorId;
  /** BWF Doubles service court assignments per player slot */
  doublesCourtSide: Record<PlayerSlotId, ServiceCourt>;
  activeServerSlot: PlayerSlotId;
  activeReceiverSlot: PlayerSlotId;
  /** false => playerA on -1 (-Z), playerB on +1 (+Z); true => swapped */
  sidesSwapped: boolean;
  /** Multiplies base arena HVAC wind vector (+1 or -1 when sides swap) */
  windMultiplier: 1 | -1;
  challengesRemaining: Record<CompetitorId, number>;
  intervalTakenThisGame: boolean;
  decidingEndsSwitched: boolean;
  pendingInterval: boolean;
  pendingChangeOfEnds: boolean;
  pendingNextGame: boolean;
  matchWinner: CompetitorId | null;
  lastPointWinner: CompetitorId | null;
  lastPointReason: string;
  lastPoint: PointEligibilityEvent | null;
  lastLineCall: LineJudgeCallResult | null;
  challengeUsedOnCurrentPoint: boolean;
}

interface PrePointSnapshot {
  gamesWon: Record<CompetitorId, number>;
  scores: Record<CompetitorId, number>;
  gameHistory: GameScoreEntry[];
  server: CompetitorId;
  doublesCourtSide: Record<PlayerSlotId, ServiceCourt>;
  activeServerSlot: PlayerSlotId;
  activeReceiverSlot: PlayerSlotId;
  sidesSwapped: boolean;
  windMultiplier: 1 | -1;
  intervalTakenThisGame: boolean;
  decidingEndsSwitched: boolean;
  pendingInterval: boolean;
  pendingChangeOfEnds: boolean;
  pendingNextGame: boolean;
  matchWinner: CompetitorId | null;
}

export interface PointResolutionResult {
  winner: CompetitorId;
  lineCall: LineJudgeCallResult | null;
  events: MatchRuleEvent[];
}

export interface ChallengeRequestResult {
  accepted: boolean;
  rejectReason?: string;
  outcome?: HawkEyeChallengeOutcome;
  events: MatchRuleEvent[];
}

function initialDoublesCourtSide(): Record<PlayerSlotId, ServiceCourt> {
  return {
    playerA1: 'right',
    playerA2: 'left',
    playerB1: 'right',
    playerB2: 'left',
  };
}

export interface ServePreconditionResult {
  legal: boolean;
  reason?: string;
}

export class BwfMatchStateMachine {
  private state: MatchRuleState;
  private prePointSnapshot: PrePointSnapshot | null = null;

  constructor(config: MatchRuleConfig = createMatchRuleConfig('BWF_21')) {
    this.state = this.createInitialState(config);
  }

  private createInitialState(config: MatchRuleConfig): MatchRuleState {
    return {
      config: { ...config },
      currentGame: 1,
      gamesWon: { playerA: 0, playerB: 0 },
      scores: { playerA: 0, playerB: 0 },
      gameHistory: [],
      server: 'playerA',
      doublesCourtSide: initialDoublesCourtSide(),
      activeServerSlot: 'playerA1',
      activeReceiverSlot: 'playerB1',
      sidesSwapped: false,
      windMultiplier: 1,
      challengesRemaining: {
        playerA: config.challengesPerGame,
        playerB: config.challengesPerGame,
      },
      intervalTakenThisGame: false,
      decidingEndsSwitched: false,
      pendingInterval: false,
      pendingChangeOfEnds: false,
      pendingNextGame: false,
      matchWinner: null,
      lastPointWinner: null,
      lastPointReason: '',
      lastPoint: null,
      lastLineCall: null,
      challengeUsedOnCurrentPoint: false,
    };
  }

  public reset(newConfig?: MatchRuleConfig): void {
    const cfg = newConfig ? { ...newConfig } : this.state.config;
    this.state = this.createInitialState(cfg);
    this.prePointSnapshot = null;
  }

  public getState(): MatchRuleState {
    return {
      ...this.state,
      config: { ...this.state.config },
      gamesWon: { ...this.state.gamesWon },
      scores: { ...this.state.scores },
      gameHistory: this.state.gameHistory.map((g) => ({ ...g })),
      doublesCourtSide: { ...this.state.doublesCourtSide },
      challengesRemaining: { ...this.state.challengesRemaining },
      lastPoint: this.state.lastPoint ? { ...this.state.lastPoint } : null,
      lastLineCall: this.state.lastLineCall ? { ...this.state.lastLineCall } : null,
    };
  }

  public getCompetitorSide(id: CompetitorId): CourtSide {
    if (!this.state.sidesSwapped) {
      return id === 'playerA' ? -1 : 1;
    }
    return id === 'playerA' ? 1 : -1;
  }

  public getOpponent(id: CompetitorId): CompetitorId {
    return id === 'playerA' ? 'playerB' : 'playerA';
  }

  /**
   * Singles BWF service court rule: even score (including 0) => right box; odd => left box.
   */
  public getServerServiceCourt(): ServiceCourt {
    return this.state.scores[this.state.server] % 2 === 0 ? 'right' : 'left';
  }

  public getRequiredReceiverServiceBox(): { targetSide: CourtSide; serviceCourt: ServiceCourt } {
    const receiver = this.getOpponent(this.state.server);
    return {
      targetSide: this.getCompetitorSide(receiver),
      serviceCourt: this.getServerServiceCourt(),
    };
  }

  private syncActiveDoublesSlots(): void {
    const mode = this.state.config.matchMode;
    const serverTeam = this.state.server;
    const receiverTeam = this.getOpponent(serverTeam);
    if (mode === 'singles') {
      this.state.activeServerSlot = serverTeam === 'playerA' ? 'playerA1' : 'playerB1';
      this.state.activeReceiverSlot = receiverTeam === 'playerA' ? 'playerA1' : 'playerB1';
      return;
    }
    const court = this.getServerServiceCourt();
    const sSlots = getTeamSlots(serverTeam, 'doubles');
    const rSlots = getTeamSlots(receiverTeam, 'doubles');
    this.state.activeServerSlot =
      sSlots.find((s) => this.state.doublesCourtSide[s] === court) ?? sSlots[0];
    this.state.activeReceiverSlot =
      rSlots.find((s) => this.state.doublesCourtSide[s] === court) ?? rSlots[0];
  }

  /**
   * Validate BWF Law 9.1.6 (shuttle <= 1.15 m), server slot order, and service box stance.
   */
  public validateServePreconditions(params: {
    serverSlot: PlayerSlotId;
    serverPos: Vec3;
    shuttleY: number;
    shuttleNoseY: number;
  }): ServePreconditionResult {
    if (params.serverSlot !== this.state.activeServerSlot) {
      return { legal: false, reason: `發球輪轉違例：應由 ${this.state.activeServerSlot} 發球` };
    }
    if (!isWholeShuttleBelowServeLine(params.shuttleY, params.shuttleNoseY)) {
      return { legal: false, reason: '發球過高違例（BWF Law 9.1.6：整球須低於 1.15 m）！' };
    }
    const team = slotToTeam(params.serverSlot);
    const serverSide = this.getCompetitorSide(team);
    const serviceCourt = this.getServerServiceCourt();
    const boxCall = isPointInServiceBox(
      params.serverPos.x,
      params.serverPos.z,
      this.state.config.matchMode,
      serverSide,
      serviceCourt,
      0.35,
    );
    if (!boxCall.inBounds) {
      return { legal: false, reason: '發球站位違例（須站於規定發球區內）！' };
    }
    return { legal: true };
  }

  /**
   * 驗證雙打接發球觸球者是否為指定對角接發球員（BWF Law 11）
   */
  public validateServeReturnReceiver(
    hitterSlot: PlayerSlotId,
    isServeFlight: boolean,
  ): { legal: boolean; faultReason?: string } {
    if (!isServeFlight) return { legal: true };
    const receiverTeam: CompetitorId = this.state.server === 'playerA' ? 'playerB' : 'playerA';
    const hitterTeam = slotToTeam(hitterSlot);
    if (hitterTeam !== receiverTeam) {
      return { legal: true };
    }
    if (
      this.state.config.matchMode === 'doubles' &&
      hitterSlot !== this.state.activeReceiverSlot
    ) {
      return {
        legal: false,
        faultReason: `雙打發球違例：非指定接發球員（${hitterSlot} 誤接，應由 ${this.state.activeReceiverSlot} 接發）！`,
      };
    }
    return { legal: true };
  }

  private capturePrePointSnapshot(): void {
    this.prePointSnapshot = {
      gamesWon: { ...this.state.gamesWon },
      scores: { ...this.state.scores },
      gameHistory: this.state.gameHistory.map((g) => ({ ...g })),
      server: this.state.server,
      doublesCourtSide: { ...this.state.doublesCourtSide },
      activeServerSlot: this.state.activeServerSlot,
      activeReceiverSlot: this.state.activeReceiverSlot,
      sidesSwapped: this.state.sidesSwapped,
      windMultiplier: this.state.windMultiplier,
      intervalTakenThisGame: this.state.intervalTakenThisGame,
      decidingEndsSwitched: this.state.decidingEndsSwitched,
      pendingInterval: this.state.pendingInterval,
      pendingChangeOfEnds: this.state.pendingChangeOfEnds,
      pendingNextGame: this.state.pendingNextGame,
      matchWinner: this.state.matchWinner,
    };
  }

  private restorePrePointSnapshot(): void {
    if (!this.prePointSnapshot) {
      return;
    }
    const snap = this.prePointSnapshot;
    this.state.gamesWon = { ...snap.gamesWon };
    this.state.scores = { ...snap.scores };
    this.state.gameHistory = snap.gameHistory.map((g) => ({ ...g }));
    this.state.server = snap.server;
    this.state.doublesCourtSide = { ...snap.doublesCourtSide };
    this.state.activeServerSlot = snap.activeServerSlot;
    this.state.activeReceiverSlot = snap.activeReceiverSlot;
    this.state.sidesSwapped = snap.sidesSwapped;
    this.state.windMultiplier = snap.windMultiplier;
    this.state.intervalTakenThisGame = snap.intervalTakenThisGame;
    this.state.decidingEndsSwitched = snap.decidingEndsSwitched;
    this.state.pendingInterval = snap.pendingInterval;
    this.state.pendingChangeOfEnds = snap.pendingChangeOfEnds;
    this.state.pendingNextGame = snap.pendingNextGame;
    this.state.matchWinner = snap.matchWinner;
  }

  private hasWonGame(winnerScore: number, loserScore: number): boolean {
    const cfg = this.state.config;
    if (winnerScore >= cfg.capPoints) {
      return true;
    }
    if (winnerScore >= cfg.targetPoints) {
      if (winnerScore - loserScore >= cfg.winByMargin) {
        return true;
      }
      // Before deuce threshold (e.g. 21-19 or 15-13), reaching targetPoints wins
      if (loserScore < cfg.deuceThreshold) {
        return true;
      }
    }
    return false;
  }

  private applyPointOutcome(winner: CompetitorId, reason: string): MatchRuleEvent[] {
    const events: MatchRuleEvent[] = [];
    const prevServer = this.state.server;
    const loser = this.getOpponent(winner);
    const cfg = this.state.config;

    this.state.scores[winner] += 1;
    this.state.server = winner;
    this.state.lastPointWinner = winner;
    this.state.lastPointReason = reason;

    // BWF Law 11 Doubles Rotation: serving team swaps left/right only if serving team wins the rally
    if (cfg.matchMode === 'doubles' && winner === prevServer) {
      for (const slot of getTeamSlots(prevServer, 'doubles')) {
        this.state.doublesCourtSide[slot] =
          this.state.doublesCourtSide[slot] === 'right' ? 'left' : 'right';
      }
    }
    this.syncActiveDoublesSlots();

    events.push({
      type: 'POINT_AWARDED',
      message: reason,
      winner,
    });

    const wScore = this.state.scores[winner];
    const lScore = this.state.scores[loser];

    // Check game win
    if (this.hasWonGame(wScore, lScore)) {
      this.state.gamesWon[winner] += 1;
      this.state.gameHistory.push({
        game: this.state.currentGame,
        playerA: this.state.scores.playerA,
        playerB: this.state.scores.playerB,
        winner,
      });

      events.push({
        type: 'GAME_WON',
        message: `第 ${this.state.currentGame} 局結束 (${this.state.scores.playerA} : ${this.state.scores.playerB})`,
        winner,
      });

      if (this.state.gamesWon[winner] >= cfg.gamesToWin) {
        this.state.matchWinner = winner;
        this.state.pendingNextGame = false;
        events.push({
          type: 'MATCH_WON',
          message: `比賽結束 (${this.state.gamesWon.playerA} : ${this.state.gamesWon.playerB})`,
          winner,
        });
      } else {
        this.state.pendingNextGame = true;
      }
      return events;
    }

    // Check mid-game technical interval & deciding-game change of ends
    const leadingScore = Math.max(wScore, lScore);
    if (!this.state.intervalTakenThisGame && leadingScore >= cfg.intervalPoints) {
      this.state.intervalTakenThisGame = true;
      this.state.pendingInterval = true;
      events.push({
        type: 'INTERVAL_TRIGGERED',
        message: `${cfg.intervalPoints} 分技術暫停`,
      });
    }

    const isDecidingGame = this.state.currentGame === cfg.bestOfGames;
    if (
      isDecidingGame &&
      !this.state.decidingEndsSwitched &&
      leadingScore >= cfg.decidingGameChangeEndsPoints
    ) {
      this.state.decidingEndsSwitched = true;
      this.state.sidesSwapped = !this.state.sidesSwapped;
      this.state.windMultiplier = this.state.windMultiplier === 1 ? -1 : 1;
      this.state.pendingChangeOfEnds = true;
      events.push({
        type: 'CHANGE_OF_ENDS',
        message: `決勝局達 ${cfg.decidingGameChangeEndsPoints} 分自動換邊（風場反轉）`,
      });
    }

    return events;
  }

  /**
   * Record a non-challengeable fault (e.g., hitting net mesh/post, serve height > 1.15 m, double hit).
   */
  public recordNonChallengeableFault(
    faultPlayer: CompetitorId,
    reason: string,
    reasonCode?: PointReasonCode,
  ): PointResolutionResult {
    this.capturePrePointSnapshot();
    this.state.lastLineCall = null;
    this.state.challengeUsedOnCurrentPoint = false;

    const winner = this.getOpponent(faultPlayer);
    const resolvedCode: PointReasonCode =
      reasonCode ?? inferFaultReasonCode(reason);
    this.state.lastPoint = {
      reason: resolvedCode,
      winnerSide: winner,
      isGroundLineCall: false,
    };
    const events = this.applyPointOutcome(winner, reason);
    return { winner, lineCall: null, events };
  }

  /**
   * Evaluate shuttle ground landing through BWF true geometry + Line Judge initial call layer.
   */
  public recordGroundLanding(params: {
    impactPos: Vec3;
    lastHitter: CompetitorId;
    isServeShot: boolean;
    rng?: () => number;
    forceLineJudgeError?: boolean;
    forceEgregiousBlunder?: boolean;
  }): PointResolutionResult {
    this.capturePrePointSnapshot();
    this.state.challengeUsedOnCurrentPoint = false;

    const cfg = this.state.config;
    const receiver = this.getOpponent(params.lastHitter);
    const receiverSide = this.getCompetitorSide(receiver);

    const serviceCtx = params.isServeShot
      ? {
          targetSide: receiverSide,
          serviceCourt: this.getServerServiceCourt(),
        }
      : undefined;

    const trueCall = evaluateTrueGroundCall(
      params.impactPos,
      cfg.matchMode,
      cfg.corkProjectionRadiusMeters,
      serviceCtx,
    );

    const lineCall = evaluateLineJudgeCall(
      trueCall,
      params.impactPos,
      cfg,
      params.rng,
      params.forceLineJudgeError,
      params.forceEgregiousBlunder,
    );
    if (cfg.hawkEyeEnabled === false || cfg.challengesPerGame <= 0) {
      lineCall.isChallengeable = false;
    }
    this.state.lastLineCall = lineCall;

    // Determine winner according to Line Judge's initial call
    const preliminaryWinner = this.resolveWinnerFromInBounds(
      lineCall.calledInBounds,
      params.lastHitter,
      params.impactPos,
      params.isServeShot,
    );

    const activeOuterLineDistMm = computeDistanceToActiveOuterLineMm(
      params.impactPos,
      cfg.matchMode,
      params.isServeShot,
      cfg.corkProjectionRadiusMeters,
      serviceCtx,
    );

    this.state.lastPoint = {
      reason: lineCall.calledInBounds ? 'LINE_IN' : 'LINE_OUT',
      winnerSide: preliminaryWinner,
      isGroundLineCall: true,
      absDistanceToLineMm: activeOuterLineDistMm,
    };

    const reason = this.formatLandingReason(
      lineCall.calledInBounds,
      params.isServeShot,
      preliminaryWinner,
      params.lastHitter,
    );

    const events = this.applyPointOutcome(preliminaryWinner, reason);
    return {
      winner: preliminaryWinner,
      lineCall,
      events,
    };
  }

  private resolveWinnerFromInBounds(
    inBounds: boolean,
    lastHitter: CompetitorId,
    impactPos: Vec3,
    isServeShot: boolean,
  ): CompetitorId {
    if (!inBounds) {
      return this.getOpponent(lastHitter);
    }
    if (isServeShot) {
      return lastHitter;
    }
    const hitterSide = this.getCompetitorSide(lastHitter);
    const landedOnOpponentSide = impactPos.z * hitterSide < 0;
    return landedOnOpponentSide ? lastHitter : this.getOpponent(lastHitter);
  }

  private formatLandingReason(
    inBounds: boolean,
    isServeShot: boolean,
    winner: CompetitorId,
    lastHitter: CompetitorId,
  ): string {
    if (isServeShot) {
      return inBounds ? '發球壓線界內得分！' : '司線判發球出界（未落入對角發球區）';
    }
    if (inBounds) {
      return winner === lastHitter ? '司線判：界內得分！' : '司線判：界內（對手擊球得分）';
    }
    return '司線判：出界失誤！';
  }

  /**
   * Process BWF IRS Hawk-Eye challenge on the most recent ground landing point.
   *  - Overturned: restores pre-point state, awards point & serve to true winner, keeps challenge count.
   *  - Upheld: keeps original score & serve, deducts 1 challenge from challenger.
   */
  public requestChallenge(
    challenger: CompetitorId,
    replayFrames: TrajectoryFrame[],
    lastHitter: CompetitorId,
    isServeShot: boolean,
  ): ChallengeRequestResult {
    const lineCall = this.state.lastLineCall;
    if (!lineCall || !lineCall.isChallengeable || !isHawkEyeEligibleCall(this.state.lastPoint)) {
      return {
        accepted: false,
        rejectReason: '僅落地界內／界外判決可提出鷹眼挑戰',
        events: [],
      };
    }
    if (!canLocalPlayerChallenge(
      {
        phase: 'CHALLENGE_WINDOW',
        lastPoint: this.state.lastPoint,
        challengesRemaining: this.state.challengesRemaining,
        alreadyChallengedThisPoint: this.state.challengeUsedOnCurrentPoint,
      },
      challenger,
    )) {
      const rejectReason = this.state.challengeUsedOnCurrentPoint
        ? '本分已使用過鷹眼挑戰'
        : this.state.lastPoint?.winnerSide === challenger
          ? '得分方不可對已得分之球提出挑戰'
          : '本局鷹眼挑戰次數已用盡';
      return {
        accepted: false,
        rejectReason,
        events: [],
      };
    }

    this.state.challengeUsedOnCurrentPoint = true;
    const overturned = lineCall.calledInBounds !== lineCall.trueInBounds;
    const events: MatchRuleEvent[] = [];

    if (overturned) {
      // Successful challenge: keep remaining challenge count, reverse preliminary score & serve
      this.restorePrePointSnapshot();
      const trueWinner = this.resolveWinnerFromInBounds(
        lineCall.trueInBounds,
        lastHitter,
        lineCall.impactPosition,
        isServeShot,
      );
      this.state.lastPoint = {
        reason: lineCall.trueInBounds ? 'LINE_IN' : 'LINE_OUT',
        winnerSide: trueWinner,
        isGroundLineCall: true,
        absDistanceToLineMm: lineCall.absDistanceToLineMm,
      };
      const trueReason = lineCall.trueInBounds
        ? `鷹眼改判 IN (${lineCall.absDistanceToLineMm.toFixed(1)} mm)！挑戰成功`
        : `鷹眼改判 OUT (${lineCall.absDistanceToLineMm.toFixed(1)} mm)！挑戰成功`;

      const scoreEvents = this.applyPointOutcome(trueWinner, trueReason);
      events.push(
        {
          type: 'CHALLENGE_OVERTURNED',
          message: trueReason,
          winner: trueWinner,
        },
        ...scoreEvents,
      );
    } else {
      // Upheld: deduct 1 challenge
      this.state.challengesRemaining[challenger] = Math.max(
        0,
        this.state.challengesRemaining[challenger] - 1,
      );
      events.push({
        type: 'CHALLENGE_UPHELD',
        message: `鷹眼維持原判 ${lineCall.trueInBounds ? 'IN' : 'OUT'}（剩餘 ${this.state.challengesRemaining[challenger]} 次）`,
      });
    }

    const outcome: HawkEyeChallengeOutcome = {
      challenger,
      calledInBounds: lineCall.calledInBounds,
      trueInBounds: lineCall.trueInBounds,
      overturned,
      challengesRemainingAfter: this.state.challengesRemaining[challenger],
      marginMm: lineCall.marginMm,
      absDistanceToLineMm: lineCall.absDistanceToLineMm,
      impactPosition: { ...lineCall.impactPosition },
      corkRadiusMeters: lineCall.corkRadiusMeters,
      closestLineAxis: lineCall.closestLineAxis,
      closestLineCoord: lineCall.closestLineCoord,
      replayFrames: replayFrames.map((f) => ({
        ...f,
        position: { ...f.position },
        velocity: { ...f.velocity },
        noseAxis: { ...f.noseAxis },
        orientation: { ...f.orientation },
      })),
    };

    return {
      accepted: true,
      outcome,
      events,
    };
  }

  /**
   * Commit pending next-game transitions (after challenge window closes or Hawk-Eye finishes).
   */
  public commitPendingTransitions(): void {
    if (this.state.pendingNextGame && !this.state.matchWinner) {
      this.state.pendingNextGame = false;
      this.state.currentGame += 1;
      this.state.scores = { playerA: 0, playerB: 0 };
      this.state.doublesCourtSide = initialDoublesCourtSide();
      this.syncActiveDoublesSlots();
      this.state.challengesRemaining = {
        playerA: this.state.config.challengesPerGame,
        playerB: this.state.config.challengesPerGame,
      };
      this.state.intervalTakenThisGame = false;
      this.state.sidesSwapped = !this.state.sidesSwapped;
      this.state.windMultiplier = this.state.windMultiplier === 1 ? -1 : 1;
      this.state.pendingChangeOfEnds = true;
      this.prePointSnapshot = null;
    }
  }

  public acknowledgeBreak(): void {
    this.state.pendingInterval = false;
    this.state.pendingChangeOfEnds = false;
  }
}

function inferFaultReasonCode(reason: string): PointReasonCode {
  const lower = reason.toLowerCase();
  if (lower.includes('觸網') || lower.includes('net touch')) return 'NET_TOUCH';
  if (lower.includes('下網') || lower.includes('掛網') || lower.includes('網') || lower.includes('net')) {
    return 'NET_HIT';
  }
  if (lower.includes('連擊') || lower.includes('double')) return 'DOUBLE_HIT';
  if (lower.includes('身體') || lower.includes('body')) return 'BODY_HIT';
  if (lower.includes('發球') || lower.includes('serve')) return 'SERVICE_FAULT';
  return 'NET_FAULT';
}
