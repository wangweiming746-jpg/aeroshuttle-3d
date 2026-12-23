import {
  BWF_COURT,
  BWF_SHUTTLE,
  BwfMatchStateMachine,
  DEFAULT_EGREGIOUS_ERROR_RATE,
  DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
  DEFAULT_GAME_BALANCE_CONFIG,
  DIVE_REACH,
  FIXED_DT,
  LUNGE_REACH,
  NORMAL_REACH,
  RallyTrajectoryRecorder,
  SERVER_MIN_SWING_INTERVAL_SEC,
  SparringAI,
  Vec3Math,
  canLocalPlayerChallenge,
  clampEgregiousErrorRate,
  clampTouchRandomSmashTarget,
  computeContactSweetSpotOffset,
  createMatchRuleConfig,
  createPlayerState,
  createShuttleState,
  getTeamSlots,
  intentToTacticalCategory,
  normalizeAiDifficulty,
  normalizeChargeFromHold,
  resolveRacketHit,
  resolveServeTarget,
  resolveWind,
  slotToTeam,
  stepPlayerFootwork,
  stepShuttle,
  validateGameBalanceConfig,
  type AntiCheatViolationCode,
  type CompetitorId,
  type GameBalanceConfig,
  type HitResolutionResult,
  type MatchMode,
  type OnlineHitClaimPacket,
  type OnlineHitFeedback,
  type OnlineInputPacket,
  type OnlineMatchPhase,
  type OnlinePlayerStateDTO,
  type OnlineStateSnapshot,
  type PlayerMoveInput,
  type PlayerSlotId,
  type PlayerState,
  type PointReasonCode,
  type RoomPlayerMeta,
  type RoomRuleOptions,
  type ServerMessage,
  type ShuttleSimOptions,
  type ShuttleSnapshot,
  type ShuttleState,
  type Vec3,
} from '@aeroshuttle/shared';
import {
  validateHitClaimShape,
  validateMovementInput,
  type AntiCheatLogEntry,
} from './antiCheat.js';
import { HistoryRingBuffer } from './historyRingBuffer.js';

const ALL_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerB1', 'playerA2', 'playerB2'];
const SINGLES_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerB1'];

const HISTORY_CAPACITY = 48; // fixed pre-allocated ring buffer slots (~200 ms at 240 Hz)
const MAX_LAG_COMP_TICKS = 29; // ~120.8 ms one-way lag compensation limit
export const RECONNECT_GRACE_SEC = 15;
const SCENE_READY_FAILSAFE_SEC = 3.5;
const HAWKEYE_REPLAY_SEC = 5.4;
const NON_CHALLENGE_PAUSE_SEC = 1.65;

export interface RoomTransportCallbacks {
  sendToSlot: (slotId: PlayerSlotId, message: ServerMessage) => void;
  broadcast: (message: ServerMessage) => void;
}

export function normalizeSlotId(slotOrTeam: CompetitorId | PlayerSlotId): PlayerSlotId {
  if (slotOrTeam === 'playerA') return 'playerA1';
  if (slotOrTeam === 'playerB') return 'playerB1';
  return slotOrTeam;
}

export class GameRoom {
  public readonly roomCode: string;
  public options: RoomRuleOptions;
  public matchMode: MatchMode;
  private activeSlots: readonly PlayerSlotId[];
  private readonly callbacks: RoomTransportCallbacks;
  private readonly ruleMachine: BwfMatchStateMachine;
  private readonly recorder = new RallyTrajectoryRecorder();
  private readonly baseWind: Vec3 = { x: 0, y: 0, z: 1.2 };

  private tick = 0;
  private simTime = 0;
  private accumulator = 0;
  private phase: OnlineMatchPhase = 'WAITING_FOR_OPPONENT';
  private lastHitter: CompetitorId = 'playerA';
  private isServeFlight = false;
  private rallyCount = 0;

  private players: Record<PlayerSlotId, PlayerState>;
  private playerNames: Record<PlayerSlotId, string> = {
    playerA1: '房主 A1',
    playerA2: '隊友 A2',
    playerB1: '對手 B1',
    playerB2: '對手 B2',
  };
  private occupied: Record<PlayerSlotId, boolean> = {
    playerA1: false,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };
  private connected: Record<PlayerSlotId, boolean> = {
    playerA1: false,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };
  private isBotSlot: Record<PlayerSlotId, boolean> = {
    playerA1: false,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };
  private botControllers: Partial<Record<PlayerSlotId, SparringAI>> = {};
  private tokens: Record<PlayerSlotId, string>;
  private disconnectGraceRemaining: Record<PlayerSlotId, number> = {
    playerA1: 0,
    playerA2: 0,
    playerB1: 0,
    playerB2: 0,
  };

  private latestInput: Record<PlayerSlotId, OnlineInputPacket | null> = {
    playerA1: null,
    playerA2: null,
    playerB1: null,
    playerB2: null,
  };
  private pendingEdges: Record<
    PlayerSlotId,
    { split: boolean; splitPower: number; lunge: boolean; dive: boolean; jump: boolean }
  > = {
    playerA1: { split: false, splitPower: 1, lunge: false, dive: false, jump: false },
    playerA2: { split: false, splitPower: 1, lunge: false, dive: false, jump: false },
    playerB1: { split: false, splitPower: 1, lunge: false, dive: false, jump: false },
    playerB2: { split: false, splitPower: 1, lunge: false, dive: false, jump: false },
  };
  private lastAckSeq: Record<PlayerSlotId, number> = {
    playerA1: 0,
    playerA2: 0,
    playerB1: 0,
    playerB2: 0,
  };
  private lastHitTime: Record<CompetitorId, number> = { playerA: -999, playerB: -999 };

  private shuttle: ShuttleState;
  private axialSpinAngle = 0;
  private lastHitFeedback: OnlineHitFeedback | null = null;
  private lineJudgeAnnouncement: string | null = null;
  private pointBanner: string | null = '等待球員加入房間…';
  private intervalBanner: string | null = null;

  private challengeWindowRemaining = 0;
  private nonChallengePauseTimer = 0;
  private hawkEyeElapsed = 0;
  private botServeWaitTimer = 0.85;
  private debugEdgeCount = 0;
  private debugForceError = false;
  private debugForceBlunder = false;
  private readonly history = new HistoryRingBuffer(HISTORY_CAPACITY);
  private readonly balanceConfig: GameBalanceConfig;
  private readonly antiCheatLog: AntiCheatLogEntry[] = [];
  private readonly lastInputTimeMs: Record<PlayerSlotId, number> = {
    playerA1: 0,
    playerA2: 0,
    playerB1: 0,
    playerB2: 0,
  };
  private readonly lastSlotHitTime: Record<PlayerSlotId, number> = {
    playerA1: -999,
    playerA2: -999,
    playerB1: -999,
    playerB2: -999,
  };
  private readonly lastSlotSwingTime: Record<PlayerSlotId, number> = {
    playerA1: -999,
    playerA2: -999,
    playerB1: -999,
    playerB2: -999,
  };
  private readonly lastConsumedServeSeq: Record<PlayerSlotId, number> = {
    playerA1: -1,
    playerA2: -1,
    playerB1: -1,
    playerB2: -1,
  };
  private readonly readyState: Record<PlayerSlotId, boolean> = {
    playerA1: true,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };
  private readonly playerPings: Record<PlayerSlotId, number> = {
    playerA1: 0,
    playerA2: 0,
    playerB1: 0,
    playerB2: 0,
  };
  private readonly sceneReadySlots: Record<PlayerSlotId, boolean> = {
    playerA1: false,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };
  private sceneReadyWaitRemaining = 0;
  private sceneReadyComplete = false;
  private rematchProposerSlot: PlayerSlotId | null = null;

  constructor(
    roomCode: string,
    options: RoomRuleOptions,
    callbacks: RoomTransportCallbacks,
    balanceConfig: GameBalanceConfig = DEFAULT_GAME_BALANCE_CONFIG,
  ) {
    this.roomCode = roomCode;
    this.balanceConfig = validateGameBalanceConfig(balanceConfig).config;
    this.matchMode = options.matchMode ?? 'singles';
    const blunderRate = clampEgregiousErrorRate(
      options.egregiousErrorRate ?? this.balanceConfig.rulesAndJudge.egregiousErrorRate ?? DEFAULT_EGREGIOUS_ERROR_RATE,
    );
    this.options = {
      ...options,
      matchMode: this.matchMode,
      assistPolicy: options.assistPolicy ?? 'open',
      egregiousErrorRate: blunderRate,
      aiDifficulty: normalizeAiDifficulty(options.aiDifficulty),
      windEnabled: options.windEnabled ?? true,
      hawkEyeEnabled: options.hawkEyeEnabled ?? true,
      emptySlotPolicy: options.emptySlotPolicy ?? 'wait_human',
    };
    this.activeSlots = this.matchMode === 'doubles' ? ALL_SLOTS : SINGLES_SLOTS;
    this.callbacks = callbacks;

    this.ruleMachine = new BwfMatchStateMachine(this.buildRuleConfigFromOptions(this.options));

    this.tokens = {
      playerA1: `${roomCode}-A1-${Math.random().toString(36).slice(2, 10)}`,
      playerA2: `${roomCode}-A2-${Math.random().toString(36).slice(2, 10)}`,
      playerB1: `${roomCode}-B1-${Math.random().toString(36).slice(2, 10)}`,
      playerB2: `${roomCode}-B2-${Math.random().toString(36).slice(2, 10)}`,
    };

    this.players = {
      playerA1: createPlayerState('playerA1', -1, { x: -0.85, y: 0, z: -2.45 }),
      playerA2: createPlayerState('playerA2', -1, { x: 0.85, y: 0, z: -4.2 }),
      playerB1: createPlayerState('playerB1', 1, { x: 0.85, y: 0, z: 2.55 }),
      playerB2: createPlayerState('playerB2', 1, { x: -0.85, y: 0, z: 4.2 }),
    };
    this.shuttle = this.makeServeReadyShuttle('playerA1');
  }

  private buildRuleConfigFromOptions(opts: RoomRuleOptions) {
    const rj = this.balanceConfig.rulesAndJudge;
    const blunderRate = clampEgregiousErrorRate(
      opts.egregiousErrorRate ?? rj.egregiousErrorRate ?? DEFAULT_EGREGIOUS_ERROR_RATE,
    );
    const hawkEyeEnabled = opts.hawkEyeEnabled ?? true;
    const isCustomBwf15 = opts.presetId === 'BWF_15';
    const isBwf21 = opts.presetId === 'BWF_21';
    return createMatchRuleConfig(opts.presetId, {
      lineJudgeMode: opts.lineJudgeMode,
      matchMode: opts.matchMode ?? 'singles',
      ...(isBwf21
        ? { targetPoints: rj.bwf21Target, capPoints: rj.bwf21Cap }
        : isCustomBwf15
          ? { targetPoints: rj.bwf15Target, capPoints: rj.bwf15Cap }
          : {}),
      windEnabled: opts.windEnabled ?? true,
      hawkEyeEnabled,
      challengesPerGame: hawkEyeEnabled ? rj.challengesPerGame : 0,
      challengeWindowSec: rj.challengeWindowSec,
      lineJudgeDisputeZoneMeters: rj.lineJudgeDisputeZoneMm / 1000,
      lineJudge: {
        egregiousMaxDistanceMm: rj.egregiousMaxDistanceMm ?? DEFAULT_EGREGIOUS_MAX_DISTANCE_MM,
        egregiousErrorRate: blunderRate,
      },
    });
  }

  public getTick(): number {
    return this.tick;
  }

  public getSlotToken(slotId: PlayerSlotId): string {
    return this.tokens[slotId];
  }

  public getPhase(): OnlineMatchPhase {
    return this.phase;
  }

  public getBalanceConfig(): GameBalanceConfig {
    return this.balanceConfig;
  }

  public getHistoryCapacity(): number {
    return this.history.getCapacity();
  }

  public getHistoryLength(): number {
    return this.history.getLength();
  }

  public getRecorderCapacity(): number {
    return this.recorder.getCapacity();
  }

  public getRecorderLength(): number {
    return this.recorder.getLength();
  }

  public getRecorderByteLength(): number {
    return this.recorder.getByteLength();
  }

  public getAntiCheatLog(): readonly AntiCheatLogEntry[] {
    return this.antiCheatLog;
  }

  private recordViolation(slotId: PlayerSlotId, code: AntiCheatViolationCode, reason: string): void {
    if (this.antiCheatLog.length >= 200) {
      this.antiCheatLog.shift();
    }
    this.antiCheatLog.push({ tick: this.tick, slotId, code, reason });
  }

  public getRuleMachine(): BwfMatchStateMachine {
    return this.ruleMachine;
  }

  public isFull(): boolean {
    return this.activeSlots.every((s) => this.occupied[s]);
  }

  public isEmptyAndExpired(): boolean {
    return this.activeSlots.every(
      (s) =>
        this.isBotSlot[s] ||
        (!this.connected[s] && (!this.occupied[s] || this.disconnectGraceRemaining[s] <= 0)),
    );
  }

  public getPlayersMeta(): RoomPlayerMeta[] {
    const list: RoomPlayerMeta[] = [];
    for (const s of this.activeSlots) {
      if (this.occupied[s]) {
        list.push({
          slot: slotToTeam(s),
          slotId: s,
          playerName: this.playerNames[s],
          connected: this.connected[s],
          isBot: this.isBotSlot[s],
          ready: this.isBotSlot[s] ? true : this.readyState[s],
          pingMs: this.isBotSlot[s] ? 0 : this.playerPings[s],
          isHost: s === 'playerA1',
        });
      }
    }
    return list;
  }

  public addOrReconnectPlayer(
    playerName: string,
    reconnectToken?: string,
  ):
    | { ok: true; slot: CompetitorId; slotId: PlayerSlotId; token: string; reconnected: boolean }
    | { ok: false; reason: string } {
    if (reconnectToken) {
      for (const s of this.activeSlots) {
        if (this.tokens[s] === reconnectToken && this.occupied[s] && !this.isBotSlot[s]) {
          this.connected[s] = true;
          this.disconnectGraceRemaining[s] = 0;
          this.callbacks.broadcast({
            type: 'PLAYER_RECONNECTED',
            slot: slotToTeam(s),
            slotId: s,
          });
          this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
          return { ok: true, slot: slotToTeam(s), slotId: s, token: this.tokens[s], reconnected: true };
        }
      }
      return { ok: false, reason: `重連憑證已失效或超過 ${RECONNECT_GRACE_SEC} 秒保留期` };
    }

    // Balance assignment order: A1 -> B1 -> A2 -> B2
    const nextSlot = this.activeSlots.find((s) => !this.occupied[s]) ?? null;
    if (!nextSlot) {
      return { ok: false, reason: `房間人數已滿 (${this.activeSlots.length}/${this.activeSlots.length})` };
    }

    this.occupied[nextSlot] = true;
    this.connected[nextSlot] = true;
    this.isBotSlot[nextSlot] = false;
    this.playerNames[nextSlot] = playerName.trim() || nextSlot;
    this.readyState[nextSlot] = nextSlot === 'playerA1';
    this.sceneReadySlots[nextSlot] = false;

    if (this.isFull() && this.phase === 'WAITING_FOR_OPPONENT') {
      this.sceneReadyWaitRemaining = SCENE_READY_FAILSAFE_SEC;
      this.sceneReadyComplete = this.checkAllHumansSceneReady();
      this.prepareNextPoint();
    }

    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
    return {
      ok: true,
      slot: slotToTeam(nextSlot),
      slotId: nextSlot,
      token: this.tokens[nextSlot],
      reconnected: false,
    };
  }

  private checkAllHumansSceneReady(): boolean {
    let anyHuman = false;
    for (const s of this.activeSlots) {
      if (this.occupied[s] && !this.isBotSlot[s]) {
        anyHuman = true;
        if (!this.sceneReadySlots[s]) {
          return false;
        }
      }
    }
    return anyHuman;
  }

  public handleClientSceneReady(slotOrTeam: CompetitorId | PlayerSlotId): void {
    const slotId = normalizeSlotId(slotOrTeam);
    this.sceneReadySlots[slotId] = true;
    if (this.phase === 'SERVE_READY') {
      const serverSlot = this.ruleMachine.getState().activeServerSlot;
      this.shuttle = this.makeServeReadyShuttle(serverSlot);
      if (this.checkAllHumansSceneReady()) {
        this.sceneReadyComplete = true;
        this.sceneReadyWaitRemaining = 0;
      }
      this.emitSnapshot();
    }
  }

  public updatePlayerPing(slotOrTeam: CompetitorId | PlayerSlotId, pingMs: number): void {
    const slotId = normalizeSlotId(slotOrTeam);
    if (!this.occupied[slotId]) return;
    const rounded = Math.max(0, Math.min(9999, Math.round(pingMs)));
    if (Math.abs(this.playerPings[slotId] - rounded) >= 2) {
      this.playerPings[slotId] = rounded;
      this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
    }
  }

  public updateRoomOptions(
    requester: CompetitorId | PlayerSlotId,
    partial: Partial<RoomRuleOptions>,
  ): boolean {
    const slotId = normalizeSlotId(requester);
    if (slotId !== 'playerA1' || this.phase !== 'WAITING_FOR_OPPONENT') {
      return false;
    }

    const prevMode = this.matchMode;
    const nextMode = partial.matchMode ?? this.options.matchMode ?? 'singles';
    const nextAiDiff =
      partial.aiDifficulty !== undefined
        ? normalizeAiDifficulty(partial.aiDifficulty)
        : this.options.aiDifficulty ?? 'INTERMEDIATE';
    const nextBlunder =
      partial.egregiousErrorRate !== undefined
        ? clampEgregiousErrorRate(partial.egregiousErrorRate)
        : this.options.egregiousErrorRate;

    this.options = {
      ...this.options,
      ...partial,
      matchMode: nextMode,
      aiDifficulty: nextAiDiff,
      egregiousErrorRate: nextBlunder,
      windEnabled: partial.windEnabled ?? this.options.windEnabled ?? true,
      hawkEyeEnabled: partial.hawkEyeEnabled ?? this.options.hawkEyeEnabled ?? true,
      assistPolicy: partial.assistPolicy ?? this.options.assistPolicy ?? 'open',
      emptySlotPolicy: partial.emptySlotPolicy ?? this.options.emptySlotPolicy ?? 'wait_human',
    };
    this.matchMode = nextMode;
    this.activeSlots = nextMode === 'doubles' ? ALL_SLOTS : SINGLES_SLOTS;

    if (prevMode !== nextMode && nextMode === 'singles') {
      // Clear doubles-only slots if shrinking back to singles
      this.occupied.playerA2 = false;
      this.connected.playerA2 = false;
      this.isBotSlot.playerA2 = false;
      this.occupied.playerB2 = false;
      this.connected.playerB2 = false;
      this.isBotSlot.playerB2 = false;
    }

    for (const s of ALL_SLOTS) {
      if (this.botControllers[s]) {
        this.botControllers[s] = new SparringAI(nextAiDiff);
      }
    }

    this.ruleMachine.reset(this.buildRuleConfigFromOptions(this.options));
    this.callbacks.broadcast({
      type: 'ROOM_OPTIONS_UPDATED',
      options: { ...this.options },
      players: this.getPlayersMeta(),
    });
    this.emitSnapshot();
    return true;
  }

  public swapSeat(
    requester: CompetitorId | PlayerSlotId,
    explicitTarget?: PlayerSlotId,
  ): { ok: true; oldSlotId: PlayerSlotId; newSlotId: PlayerSlotId } | { ok: false; reason: string } {
    const oldSlotId = normalizeSlotId(requester);
    if (this.phase !== 'WAITING_FOR_OPPONENT') {
      return { ok: false, reason: '僅限開賽前大廳可更換隊伍／站位' };
    }
    const oppositeTeam: CompetitorId = slotToTeam(oldSlotId) === 'playerA' ? 'playerB' : 'playerA';
    const candidateSlots = explicitTarget
      ? [explicitTarget]
      : this.activeSlots.filter((s) => slotToTeam(s) === oppositeTeam);
    const target = candidateSlots.find((s) => this.activeSlots.includes(s) && !this.occupied[s]);
    if (!target) {
      return { ok: false, reason: '目標隊伍已無空位可換邊' };
    }

    // Move player data to target slot cleanly
    this.occupied[target] = true;
    this.connected[target] = this.connected[oldSlotId];
    this.isBotSlot[target] = false;
    this.playerNames[target] = this.playerNames[oldSlotId];
    this.readyState[target] = this.readyState[oldSlotId];
    this.playerPings[target] = this.playerPings[oldSlotId];
    this.sceneReadySlots[target] = this.sceneReadySlots[oldSlotId];
    const token = this.tokens[oldSlotId];
    this.tokens[oldSlotId] = `${this.roomCode}-${oldSlotId}-${Math.random().toString(36).slice(2, 10)}`;
    this.tokens[target] = token;

    this.occupied[oldSlotId] = false;
    this.connected[oldSlotId] = false;
    this.isBotSlot[oldSlotId] = false;
    this.readyState[oldSlotId] = false;
    this.playerPings[oldSlotId] = 0;
    this.sceneReadySlots[oldSlotId] = false;

    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
    this.emitSnapshot();
    return { ok: true, oldSlotId, newSlotId: target };
  }

  public toggleReady(requester: CompetitorId | PlayerSlotId, explicit?: boolean): void {
    const slotId = normalizeSlotId(requester);
    if (!this.occupied[slotId] || this.isBotSlot[slotId]) return;
    this.readyState[slotId] = explicit ?? !this.readyState[slotId];
    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
  }

  public kickPlayer(
    requester: CompetitorId | PlayerSlotId,
    targetSlotId: PlayerSlotId,
  ): { ok: true; kickedSlot: PlayerSlotId } | { ok: false; reason: string } {
    const req = normalizeSlotId(requester);
    if (req !== 'playerA1') {
      return { ok: false, reason: '僅房主可移除座位成員' };
    }
    if (targetSlotId === 'playerA1' || !this.occupied[targetSlotId]) {
      return { ok: false, reason: '無法移除自己或空位' };
    }

    this.occupied[targetSlotId] = false;
    this.connected[targetSlotId] = false;
    this.isBotSlot[targetSlotId] = false;
    this.readyState[targetSlotId] = false;
    this.playerPings[targetSlotId] = 0;
    this.disconnectGraceRemaining[targetSlotId] = 0;
    delete this.botControllers[targetSlotId];
    this.tokens[targetSlotId] = `${this.roomCode}-${targetSlotId}-${Math.random().toString(36).slice(2, 10)}`;

    if (this.phase !== 'WAITING_FOR_OPPONENT') {
      this.phase = 'WAITING_FOR_OPPONENT';
      this.pointBanner = '成員已離開，等待空位加入…';
    }
    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
    this.emitSnapshot();
    return { ok: true, kickedSlot: targetSlotId };
  }

  public handleResync(requester: CompetitorId | PlayerSlotId): void {
    const slotId = normalizeSlotId(requester);
    if (this.phase === 'SERVE_READY') {
      const serverSlot = this.ruleMachine.getState().activeServerSlot;
      this.shuttle = this.makeServeReadyShuttle(serverSlot);
    }
    this.callbacks.sendToSlot(slotId, {
      type: 'STATE_SNAPSHOT',
      snapshot: this.buildSnapshot(),
    });
  }

  public proposeRematch(requester: CompetitorId | PlayerSlotId): void {
    const slotId = normalizeSlotId(requester);
    const otherHumans = this.activeSlots.filter(
      (s) => s !== slotId && this.occupied[s] && !this.isBotSlot[s] && this.connected[s],
    );
    if (otherHumans.length === 0) {
      this.forceResetMatch();
      return;
    }
    this.rematchProposerSlot = slotId;
    for (const target of otherHumans) {
      this.callbacks.sendToSlot(target, {
        type: 'REMATCH_PROPOSED',
        fromSlotId: slotId,
        fromName: this.playerNames[slotId],
      });
    }
  }

  public respondRematch(requester: CompetitorId | PlayerSlotId, accept: boolean): void {
    const slotId = normalizeSlotId(requester);
    if (accept) {
      this.rematchProposerSlot = null;
      this.forceResetMatch();
    } else {
      const proposer = this.rematchProposerSlot;
      this.rematchProposerSlot = null;
      if (proposer) {
        this.callbacks.sendToSlot(proposer, {
          type: 'REMATCH_DECLINED',
          byName: this.playerNames[slotId],
        });
      }
    }
  }

  private forceResetMatch(): void {
    this.ruleMachine.reset(this.buildRuleConfigFromOptions(this.options));
    this.intervalBanner = null;
    this.lineJudgeAnnouncement = null;
    this.lastHitFeedback = null;
    this.rematchProposerSlot = null;
    this.prepareNextPoint();
    this.emitSnapshot();
  }

  public leavePlayer(requester: CompetitorId | PlayerSlotId): void {
    const slotId = normalizeSlotId(requester);
    if (!this.occupied[slotId]) return;
    const leavingName = this.playerNames[slotId];
    const leavingTeam = slotToTeam(slotId);

    this.occupied[slotId] = false;
    this.connected[slotId] = false;
    this.isBotSlot[slotId] = false;
    this.readyState[slotId] = false;
    this.playerPings[slotId] = 0;
    this.disconnectGraceRemaining[slotId] = 0;
    this.sceneReadySlots[slotId] = false;
    this.tokens[slotId] = `${this.roomCode}-${slotId}-${Math.random().toString(36).slice(2, 10)}`;

    const remainingHuman = this.activeSlots.some(
      (s) => this.occupied[s] && !this.isBotSlot[s] && this.connected[s],
    );
    if (remainingHuman) {
      this.phase = 'WAITING_FOR_OPPONENT';
      this.shuttle = this.makeServeReadyShuttle('playerA1');
      this.pointBanner = '對手已離開房間';
      this.callbacks.broadcast({
        type: 'PLAYER_LEFT',
        slot: leavingTeam,
        slotId,
        playerName: leavingName,
        message: '對手已離開房間',
      });
      this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
      this.emitSnapshot();
    }
  }

  /**
   * Host-triggered helper: fills remaining empty slots in 2v2/1v1 rooms with server AI bots
   * so 1-3 humans can immediately start a complete 4-player doubles match.
   */
  public fillBotsAndStart(requester: CompetitorId | PlayerSlotId): boolean {
    const slotId = normalizeSlotId(requester);
    if (slotId !== 'playerA1' || this.phase !== 'WAITING_FOR_OPPONENT') {
      return false;
    }

    for (const s of this.activeSlots) {
      if (!this.occupied[s]) {
        this.occupied[s] = true;
        this.connected[s] = true;
        this.isBotSlot[s] = true;
        this.playerNames[s] = `AI ${s.replace('player', '')}`;
        this.botControllers[s] = new SparringAI(this.options.aiDifficulty ?? 'INTERMEDIATE');
      }
    }

    this.prepareNextPoint();
    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
    this.emitSnapshot();
    return true;
  }

  public disconnectPlayer(slotOrTeam: CompetitorId | PlayerSlotId): void {
    const slotId = normalizeSlotId(slotOrTeam);
    if (!this.occupied[slotId] || this.isBotSlot[slotId]) {
      return;
    }
    this.connected[slotId] = false;
    this.disconnectGraceRemaining[slotId] = RECONNECT_GRACE_SEC;
    this.callbacks.broadcast({
      type: 'PLAYER_DISCONNECTED',
      slot: slotToTeam(slotId),
      slotId,
      graceSeconds: RECONNECT_GRACE_SEC,
    });
    this.callbacks.broadcast({ type: 'ROOM_PLAYERS_UPDATED', players: this.getPlayersMeta() });
  }

  private getEffectiveSimOptions(): ShuttleSimOptions {
    const mult = this.options.windEnabled === false ? 0 : this.ruleMachine.getState().windMultiplier;
    return {
      wind: {
        x: this.baseWind.x * mult,
        y: 0,
        z: this.baseWind.z * mult,
      },
      stopOnGround: true,
    };
  }

  private makeServeReadyShuttle(serverSlot: PlayerSlotId): ShuttleState {
    const p = this.players[serverSlot];
    const forwardZ = -p.side;
    const shuttle = createShuttleState({
      position: {
        x: p.position.x + 0.15 * p.side,
        y: 1.02,
        z: p.position.z + 0.34 * forwardZ,
      },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.15, z: forwardZ },
      time: this.simTime,
    });
    shuttle.isGrounded = false;
    return shuttle;
  }

  private prepareNextPoint(): void {
    this.lastSlotSwingTime.playerA1 = -999;
    this.lastSlotSwingTime.playerA2 = -999;
    this.lastSlotSwingTime.playerB1 = -999;
    this.lastSlotSwingTime.playerB2 = -999;
    const rs = this.ruleMachine.getState();
    if (rs.matchWinner) {
      this.phase = 'MATCH_OVER';
      this.pointBanner = rs.matchWinner === 'playerA' ? 'Team A 贏得比賽！' : 'Team B 贏得比賽！';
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
        burstStamina: Math.max(82, this.players.playerB1.burstStamina),
        fatigue: this.players.playerB1.fatigue,
      };
    } else {
      // Position all 4 players in their exact doublesCourtSide boxes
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
        this.botControllers[s]?.reset();
      }
    }

    this.recorder.clear();
    this.history.clear();
    this.phase = 'SERVE_READY';
    this.rallyCount = 0;
    this.isServeFlight = false;
    this.challengeWindowRemaining = 0;
    this.nonChallengePauseTimer = 0;
    this.botServeWaitTimer = 0.85;
    this.lineJudgeAnnouncement = null;
    this.shuttle = this.makeServeReadyShuttle(serverSlot);
    const boxLabel = serviceCourt === 'right' ? '右發球區' : '左發球區';
    this.pointBanner = `輪到 ${this.playerNames[serverSlot]} 發球（${boxLabel}：左鍵偷發／中鍵高遠／右鍵短發）`;
  }

  public handleInput(slotOrTeam: CompetitorId | PlayerSlotId, packet: OnlineInputPacket): void {
    const slotId = normalizeSlotId(slotOrTeam);
    const nowMs = Date.now();
    const prevMs = this.lastInputTimeMs[slotId];
    const dtSince = prevMs > 0 ? Math.max(0.004, (nowMs - prevMs) / 1000) : 0.05;
    const moveCheck = validateMovementInput(packet, this.players[slotId].position, dtSince);
    if (!moveCheck.ok) {
      this.recordViolation(slotId, moveCheck.code, moveCheck.reason);
      this.callbacks.sendToSlot(slotId, {
        type: 'ROOM_ERROR',
        code: moveCheck.code,
        message: moveCheck.reason,
      });
      this.emitSnapshot();
      return;
    }
    this.lastInputTimeMs[slotId] = nowMs;

    const clampedX = Math.max(-1, Math.min(1, packet.moveX));
    const clampedZ = Math.max(-1, Math.min(1, packet.moveZ));
    const mag = Math.hypot(clampedX, clampedZ);
    const normX = mag > 1 ? clampedX / mag : clampedX;
    const normZ = mag > 1 ? clampedZ / mag : clampedZ;
    this.latestInput[slotId] = {
      ...packet,
      moveX: normX,
      moveZ: normZ,
    };
    if (packet.sequence > this.lastAckSeq[slotId]) {
      this.lastAckSeq[slotId] = packet.sequence;
    }
    if (packet.splitStepPressed) {
      const requestedPower =
        this.options.assistPolicy === 'manual_only'
          ? 1.0
          : Math.max(0.25, Math.min(1.0, packet.splitStepPower ?? 1.0));
      this.pendingEdges[slotId].splitPower = this.pendingEdges[slotId].split
        ? Math.max(this.pendingEdges[slotId].splitPower, requestedPower)
        : requestedPower;
      this.pendingEdges[slotId].split = true;
    }
    if (packet.lungePressed) this.pendingEdges[slotId].lunge = true;
    if (packet.divePressed) this.pendingEdges[slotId].dive = true;
    if (packet.jumpPressed) this.pendingEdges[slotId].jump = true;
  }

  public handleHitClaim(slotOrTeam: CompetitorId | PlayerSlotId, claim: OnlineHitClaimPacket): void {
    const slotId = normalizeSlotId(slotOrTeam);
    const team = slotToTeam(slotId);

    if (!validateHitClaimShape(claim)) {
      const seq =
        claim && typeof (claim as { sequence?: unknown }).sequence === 'number'
          ? (claim as { sequence: number }).sequence
          : 0;
      this.recordViolation(slotId, 'INVALID_PAYLOAD', '擊球封包包含 NaN / Infinity 或非法座標');
      this.sendRejectHit(slotId, seq, '擊球封包包含非法數值', 'INVALID_PAYLOAD');
      return;
    }

    if (
      (claim.chargeLevel !== undefined && (claim.chargeLevel < 0 || claim.chargeLevel > 1)) ||
      claim.holdDurationSec < 0 ||
      claim.holdDurationSec > 15
    ) {
      this.recordViolation(
        slotId,
        'INVALID_CHARGE',
        `非法蓄力數值 chargeLevel=${String(claim.chargeLevel)} hold=${claim.holdDurationSec}`,
      );
      this.sendRejectHit(slotId, claim.sequence, '蓄力參數超出合法範圍 [0, 1]', 'INVALID_CHARGE');
      return;
    }

    // Serve validation (bypasses OUT_OF_REACH_HIT distance check; deduplicates by serveSeq)
    if (this.phase === 'SERVE_READY') {
      this.executeAuthoritativeServe(slotId, {
        serveSeq: claim.serveSeq ?? claim.sequence,
        claimSequence: claim.sequence,
        intent: claim.intent,
        shotCategory: claim.shotCategory,
        aimTarget: claim.aimTarget,
        holdDurationSec: claim.holdDurationSec,
        chargeLevel: claim.chargeLevel,
        isHoldRelease: claim.isHoldRelease,
      });
      return;
    }

    if (claim.serveSeq !== undefined && claim.serveSeq === this.lastConsumedServeSeq[slotId]) {
      // Idempotent ignore of delayed duplicate serve retry after rally already started
      this.callbacks.sendToSlot(slotId, {
        type: 'SERVE_ACK',
        serveSeq: claim.serveSeq,
        accepted: true,
        snapshot: this.buildSnapshot(),
      });
      return;
    }

    if (this.phase !== 'IN_RALLY') {
      this.recordViolation(slotId, 'UNAUTHORIZED_ACTION', '非對打回合禁止擊球');
      this.sendRejectHit(slotId, claim.sequence, '非對打回合', 'UNAUTHORIZED_ACTION');
      return;
    }

    // Check server-side 350 ms swing interval against lastSlotHitTime / lastSlotSwingTime
    if (
      this.lastHitter === team ||
      (this.lastSlotHitTime[slotId] > -100 && this.simTime - this.lastSlotHitTime[slotId] < SERVER_MIN_SWING_INTERVAL_SEC) ||
      (this.lastSlotSwingTime[slotId] > -100 && this.simTime - this.lastSlotSwingTime[slotId] < SERVER_MIN_SWING_INTERVAL_SEC)
    ) {
      this.recordViolation(slotId, 'DOUBLE_HIT_REJECTED', '350 ms 內同隊／同球員連擊違例');
      this.sendRejectHit(slotId, claim.sequence, '不可連擊', 'DOUBLE_HIT_REJECTED');
      return;
    }

    const recvCheck = this.ruleMachine.validateServeReturnReceiver(slotId, this.isServeFlight);
    if (!recvCheck.legal) {
      const msg = recvCheck.faultReason ?? '雙打發球違例：非指定接發球員！';
      this.recordViolation(slotId, 'UNAUTHORIZED_ACTION', msg);
      this.handleNonChallengeableFault(team, msg, 'SERVICE_FAULT');
      this.sendRejectHit(slotId, claim.sequence, msg, 'UNAUTHORIZED_ACTION');
      this.emitSnapshot();
      return;
    }

    // Hit-Window Lag Compensation: rewind up to MAX_LAG_COMP_TICKS (120 ms), with expanded reach tolerance
    const minValidTick = Math.max(0, this.tick - MAX_LAG_COMP_TICKS);
    const targetTick = Math.max(minValidTick, Math.min(this.tick, claim.tick));
    let hist = this.history.findAtTick(targetTick);

    let shuttleAtHit = hist ? hist.shuttle : this.shuttle;
    let playerAtHit = hist ? hist.roster[slotId] : this.players[slotId];
    let hitTime = hist ? hist.simTime : this.simTime;

    const reachScale = this.balanceConfig.shotBalance.hitReachHorizontalScale;
    const expandedNormal = NORMAL_REACH * reachScale;
    const expandedLunge = LUNGE_REACH * reachScale;
    const maxAllowedReach = DIVE_REACH * reachScale + 0.65;

    let horizDist = Math.hypot(
      shuttleAtHit.position.x - playerAtHit.position.x,
      shuttleAtHit.position.z - playerAtHit.position.z,
    );
    if (horizDist > maxAllowedReach) {
      const nearby = this.history.findClosestNearTick(targetTick, 24, slotId);
      if (nearby) {
        hist = nearby;
        shuttleAtHit = nearby.shuttle;
        playerAtHit = nearby.roster[slotId];
        hitTime = nearby.simTime;
        horizDist = Math.hypot(
          shuttleAtHit.position.x - playerAtHit.position.x,
          shuttleAtHit.position.z - playerAtHit.position.z,
        );
      }
    }

    if (shuttleAtHit.isGrounded) {
      this.sendRejectHit(slotId, claim.sequence, '球已落地', 'UNAUTHORIZED_ACTION');
      return;
    }

    const onHitterHalf = shuttleAtHit.position.z * playerAtHit.side > -0.6;
    const playerDrift = Math.hypot(
      claim.clientPlayerPos.x - playerAtHit.position.x,
      claim.clientPlayerPos.z - playerAtHit.position.z,
    );

    if (playerDrift > 1.95) {
      this.recordViolation(slotId, 'TELEPORT_REJECTED', `擊球座標瞬移偏差 ${playerDrift.toFixed(2)} m`);
      this.sendRejectHit(slotId, claim.sequence, '擊球瞬間座標偏移過大（已強制校正）', 'TELEPORT_REJECTED');
      this.emitSnapshot();
      return;
    }

    if (!onHitterHalf || horizDist > maxAllowedReach) {
      this.recordViolation(slotId, 'OUT_OF_REACH_HIT', `超距遠程擊球請求 (${horizDist.toFixed(2)} m)`);
      this.sendRejectHit(slotId, claim.sequence, '擊球距離超出合法揮拍半徑', 'OUT_OF_REACH_HIT');
      return;
    }

    const contact = computeContactSweetSpotOffset(playerAtHit, shuttleAtHit.position, 0);
    if (!contact.reachable) {
      this.recordViolation(slotId, 'OUT_OF_REACH_HIT', `球體高度超出可擊範圍 y=${shuttleAtHit.position.y.toFixed(2)}`);
      this.sendRejectHit(slotId, claim.sequence, '球體高度超出可擊範圍', 'OUT_OF_REACH_HIT');
      return;
    }
    // Record swing timestamp after spoof/reach checks so invalid spoof claims cannot poison slot cooldown
    this.lastSlotSwingTime[slotId] = this.simTime;

    const boundedOffset = Math.max(
      0.05,
      Math.min(1.14, Math.max(contact.offset - 0.22, Math.min(contact.offset + 0.22, claim.clientSweetSpotOffset))),
    );

    if (horizDist > expandedNormal && horizDist <= expandedLunge && this.players[slotId].action === 'normal') {
      this.players[slotId].action = 'lunge';
      this.players[slotId].recoveryRemaining = 0.18;
      this.players[slotId].recoveryDuration = 0.18;
      this.players[slotId].burstStamina = Math.max(0, this.players[slotId].burstStamina - 10);
    } else if (horizDist > expandedLunge && this.players[slotId].action === 'normal') {
      this.players[slotId].action = 'dive';
      this.players[slotId].recoveryRemaining = 0.36;
      this.players[slotId].recoveryDuration = 0.36;
      this.players[slotId].burstStamina = Math.max(0, this.players[slotId].burstStamina - 18);
    }

    const rallyCharge = normalizeChargeFromHold(claim.holdDurationSec, claim.chargeLevel);
    const useRandomTouchSmash = Boolean(claim.autoRandomSmashTarget);
    const validatedAimTarget = useRandomTouchSmash
      ? clampTouchRandomSmashTarget(claim.aimTarget, (-playerAtHit.side) as 1 | -1, this.matchMode)
      : claim.aimTarget;
    const res = resolveRacketHit({
      player: playerAtHit,
      shuttle: shuttleAtHit,
      intent: claim.intent,
      shotCategory: claim.shotCategory,
      isHoldRelease: claim.isHoldRelease,
      aimTarget: validatedAimTarget,
      sliceVelocity: claim.sliceVelocity,
      holdDurationSec: claim.holdDurationSec,
      charge: rallyCharge,
      sweetSpotOffset: boundedOffset,
      localOffsetX: contact.localX,
      localOffsetY: contact.localY,
      reachUsed: contact.reachUsed,
      matchMode: this.matchMode,
      wind: resolveWind(this.getEffectiveSimOptions().wind, shuttleAtHit.position, hitTime),
      autoRandomSmashTarget: useRandomTouchSmash,
      preSampledRandomTarget: useRandomTouchSmash,
    });

    this.isServeFlight = false;
    this.applyHitResult(res, slotId, hitTime);

    const rewindTicks = Math.max(0, this.tick - (hist ? hist.tick : this.tick));
    const simOpts = this.getEffectiveSimOptions();
    for (let i = 0; i < rewindTicks; i++) {
      const stepRes = stepShuttle(this.shuttle, simOpts, FIXED_DT);
      this.shuttle = stepRes.state;
      const axialRate = Vec3Math.dot(this.shuttle.angularVelocity, this.shuttle.noseAxis);
      this.axialSpinAngle += axialRate * FIXED_DT;
      this.recorder.record(
        hitTime + (i + 1) * FIXED_DT,
        this.shuttle.position,
        this.shuttle.velocity,
        this.shuttle.noseAxis,
        this.axialSpinAngle,
      );
      if (this.shuttle.isGrounded) {
        break;
      }
    }

    const clientMismatch = Vec3Math.length(Vec3Math.sub(claim.clientShuttlePos, shuttleAtHit.position));
    const corrected = clientMismatch > 0.28;

    this.callbacks.broadcast({
      type: 'HIT_CONFIRMED',
      claimSequence: claim.sequence,
      hitter: team,
      hitterSlotId: slotId,
      accepted: true,
      corrected,
      feedback: this.lastHitFeedback ?? undefined,
      shuttle: this.toShuttleSnapshot(),
      tick: this.tick,
    });
    this.emitSnapshot();
  }

  public handleServe(
    slotOrTeam: CompetitorId | PlayerSlotId,
    payload: {
      serveSeq: number;
      intent?: OnlineHitClaimPacket['intent'];
      shotCategory?: OnlineHitClaimPacket['shotCategory'];
      aimTarget?: Vec3;
      holdDurationSec?: number;
      chargeLevel?: number;
      isHoldRelease?: boolean;
    },
  ): void {
    const slotId = normalizeSlotId(slotOrTeam);
    this.executeAuthoritativeServe(slotId, {
      serveSeq: payload.serveSeq,
      claimSequence: payload.serveSeq,
      intent: payload.intent ?? 'serve',
      shotCategory: payload.shotCategory,
      aimTarget: payload.aimTarget ?? { x: 0, y: 0, z: -this.players[slotId].side * 4.5 },
      holdDurationSec: payload.holdDurationSec ?? 0,
      chargeLevel: payload.chargeLevel,
      isHoldRelease: payload.isHoldRelease ?? false,
    });
  }

  private executeAuthoritativeServe(
    slotId: PlayerSlotId,
    params: {
      serveSeq: number;
      claimSequence: number;
      intent: OnlineHitClaimPacket['intent'];
      shotCategory?: OnlineHitClaimPacket['shotCategory'];
      aimTarget: Vec3;
      holdDurationSec: number;
      chargeLevel?: number;
      isHoldRelease?: boolean;
    },
  ): void {
    const team = slotToTeam(slotId);
    if (params.serveSeq === this.lastConsumedServeSeq[slotId] || this.phase !== 'SERVE_READY') {
      // Deduplicate repeated serveSeq or late serve retries once already in rally
      this.callbacks.sendToSlot(slotId, {
        type: 'SERVE_ACK',
        serveSeq: params.serveSeq,
        accepted: params.serveSeq === this.lastConsumedServeSeq[slotId],
        reason: this.phase !== 'SERVE_READY' ? '回合已開始' : undefined,
        snapshot: this.buildSnapshot(),
      });
      return;
    }

    const rs = this.ruleMachine.getState();
    if (rs.activeServerSlot !== slotId) {
      const msg = `應由 ${this.playerNames[rs.activeServerSlot]} 發球`;
      this.recordViolation(slotId, 'UNAUTHORIZED_ACTION', msg);
      this.sendRejectHit(slotId, params.claimSequence, msg, 'UNAUTHORIZED_ACTION');
      this.callbacks.sendToSlot(slotId, {
        type: 'SERVE_ACK',
        serveSeq: params.serveSeq,
        accepted: false,
        reason: msg,
        snapshot: this.buildSnapshot(),
      });
      return;
    }

    this.lastConsumedServeSeq[slotId] = params.serveSeq;
    const p = this.players[slotId];
    const oppSide = (-p.side) as 1 | -1;
    const serviceCourt = this.ruleMachine.getServerServiceCourt();
    const serveCategory =
      params.shotCategory ??
      (params.intent === 'serve'
        ? Math.abs(params.aimTarget.z) < 3.6
          ? 'TRANSITION_NET'
          : 'CLEAR_LIFT'
        : intentToTacticalCategory(params.intent));
    const chargeLevel = normalizeChargeFromHold(params.holdDurationSec, params.chargeLevel);
    const { targetX, targetZ, serveStyle } = resolveServeTarget({
      category: serveCategory,
      rawAim: params.aimTarget,
      charge: chargeLevel,
      serviceCourt,
      oppSide,
      matchMode: this.matchMode,
    });

    // Lock legal authoritative shuttle origin directly to active server's hand (bypasses OUT_OF_REACH_HIT)
    const serveShuttle = createShuttleState({
      position: {
        x: p.position.x + 0.15 * p.side,
        y: 1.04,
        z: p.position.z + 0.34 * oppSide,
      },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.1, z: oppSide },
      time: this.simTime,
    });

    const windMult = this.options.windEnabled === false ? 0 : rs.windMultiplier;
    const res = resolveRacketHit({
      player: p,
      shuttle: serveShuttle,
      intent: 'serve',
      shotCategory: serveCategory,
      serveStyle,
      isHoldRelease: params.isHoldRelease,
      aimTarget: { x: targetX, y: 0, z: targetZ },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: params.holdDurationSec,
      charge: chargeLevel,
      sweetSpotOffset: 0.16,
      reachUsed: 'normal',
      matchMode: this.matchMode,
      wind: {
        x: this.baseWind.x * windMult,
        y: 0,
        z: this.baseWind.z * windMult,
      },
    });

    this.recorder.clear();
    this.isServeFlight = true;
    this.phase = 'IN_RALLY';
    this.pointBanner = null;
    this.applyHitResult(res, slotId, this.simTime);

    const snapshot = this.buildSnapshot();
    this.callbacks.sendToSlot(slotId, {
      type: 'SERVE_ACK',
      serveSeq: params.serveSeq,
      accepted: true,
      snapshot,
    });
    this.callbacks.broadcast({
      type: 'HIT_CONFIRMED',
      claimSequence: params.claimSequence,
      hitter: team,
      hitterSlotId: slotId,
      accepted: true,
      corrected: false,
      feedback: this.lastHitFeedback ?? undefined,
      shuttle: this.toShuttleSnapshot(),
      tick: this.tick,
    });
    this.callbacks.broadcast({ type: 'STATE_SNAPSHOT', snapshot });
  }

  private sendRejectHit(
    slotId: PlayerSlotId,
    claimSequence: number,
    reason: string,
    code: AntiCheatViolationCode = 'UNAUTHORIZED_ACTION',
  ): void {
    this.callbacks.sendToSlot(slotId, {
      type: 'HIT_CONFIRMED',
      claimSequence,
      hitter: slotToTeam(slotId),
      hitterSlotId: slotId,
      accepted: false,
      corrected: true,
      reason,
      code,
      shuttle: this.toShuttleSnapshot(),
      tick: this.tick,
    });
  }

  private applyHitResult(res: HitResolutionResult, hitterSlot: PlayerSlotId, hitTime: number): void {
    const team = slotToTeam(hitterSlot);
    this.shuttle = res.shuttle;
    this.lastHitter = team;
    this.rallyCount += 1;
    this.lastHitTime[team] = hitTime;
    this.lastSlotHitTime[hitterSlot] = hitTime;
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

    this.lastHitFeedback = {
      quality: res.quality,
      shotCategory: res.shotCategory,
      launchSpeedMs: res.launchSpeedMs,
      launchSpeedKmh: res.launchSpeedKmh,
      spinRadPerSec: res.spinRadPerSec,
      sweetSpotOffset: res.sweetSpotOffset,
      hitter: team,
      hitterSlotId: hitterSlot,
    };

    const oppTeam: CompetitorId = team === 'playerA' ? 'playerB' : 'playerA';
    for (const s of getTeamSlots(oppTeam, this.matchMode)) {
      this.botControllers[s]?.onOpponentHit(hitTime, res.deceptionFactor);
    }
  }

  public handleChallengeRequest(slotOrTeam: CompetitorId | PlayerSlotId): boolean {
    const slotId = normalizeSlotId(slotOrTeam);
    if (
      this.phase !== 'CHALLENGE_WINDOW' ||
      this.nonChallengePauseTimer > 0 ||
      this.challengeWindowRemaining <= 0
    ) {
      this.recordViolation(slotId, 'INVALID_CHALLENGE', '非可挑戰時間窗或非界內外判決');
      this.callbacks.sendToSlot(slotId, {
        type: 'ROOM_ERROR',
        code: 'INVALID_CHALLENGE',
        message: '目前無法提出鷹眼挑戰（超過視窗或不可挑戰之違例）',
      });
      return false;
    }
    const team = slotToTeam(slotId);

    const frames = this.recorder.getFinalFlightFrames(0.4);
    const res = this.ruleMachine.requestChallenge(team, frames, this.lastHitter, this.isServeFlight);
    if (!res.accepted || !res.outcome) {
      this.recordViolation(slotId, 'INVALID_CHALLENGE', '鷹眼挑戰次數已歸零或目前判決不可挑戰');
      this.callbacks.sendToSlot(slotId, {
        type: 'ROOM_ERROR',
        code: 'INVALID_CHALLENGE',
        message: '鷹眼挑戰無效：剩餘次數不足或超過時限',
      });
      return false;
    }

    this.phase = 'HAWKEYE_REPLAY';
    this.hawkEyeElapsed = 0;
    this.challengeWindowRemaining = 0;
    this.pointBanner = `${this.playerNames[slotId]} 提出鷹眼挑戰！`;

    this.callbacks.broadcast({
      type: 'HAWKEYE_BROADCAST',
      outcome: res.outcome,
      snapshot: this.buildSnapshot(),
    });
    return true;
  }

  public handleSkipWait(): void {
    if (this.phase === 'CHALLENGE_WINDOW' || this.phase === 'POINT_SCORED') {
      this.finishChallengeWindow();
      this.emitSnapshot();
    } else if (this.phase === 'INTERVAL') {
      this.ruleMachine.acknowledgeBreak();
      this.intervalBanner = null;
      this.prepareNextPoint();
      this.emitSnapshot();
    }
  }

  public handleRematch(): void {
    if (this.phase !== 'MATCH_OVER') {
      return;
    }
    this.ruleMachine.reset();
    this.intervalBanner = null;
    this.lineJudgeAnnouncement = null;
    this.prepareNextPoint();
    this.emitSnapshot();
  }

  public handleDebugEdgeShot(slotOrTeam: CompetitorId | PlayerSlotId): boolean {
    const slotId = normalizeSlotId(slotOrTeam);
    if (!this.options.debugEdgeEnabled || slotId !== 'playerA1') {
      this.recordViolation(slotId, 'UNAUTHORIZED_DEBUG', '非房主或未授權之除錯邊緣球請求');
      this.callbacks.sendToSlot(slotId, {
        type: 'ROOM_ERROR',
        code: 'UNAUTHORIZED_DEBUG',
        message: '正式房間未開啟房主邊緣球除錯模式',
      });
      return false;
    }
    if (this.phase === 'HAWKEYE_REPLAY' || this.phase === 'MATCH_OVER' || this.phase === 'WAITING_FOR_OPPONENT') {
      return false;
    }
    if (this.phase === 'INTERVAL') {
      this.ruleMachine.acknowledgeBreak();
      this.intervalBanner = null;
    }

    this.debugEdgeCount += 1;
    const cycle = this.debugEdgeCount % 3; // 1: 1.8mm IN error, 2: 2.4mm OUT accurate, 0: 78mm IN blunder
    this.debugForceError = cycle === 1;
    this.debugForceBlunder = cycle === 0;

    const sideA = this.ruleMachine.getCompetitorSide('playerA');
    const oppSide = -sideA;
    const edgeLine =
      this.matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
    const desiredX =
      cycle === 1
        ? edgeLine + BWF_SHUTTLE.CORK_RADIUS - 0.0018
        : cycle === 2
          ? edgeLine + BWF_SHUTTLE.CORK_RADIUS + 0.0024
          : edgeLine + BWF_SHUTTLE.CORK_RADIUS - 0.078;

    const vy = 1.2;
    const vz = oppSide * 14.0;
    const speedMs = Math.hypot(vy, vz);
    const launchShuttle = createShuttleState({
      position: { x: desiredX, y: 2.05, z: sideA * 1.4 },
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

    this.recorder.clear();
    this.isServeFlight = false;
    this.applyHitResult(hitRes, 'playerA1', this.simTime);
    this.phase = 'IN_RALLY';
    this.pointBanner =
      cycle === 1
        ? '【房主測試 1/3】壓線 1.8 mm（將模擬司線誤判 OUT，可按 V 挑戰）'
        : cycle === 2
          ? '【房主測試 2/3】界外 2.4 mm（司線判 OUT，按 V 測試維持原判）'
          : '【房主測試 3/3】距離邊線 78.0 mm IN（觸發離譜反判 OUT！按 V 推翻裁判）';
    this.emitSnapshot();
    return true;
  }

  private handleNonChallengeableFault(
    faultTeam: CompetitorId,
    reason: string,
    reasonCode?: PointReasonCode,
  ): void {
    this.ruleMachine.recordNonChallengeableFault(faultTeam, reason, reasonCode);
    this.pointBanner = reason;
    this.lineJudgeAnnouncement = null;
    this.nonChallengePauseTimer = NON_CHALLENGE_PAUSE_SEC;
    this.phase = 'POINT_SCORED';
    this.challengeWindowRemaining = NON_CHALLENGE_PAUSE_SEC;
  }

  private finishChallengeWindow(): void {
    this.challengeWindowRemaining = 0;
    this.nonChallengePauseTimer = 0;
    this.debugForceError = false;
    this.ruleMachine.commitPendingTransitions();

    const rs = this.ruleMachine.getState();
    if (rs.matchWinner) {
      this.phase = 'MATCH_OVER';
      this.pointBanner = rs.matchWinner === 'playerA' ? 'Team A 贏得比賽！' : 'Team B 贏得比賽！';
      return;
    }

    if (rs.pendingInterval || rs.pendingChangeOfEnds) {
      this.phase = 'INTERVAL';
      const parts: string[] = [];
      if (rs.pendingInterval) {
        parts.push(`第 ${rs.currentGame} 局 ${rs.config.intervalPoints} 分技術暫停`);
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

  public advance(deltaSec: number): number {
    for (const s of this.activeSlots) {
      if (this.occupied[s] && !this.connected[s] && !this.isBotSlot[s] && this.disconnectGraceRemaining[s] > 0) {
        this.disconnectGraceRemaining[s] = Math.max(0, this.disconnectGraceRemaining[s] - deltaSec);
      }
    }

    if (this.phase === 'SERVE_READY' && !this.sceneReadyComplete && this.sceneReadyWaitRemaining > 0) {
      this.sceneReadyWaitRemaining = Math.max(0, this.sceneReadyWaitRemaining - deltaSec);
      if (this.sceneReadyWaitRemaining <= 0) {
        this.sceneReadyComplete = true;
        this.shuttle = this.makeServeReadyShuttle(this.ruleMachine.getState().activeServerSlot);
        this.emitSnapshot();
      }
    }

    if (this.phase === 'WAITING_FOR_OPPONENT' || this.phase === 'INTERVAL' || this.phase === 'MATCH_OVER') {
      return 0;
    }

    if (this.phase === 'HAWKEYE_REPLAY') {
      this.hawkEyeElapsed += deltaSec;
      if (this.hawkEyeElapsed >= HAWKEYE_REPLAY_SEC) {
        this.finishChallengeWindow();
        this.emitSnapshot();
      }
      return 0;
    }

    if (this.phase === 'CHALLENGE_WINDOW' || this.phase === 'POINT_SCORED') {
      this.challengeWindowRemaining = Math.max(0, this.challengeWindowRemaining - deltaSec);
      if (this.challengeWindowRemaining <= 0) {
        this.finishChallengeWindow();
        this.emitSnapshot();
      }
      return 0;
    }

    this.accumulator += Math.max(0, Math.min(deltaSec, 0.1));
    let steps = 0;

    while (this.accumulator + 1e-12 >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      this.stepFixedTick();
      steps += 1;

      if (this.tick % 4 === 0 || (this.phase !== 'IN_RALLY' && this.phase !== 'SERVE_READY')) {
        this.emitSnapshot();
      }
      if (this.phase !== 'IN_RALLY' && this.phase !== 'SERVE_READY') {
        break;
      }
    }

    return steps;
  }

  private buildHumanMoveInput(slotId: PlayerSlotId): PlayerMoveInput {
    const inp = this.latestInput[slotId];
    const edges = this.pendingEdges[slotId];
    const team = slotToTeam(slotId);
    const opp: CompetitorId = team === 'playerA' ? 'playerB' : 'playerA';

    const moveInput: PlayerMoveInput = {
      moveX: inp?.moveX ?? 0,
      moveZ: inp?.moveZ ?? 0,
      splitStepPressed: edges.split,
      splitStepPower: edges.splitPower,
      lungePressed: edges.lunge,
      divePressed: edges.dive,
      jumpPressed: this.phase !== 'SERVE_READY' && edges.jump,
      isDeadBall: this.phase !== 'IN_RALLY',
      opponentLastHitTime: this.lastHitTime[opp] > -100 ? this.lastHitTime[opp] : undefined,
    };

    edges.split = false;
    edges.splitPower = 1;
    edges.lunge = false;
    edges.dive = false;
    edges.jump = false;

    this.players[slotId].isHoldingSwing = inp?.isHoldingSwing ?? false;
    this.players[slotId].holdChargeTime = inp?.holdDurationSec ?? 0;

    return moveInput;
  }

  private stepFixedTick(): void {
    this.tick += 1;
    this.simTime += FIXED_DT;
    const rs = this.ruleMachine.getState();

    if (this.phase === 'SERVE_READY') {
      const serverSlot = rs.activeServerSlot;
      for (const s of this.activeSlots) {
        const rawInput = this.isBotSlot[s]
          ? {
              moveX: 0,
              moveZ: 0,
              splitStepPressed: false,
              lungePressed: false,
              divePressed: false,
              jumpPressed: false,
              isDeadBall: true,
            }
          : this.buildHumanMoveInput(s);
        const move = s === serverSlot ? { ...rawInput, moveX: rawInput.moveX * 0.25, moveZ: 0 } : rawInput;
        this.players[s] = stepPlayerFootwork(this.players[s], move, this.simTime, FIXED_DT);
      }

      if (this.isBotSlot[serverSlot]) {
        this.botServeWaitTimer -= FIXED_DT;
        if (this.botServeWaitTimer <= 0) {
          const bot = this.botControllers[serverSlot]!;
          const serveRight = this.ruleMachine.getServerServiceCourt() === 'right';
          const res = bot.executeServe(
            this.players[serverSlot],
            this.players[rs.activeReceiverSlot],
            serveRight,
            this.matchMode,
            this.getEffectiveSimOptions(),
          );
          this.recorder.clear();
          this.isServeFlight = true;
          this.phase = 'IN_RALLY';
          this.pointBanner = null;
          this.applyHitResult(res, serverSlot, this.simTime);
          this.emitSnapshot();
          return;
        }
      }
      this.shuttle = this.makeServeReadyShuttle(serverSlot);
      return;
    }

    // IN_RALLY: step human slots + optional AI bot slots
    const simOpts = this.getEffectiveSimOptions();
    for (const s of this.activeSlots) {
      if (!this.isBotSlot[s]) {
        const inp = this.buildHumanMoveInput(s);
        this.players[s] = stepPlayerFootwork(this.players[s], inp, this.simTime, FIXED_DT);
      } else {
        const bot = this.botControllers[s]!;
        const myTeam = slotToTeam(s);
        const oppTeam: CompetitorId = myTeam === 'playerA' ? 'playerB' : 'playerA';
        if (this.matchMode === 'doubles') {
          const partnerSlot = getTeamSlots(myTeam, 'doubles').find((p) => p !== s)!;
          const oppSlots = getTeamSlots(oppTeam, 'doubles');
          const lastTeamShotWasHighDefense =
            this.lastHitFeedback?.hitter === myTeam &&
            (this.lastHitFeedback.shotCategory === 'clear' || this.lastHitFeedback.shotCategory === 'lift');
          const out = bot.updateDoubles({
            me: this.players[s],
            partner: this.players[partnerSlot],
            opponents: [this.players[oppSlots[0]], this.players[oppSlots[1]]],
            shuttle: this.shuttle,
            myTeamHitLast: this.lastHitter === myTeam,
            lastTeamShotWasHighDefense,
            isServeFlight: this.isServeFlight,
            activeReceiverSlot: rs.activeReceiverSlot,
            partnerIsHuman: !this.isBotSlot[partnerSlot],
            opponentLastHitTime: this.lastHitTime[oppTeam],
            isDeadBall: false,
            simOptions: simOpts,
            dt: FIXED_DT,
          });
          this.players[s] = stepPlayerFootwork(this.players[s], out.moveInput, this.simTime, FIXED_DT);
          if (out.hitResult) {
            this.isServeFlight = false;
            this.applyHitResult(out.hitResult, s, this.simTime);
          }
        } else {
          const oppSlot: PlayerSlotId = myTeam === 'playerA' ? 'playerB1' : 'playerA1';
          const out = bot.update(
            this.players[s],
            this.players[oppSlot],
            this.shuttle,
            this.lastHitter === myTeam ? 'ai' : 'human',
            this.lastHitTime[oppTeam],
            false,
            simOpts,
            FIXED_DT,
            this.isServeFlight,
          );
          this.players[s] = stepPlayerFootwork(this.players[s], out.moveInput, this.simTime, FIXED_DT);
          if (out.hitResult) {
            this.isServeFlight = false;
            this.applyHitResult(out.hitResult, s, this.simTime);
          }
        }
      }
    }

    const shuttleRes = stepShuttle(this.shuttle, simOpts, FIXED_DT);
    this.shuttle = shuttleRes.state;
    const axialRate = Vec3Math.dot(this.shuttle.angularVelocity, this.shuttle.noseAxis);
    this.axialSpinAngle += axialRate * FIXED_DT;

    this.recorder.record(
      this.simTime,
      this.shuttle.position,
      this.shuttle.velocity,
      this.shuttle.noseAxis,
      this.axialSpinAngle,
    );

    this.history.pushSnapshot(this.tick, this.simTime, this.shuttle, this.players);

    if (shuttleRes.netCollision && !shuttleRes.netCollision.crossedOver) {
      if (shuttleRes.netCollision.kind === 'mesh' || shuttleRes.netCollision.kind === 'post') {
        const teamLabel = this.lastHitter === 'playerA' ? 'Team A' : 'Team B';
        this.handleNonChallengeableFault(this.lastHitter, `${teamLabel} 觸網失誤！`, 'NET_HIT');
        return;
      }
    }

    if (shuttleRes.groundImpact) {
      const resolution = this.ruleMachine.recordGroundLanding({
        impactPos: shuttleRes.groundImpact.position,
        lastHitter: this.lastHitter,
        isServeShot: this.isServeFlight,
        forceLineJudgeError: this.debugForceError,
        forceEgregiousBlunder: this.debugForceBlunder,
      });
      this.debugForceError = false;
      this.debugForceBlunder = false;

      const updatedRs = this.ruleMachine.getState();
      const callText = resolution.lineCall?.calledInBounds ? 'IN（界內）' : 'OUT（出界）';
      const winTeamLabel = resolution.winner === 'playerA' ? 'Team A' : 'Team B';
      const isBlunder = resolution.lineCall?.callType === 'EGREGIOUS_BLUNDER';

      this.lineJudgeAnnouncement = isBlunder
        ? `⚠ 司線作出高度爭議判決：${callText}！（建議立即挑戰）`
        : `司線初判：${callText}`;
      this.pointBanner = `${callText} · ${winTeamLabel} 得分`;

      const canA = canLocalPlayerChallenge(
        {
          phase: 'CHALLENGE_WINDOW',
          lastPoint: updatedRs.lastPoint,
          challengesRemaining: updatedRs.challengesRemaining,
          alreadyChallengedThisPoint: updatedRs.challengeUsedOnCurrentPoint,
        },
        'playerA',
      );
      const canB = canLocalPlayerChallenge(
        {
          phase: 'CHALLENGE_WINDOW',
          lastPoint: updatedRs.lastPoint,
          challengesRemaining: updatedRs.challengesRemaining,
          alreadyChallengedThisPoint: updatedRs.challengeUsedOnCurrentPoint,
        },
        'playerB',
      );
      const teamBAllBots =
        this.matchMode === 'singles'
          ? this.isBotSlot.playerB1
          : this.isBotSlot.playerB1 && this.isBotSlot.playerB2;
      const anyHumanCanChallenge = canA || (canB && !teamBAllBots);

      if (!anyHumanCanChallenge) {
        this.phase = 'POINT_SCORED';
        this.nonChallengePauseTimer = 1.2;
        this.challengeWindowRemaining = 1.2;
      } else {
        this.phase = 'CHALLENGE_WINDOW';
        this.nonChallengePauseTimer = 0;
        this.challengeWindowRemaining = updatedRs.config.challengeWindowSec;
      }
    }
  }

  private toShuttleSnapshot(): ShuttleSnapshot {
    return {
      tick: this.tick,
      position: Vec3Math.clone(this.shuttle.position),
      velocity: Vec3Math.clone(this.shuttle.velocity),
      noseAxis: Vec3Math.clone(this.shuttle.noseAxis),
      angularVelocity: Vec3Math.clone(this.shuttle.angularVelocity),
      isGrounded: this.shuttle.isGrounded,
      inFlight: this.phase === 'IN_RALLY' && !this.shuttle.isGrounded,
    };
  }

  private toPlayerDTO(slotId: PlayerSlotId): OnlinePlayerStateDTO {
    const p = this.players[slotId];
    return {
      slot: slotToTeam(slotId),
      slotId,
      side: p.side,
      position: Vec3Math.clone(p.position),
      velocity: Vec3Math.clone(p.velocity),
      burstStamina: p.burstStamina,
      fatigue: p.fatigue,
      action: p.action,
      splitStepStatus: p.splitStepStatus,
      splitStepBoostRemaining: p.splitStepBoostRemaining,
      recoveryRemaining: p.recoveryRemaining,
      recoveryDuration: p.recoveryDuration,
      isAirborne: p.isAirborne,
      isHoldingSwing: p.isHoldingSwing,
      holdChargeTime: p.holdChargeTime,
      swingTimer: p.swingTimer,
      lastAckSequence: this.lastAckSeq[slotId],
    };
  }

  public buildSnapshot(): OnlineStateSnapshot {
    const rs = this.ruleMachine.getState();
    const canChallengeBase = this.nonChallengePauseTimer === 0;
    const challengeGateInput = {
      phase: this.phase,
      lastPoint: rs.lastPoint,
      challengesRemaining: rs.challengesRemaining,
      alreadyChallengedThisPoint: rs.challengeUsedOnCurrentPoint,
    };

    const roster: Partial<Record<PlayerSlotId, OnlinePlayerStateDTO>> = {};
    for (const s of this.activeSlots) {
      roster[s] = this.toPlayerDTO(s);
    }

    return {
      tick: this.tick,
      serverTimeMs: Date.now(),
      phase: this.phase,
      matchMode: this.matchMode,
      shuttle: this.toShuttleSnapshot(),
      axialSpinAngle: this.axialSpinAngle,
      players: {
        playerA: this.toPlayerDTO('playerA1'),
        playerB: this.toPlayerDTO('playerB1'),
      },
      roster,
      currentGame: rs.currentGame,
      gamesWon: { ...rs.gamesWon },
      scores: { ...rs.scores },
      server: rs.server,
      serverSide: this.ruleMachine.getCompetitorSide(rs.server),
      serveBox: this.ruleMachine.getServerServiceCourt(),
      shuttlePos: Vec3Math.clone(this.shuttle.position),
      activeServerSlot: rs.activeServerSlot,
      activeReceiverSlot: rs.activeReceiverSlot,
      options: { ...this.options },
      sceneReadyComplete: this.sceneReadyComplete,
      sidesSwapped: rs.sidesSwapped,
      windZ: this.options.windEnabled === false ? 0 : this.baseWind.z * rs.windMultiplier,
      challengesRemaining: { ...rs.challengesRemaining },
      rallyCount: this.rallyCount,
      challengeWindowSecRemaining: this.challengeWindowRemaining,
      canChallenge: {
        playerA: canChallengeBase && canLocalPlayerChallenge(challengeGateInput, 'playerA'),
        playerB: canChallengeBase && canLocalPlayerChallenge(challengeGateInput, 'playerB'),
      },
      lineJudgeAnnouncement: this.lineJudgeAnnouncement,
      pointBanner: this.pointBanner,
      intervalBanner: this.intervalBanner,
      matchWinner: rs.matchWinner,
      lastPoint: rs.lastPoint ? { ...rs.lastPoint } : null,
      lastLineCall: rs.lastLineCall,
      lastHitFeedback: this.lastHitFeedback ? { ...this.lastHitFeedback } : null,
      aiDifficulty: this.options.aiDifficulty ?? 'INTERMEDIATE',
    };
  }

  public emitSnapshot(): void {
    this.callbacks.broadcast({
      type: 'STATE_SNAPSHOT',
      snapshot: this.buildSnapshot(),
    });
  }
}
