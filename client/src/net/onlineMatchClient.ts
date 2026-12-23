import {
  DEFAULT_GAME_BALANCE_CONFIG,
  DIVE_REACH,
  FIXED_DT,
  LUNGE_REACH,
  NORMAL_REACH,
  SWING_WHIFF_STAMINA_COST,
  UNIVERSAL_CHARGE_FULL_SEC,
  Vec3Math,
  canLocalPlayerChallenge,
  canStartCharge,
  cloneGameBalanceConfig,
  computeContactSweetSpotOffset,
  createPlayerState,
  createShuttleState,
  createSwingState,
  getSwingCooldownProgress,
  intentToTacticalCategory,
  isPlayerJumpAirborne,
  isSwingLocked,
  normalizeChargeFromHold,
  normalizeAiDifficulty,
  notifySwingHitConnected,
  predictShuttleLookahead,
  requestSwing,
  resetSwingState,
  resolveContextualShot,
  resolveRacketHit,
  resolveServePreview,
  resolveServeTarget,
  sampleTouchRandomSmashTarget,
  setActiveBalanceConfig,
  slotToTeam,
  stepPlayerFootwork,
  stepShuttle,
  stepSwingState,
  validateGameBalanceConfig,
  type AiDifficulty,
  type ChargeZone,
  type CompetitorId,
  type ContextualShotDecision,
  type EmptySlotPolicy,
  type FootworkAction,
  type FootworkAssistMode,
  type GameBalanceConfig,
  type HawkEyeChallengeOutcome,
  type LineJudgeCallResult,
  type LineJudgeMode,
  type MatchMode,
  type NetworkStats,
  type OnlineHitFeedback,
  type OnlineMatchPhase,
  type OnlinePlayerStateDTO,
  type OnlineServePacket,
  type OnlineStateSnapshot,
  type PlayerMoveInput,
  type PlayerSlotId,
  type PlayerState,
  type PointEligibilityEvent,
  type RoomAssistPolicy,
  type RoomPlayerMeta,
  type RoomRuleOptions,
  type RulePresetId,
  type ServerMessage,
  type ShotIntent,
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
import type { HawkEyeReplayState } from '../match/offlineMatchController.js';
import type { TrailSample } from '../sandbox/sandboxController.js';
import {
  clearReconnectSession,
  saveReconnectSession,
} from '../utils/roomInvite.js';
import type { InputDeviceMode } from '../input/TouchInputController.js';
import type {
  ConnectionStatus,
  ITransport,
  SimulatedLatencyMs,
} from './networkTransport.js';

interface BufferedInput {
  sequence: number;
  moveInput: PlayerMoveInput;
  simTime: number;
}

interface RemoteSnapshotSample {
  arrivalMs: number;
  dto: OnlinePlayerStateDTO;
}

export interface OnlineHUDState {
  connectionStatus: ConnectionStatus;
  roomCode: string;
  mySlot: CompetitorId;
  mySlotId: PlayerSlotId;
  matchMode: MatchMode;
  players: RoomPlayerMeta[];
  roomError: string | null;
  rulePresetId: RulePresetId;
  lineJudgeMode: LineJudgeMode;
  debugEdgeEnabled: boolean;
  aiDifficulty: AiDifficulty;
  phase: OnlineMatchPhase;
  server: CompetitorId;
  activeServerSlot: PlayerSlotId;
  activeReceiverSlot: PlayerSlotId;
  isMyTurnToServe: boolean;
  currentGame: number;
  gamesWon: Record<CompetitorId, number>;
  scores: Record<CompetitorId, number>;
  challengesRemaining: Record<CompetitorId, number>;
  sidesSwapped: boolean;
  windZ: number;
  rallyCount: number;
  challengeWindowSecRemaining: number;
  canMyChallenge: boolean;
  lineJudgeAnnouncement: string | null;
  pointBanner: string | null;
  intervalBanner: string | null;
  matchWinner: CompetitorId | null;
  lastPoint: PointEligibilityEvent | null;
  lastLineCall: LineJudgeCallResult | null;
  hawkEyeReplay: HawkEyeReplayState | null;
  humanBurstStamina: number;
  humanFatigue: number;
  splitStepStatus: SplitStepStatus;
  splitStepBoostMs: number;
  footworkAction: FootworkAction;
  isHoldingSwing: boolean;
  holdChargeRatio: number;
  holdShotCategory: TacticalShotCategory | null;
  previewContextualShot: ContextualShotDecision | null;
  holdPreviewLabel: string | null;
  holdGoldenRange: [number, number];
  holdChargeZone: ChargeZone;
  lastHitFeedback: OnlineHitFeedback | null;
  shuttleSpeedKmh: number;
  networkStats: NetworkStats;
  simulatedRttMs: SimulatedLatencyMs;
  reconciliationCount: number;
  rollbackCount: number;
  opponentDisconnectedSec: number | null;
  gamepadConnected: boolean;
  assistMode: FootworkAssistMode;
  assistLocked: boolean;
  assistPolicy: RoomAssistPolicy;
  autoSplitEnabled: boolean;
  doublesOwnership: 'mine' | 'partner' | null;
  windEnabled: boolean;
  hawkEyeEnabled: boolean;
  emptySlotPolicy: EmptySlotPolicy;
  serveSyncing: boolean;
  serveBox: 'left' | 'right';
  incomingRematchProposal: { fromSlotId: PlayerSlotId; fromName: string } | null;
  opponentLeftNotice: string | null;
  kickedReason: string | null;
  swingCooldownRatio?: number;
  swingIsWhiff?: boolean;
  swingLocked?: boolean;
}

const ALL_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerA2', 'playerB1', 'playerB2'];
const SINGLES_SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerB1'];

const INTERPOLATION_DELAY_MS = 80;
const MAX_TRAIL_POINTS = 28;
const MAX_TRAIL_AGE_SEC = 0.3;
const HAWKEYE_TOTAL_SEC = 5.4;
const SERVE_RETRY_INTERVAL_MS = 450;
const MAX_SERVE_RETRIES = 3;

interface PendingServeRetry {
  packet: OnlineServePacket;
  lastSentAtMs: number;
  retriesDone: number;
}

export class OnlineMatchClient {
  private readonly transport: ITransport;
  private readonly nowProvider: () => number;
  private readonly unsubMsg: () => void;
  private readonly unsubStatus: () => void;

  private connectionStatus: ConnectionStatus = 'connecting';
  private roomCode = '';
  private localPlayerName = 'Player';
  private serverUrlHint = '';
  private mySlot: CompetitorId = 'playerA';
  private mySlotId: PlayerSlotId = 'playerA1';
  private reconnectToken = '';
  private options: RoomRuleOptions = {
    presetId: 'BWF_21',
    lineJudgeMode: 'realistic',
    debugEdgeEnabled: false,
    matchMode: 'singles',
    assistPolicy: 'open',
    windEnabled: true,
    hawkEyeEnabled: true,
    emptySlotPolicy: 'wait_human',
  };
  private readonly assistEngine = new FootworkAssistEngine('standard', true);
  private activeBalanceConfig: GameBalanceConfig = cloneGameBalanceConfig(DEFAULT_GAME_BALANCE_CONFIG);
  private lastAssistOutput: FootworkAssistOutput | null = null;
  private lastOurShotTarget: Vec3 | null = null;
  private playersMeta: RoomPlayerMeta[] = [];
  private roomError: string | null = null;
  private opponentDisconnectedSec: number | null = null;

  private localPlayer: PlayerState;
  private remotePlayers: Record<PlayerSlotId, PlayerState>;
  private readonly remoteBuffers: Record<PlayerSlotId, RemoteSnapshotSample[]> = {
    playerA1: [],
    playerA2: [],
    playerB1: [],
    playerB2: [],
  };
  private localShuttle: ShuttleState;
  private axialSpinAngle = 0;

  private simTime = 0;
  private accumulator = 0;
  private inputSeq = 0;
  private claimSeq = 0;
  private serveSeq = 0;
  private pendingServe: PendingServeRetry | null = null;
  private inputDeviceMode: InputDeviceMode = 'DESKTOP';
  private lastPingReportedAtMs = 0;
  private sceneReadyNotified = false;
  private incomingRematchProposal: { fromSlotId: PlayerSlotId; fromName: string } | null = null;
  private opponentLeftNotice: string | null = null;
  private kickedReason: string | null = null;
  private lastServerTick = 0;
  private lastSnapshotTimeMs = 0;

  private readonly pendingInputs: BufferedInput[] = [];
  private latestSnapshot: OnlineStateSnapshot | null = null;

  private localSwingState: SwingState = createSwingState();
  private localSwingIntent: ShotIntent = 'attack';
  private localSwingCategory: TacticalShotCategory | undefined = undefined;
  private localSwingChargeLevel = 0;
  private localSwingIsHoldRelease = false;
  private localSwingHoldSec = 0;
  private localSwingSlice: Vec3 = { x: 0, y: 0, z: 0 };
  private localAimTarget: Vec3 = { x: 0, y: 0, z: 4.5 };
  private localHoldCategory: TacticalShotCategory | null = null;
  private localLiveChargeLevel = 0;
  private localLiveSlice: Vec3 = { x: 0, y: 0, z: 0 };
  private optimisticHitFeedback: OnlineHitFeedback | null = null;

  private hawkEyeReplay: HawkEyeReplayState | null = null;
  private verdictCuePlayed = false;
  private readonly audioEvents: SpatialAudioEvent[] = [];
  private trailPoints: TrailSample[] = [];
  private lastTrailTime = 0;

  private reconciliationCount = 0;
  private rollbackCount = 0;
  private gamepadConnected = false;

  constructor(transport: ITransport, nowProvider: () => number = () => performance.now()) {
    this.transport = transport;
    this.nowProvider = nowProvider;
    this.localPlayer = createPlayerState('playerA1', -1, { x: -0.85, y: 0, z: -2.45 });
    this.remotePlayers = {
      playerA1: createPlayerState('playerA1', -1, { x: -0.85, y: 0, z: -2.45 }),
      playerA2: createPlayerState('playerA2', -1, { x: 0.85, y: 0, z: -4.2 }),
      playerB1: createPlayerState('playerB1', 1, { x: 0.85, y: 0, z: 2.55 }),
      playerB2: createPlayerState('playerB2', 1, { x: -0.85, y: 0, z: 4.2 }),
    };
    this.localShuttle = createShuttleState({
      position: { x: -0.7, y: 1.02, z: -2.1 },
      velocity: { x: 0, y: 0, z: 0 },
    });

    this.unsubStatus = transport.onStatusChange((st) => {
      const prev = this.connectionStatus;
      this.connectionStatus = st;
      if (st === 'connected' && prev !== 'connected' && this.roomCode && this.reconnectToken) {
        this.transport.send({
          type: 'JOIN_ROOM',
          roomCode: this.roomCode,
          playerName: this.localPlayerName,
          reconnectToken: this.reconnectToken,
        });
      }
    });
    this.unsubMsg = transport.onMessage((msg) => this.handleServerMessage(msg));
  }

  public setServerUrlHint(url: string): void {
    this.serverUrlHint = url;
  }

  public setInputDeviceMode(mode: InputDeviceMode): void {
    this.inputDeviceMode = mode;
  }

  public notifySceneReady(): void {
    if (this.sceneReadyNotified) return;
    this.sceneReadyNotified = true;
    if (this.roomCode) {
      this.transport.send({ type: 'CLIENT_SCENE_READY' });
    }
  }

  public createRoom(playerName: string, options: RoomRuleOptions): void {
    this.roomError = null;
    this.localPlayerName = playerName;
    this.transport.send({ type: 'CREATE_ROOM', playerName, options });
  }

  public joinRoom(roomCode: string, playerName: string, reconnectToken?: string): void {
    this.roomError = null;
    this.localPlayerName = playerName;
    this.transport.send({ type: 'JOIN_ROOM', roomCode, playerName, reconnectToken });
  }

  public quickMatch(playerName: string, options?: RoomRuleOptions): void {
    this.roomError = null;
    this.localPlayerName = playerName;
    this.transport.send({ type: 'QUICK_MATCH', playerName, options });
  }

  public updateRoomOptions(options: Partial<RoomRuleOptions>): void {
    this.transport.send({ type: 'UPDATE_ROOM_SETTINGS', options });
  }

  public swapSeat(targetSlotId?: PlayerSlotId): void {
    this.transport.send({ type: 'SWAP_SEAT', targetSlotId });
  }

  public toggleReady(ready?: boolean): void {
    this.transport.send({ type: 'TOGGLE_READY', ready });
  }

  public kickPlayer(targetSlotId: PlayerSlotId): void {
    this.transport.send({ type: 'KICK_PLAYER', targetSlotId });
  }

  public requestResync(): void {
    this.pendingServe = null;
    this.localSwingState = resetSwingState(this.localSwingState);
    this.transport.send({ type: 'REQUEST_RESYNC' });
  }

  public proposeRematch(): void {
    this.transport.send({ type: 'PROPOSE_REMATCH' });
  }

  public respondRematch(accept: boolean): void {
    this.incomingRematchProposal = null;
    this.transport.send({ type: 'RESPOND_REMATCH', accept });
  }

  public leaveRoom(): void {
    this.pendingServe = null;
    clearReconnectSession();
    this.reconnectToken = '';
    this.roomCode = '';
    this.transport.send({ type: 'LEAVE_ROOM' });
  }

  public fillBotsAndStart(): void {
    this.transport.send({ type: 'FILL_BOTS_AND_START' });
  }

  public requestChallenge(): void {
    this.transport.send({ type: 'REQUEST_CHALLENGE' });
  }

  public skipWait(): void {
    this.transport.send({ type: 'SKIP_WAIT' });
  }

  public triggerDebugEdgeShot(): void {
    this.transport.send({ type: 'DEBUG_EDGE_SHOT' });
  }

  public requestRematch(): void {
    this.transport.send({ type: 'REMATCH' });
  }

  public setSimulatedLatency(rttMs: SimulatedLatencyMs): void {
    this.transport.setSimulatedLatency(rttMs);
  }

  public getSimulatedLatency(): SimulatedLatencyMs {
    return this.transport.getSimulatedLatency();
  }

  public getMySlot(): CompetitorId {
    return this.mySlot;
  }

  public getMySlotId(): PlayerSlotId {
    return this.mySlotId;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getReconnectToken(): string {
    return this.reconnectToken;
  }

  public getLocalPlayer(): PlayerState {
    return this.localPlayer;
  }

  public getOpponentPlayer(): PlayerState {
    return this.mySlot === 'playerA' ? this.remotePlayers.playerB1 : this.remotePlayers.playerA1;
  }

  public getRosterPlayers(): Array<{
    slot: PlayerSlotId;
    state: PlayerState;
    isMe: boolean;
    roleBadge: 'server' | 'receiver' | 'none';
  }> {
    const mode = this.options.matchMode ?? this.latestSnapshot?.matchMode ?? 'singles';
    const slots = mode === 'doubles' ? ALL_SLOTS : SINGLES_SLOTS;
    const snap = this.latestSnapshot;
    const activeServer = snap?.activeServerSlot ?? 'playerA1';
    const activeReceiver = snap?.activeReceiverSlot ?? 'playerB1';

    return slots.map((s) => {
      const isMe = s === this.mySlotId;
      return {
        slot: s,
        state: isMe ? this.localPlayer : this.remotePlayers[s],
        isMe,
        roleBadge:
          snap?.phase === 'SERVE_READY'
            ? s === activeServer
              ? 'server'
              : s === activeReceiver
                ? 'receiver'
                : 'none'
            : 'none',
      };
    });
  }

  public consumeAudioEvents(): SpatialAudioEvent[] {
    if (this.audioEvents.length === 0) {
      return [];
    }
    return this.audioEvents.splice(0, this.audioEvents.length);
  }

  public getShuttle(): ShuttleState {
    return this.localShuttle;
  }

  public getAxialSpinAngle(): number {
    return this.axialSpinAngle;
  }

  public getTrailPoints(): readonly TrailSample[] {
    return this.trailPoints;
  }

  public getReconciliationCount(): number {
    return this.reconciliationCount;
  }

  public getRollbackCount(): number {
    return this.rollbackCount;
  }

  public isAssistLocked(): boolean {
    return this.options.assistPolicy === 'manual_only';
  }

  public setAssistMode(mode: FootworkAssistMode): void {
    if (this.isAssistLocked()) {
      this.assistEngine.setMode('off');
      return;
    }
    this.assistEngine.setMode(mode);
  }

  public cycleAssistMode(): FootworkAssistMode {
    if (this.isAssistLocked()) {
      this.assistEngine.setMode('off');
      return 'off';
    }
    return this.assistEngine.cycleMode();
  }

  public setAutoSplitEnabled(enabled: boolean): void {
    this.assistEngine.setAutoSplitEnabled(enabled);
  }

  public getLastAssistOutput(): FootworkAssistOutput | null {
    return this.lastAssistOutput;
  }

  public getActiveBalanceConfig(): GameBalanceConfig {
    return this.activeBalanceConfig;
  }

  private dtoToPlayerState(dto: OnlinePlayerStateDTO): PlayerState {
    const id = dto.slotId ?? dto.slot;
    return {
      id,
      side: dto.side,
      position: Vec3Math.clone(dto.position),
      velocity: Vec3Math.clone(dto.velocity),
      facing: { x: 0, y: 0, z: -dto.side },
      burstStamina: dto.burstStamina,
      fatigue: dto.fatigue,
      action: dto.action,
      splitStepStatus: dto.splitStepStatus,
      splitStepHopRemaining: 0,
      splitStepBoostRemaining: dto.splitStepBoostRemaining,
      splitStepFeedbackTimer: dto.splitStepBoostRemaining > 0 ? 0.5 : 0,
      recoveryRemaining: dto.recoveryRemaining,
      recoveryDuration: dto.recoveryDuration,
      isAirborne: dto.isAirborne,
      holdChargeTime: dto.holdChargeTime,
      isHoldingSwing: dto.isHoldingSwing,
      swingCooldown: 0,
      swingTimer: dto.swingTimer,
      lastSwingOrigin: Vec3Math.clone(dto.position),
      lastSwingDir: { x: 0, y: 0, z: -dto.side },
    };
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'ROOM_JOINED': {
        this.roomCode = msg.roomCode;
        this.mySlot = msg.slot;
        this.mySlotId = msg.slotId ?? (msg.slot === 'playerA' ? 'playerA1' : 'playerB1');
        this.reconnectToken = msg.reconnectToken;
        this.options = {
          matchMode: 'singles',
          assistPolicy: 'open',
          windEnabled: true,
          hawkEyeEnabled: true,
          emptySlotPolicy: 'wait_human',
          ...msg.options,
        };
        if (this.options.assistPolicy === 'manual_only') {
          this.assistEngine.setMode('off');
        }
        this.playersMeta = msg.players;
        if (msg.balanceConfig) {
          this.activeBalanceConfig = validateGameBalanceConfig(msg.balanceConfig).config;
          setActiveBalanceConfig(this.activeBalanceConfig);
        }
        saveReconnectSession({
          roomCode: this.roomCode,
          playerName: this.localPlayerName,
          serverUrl: this.serverUrlHint,
          reconnectToken: this.reconnectToken,
        });
        if (this.sceneReadyNotified) {
          this.transport.send({ type: 'CLIENT_SCENE_READY' });
        }
        this.roomError = null;
        this.opponentLeftNotice = null;
        this.kickedReason = null;
        break;
      }
      case 'ROOM_ERROR': {
        this.roomError = msg.message;
        break;
      }
      case 'ROOM_PLAYERS_UPDATED': {
        this.playersMeta = msg.players;
        break;
      }
      case 'ROOM_OPTIONS_UPDATED': {
        this.options = {
          matchMode: 'singles',
          assistPolicy: 'open',
          windEnabled: true,
          hawkEyeEnabled: true,
          emptySlotPolicy: 'wait_human',
          ...msg.options,
        };
        this.playersMeta = msg.players;
        if (this.options.assistPolicy === 'manual_only') {
          this.assistEngine.setMode('off');
        }
        break;
      }
      case 'SERVE_ACK': {
        if (this.pendingServe && msg.serveSeq >= this.pendingServe.packet.serveSeq) {
          this.pendingServe = null;
        }
        this.onStateSnapshot(msg.snapshot);
        break;
      }
      case 'REMATCH_PROPOSED': {
        this.incomingRematchProposal = { fromSlotId: msg.fromSlotId, fromName: msg.fromName };
        break;
      }
      case 'REMATCH_DECLINED': {
        this.opponentLeftNotice = `${msg.byName} 拒絕了重開一局邀請`;
        break;
      }
      case 'PLAYER_LEFT': {
        this.opponentLeftNotice = msg.message || '對手已離開房間';
        this.pendingServe = null;
        break;
      }
      case 'KICKED': {
        this.kickedReason = msg.reason;
        this.roomError = msg.reason;
        clearReconnectSession();
        this.reconnectToken = '';
        break;
      }
      case 'PLAYER_DISCONNECTED': {
        if (msg.slotId ? msg.slotId !== this.mySlotId : msg.slot !== this.mySlot) {
          this.opponentDisconnectedSec = msg.graceSeconds;
        }
        break;
      }
      case 'PLAYER_RECONNECTED': {
        if (msg.slotId ? msg.slotId !== this.mySlotId : msg.slot !== this.mySlot) {
          this.opponentDisconnectedSec = null;
        }
        break;
      }
      case 'HAWKEYE_BROADCAST': {
        this.latestSnapshot = msg.snapshot;
        this.verdictCuePlayed = false;
        this.audioEvents.push({ type: 'hawkeye_start' });
        this.hawkEyeReplay = {
          outcome: msg.outcome,
          elapsedSec: 0,
          durationSec: HAWKEYE_TOTAL_SEC,
          stage: 1,
        };
        break;
      }
      case 'HIT_CONFIRMED': {
        if (msg.accepted && msg.feedback) {
          this.optimisticHitFeedback = msg.feedback;
          const hitterSlotId = msg.hitterSlotId ?? (msg.hitter === 'playerA' ? 'playerA1' : 'playerB1');
          if (hitterSlotId !== this.mySlotId) {
            this.trailPoints.length = 0;
            this.audioEvents.push({
              type: 'hit',
              pos: Vec3Math.clone(msg.shuttle.position),
              quality: msg.feedback.quality,
              speedMs: msg.feedback.launchSpeedMs,
              shotCategory: msg.feedback.shotCategory,
              contactKey: `on:${this.latestSnapshot?.rallyCount ?? 0}:${msg.claimSequence}`,
            });
          }
        }
        if (!msg.accepted || msg.corrected) {
          this.rollbackCount += 1;
          this.localShuttle = createShuttleState({
            position: msg.shuttle.position,
            velocity: msg.shuttle.velocity,
            noseAxis: msg.shuttle.noseAxis,
            angularVelocity: msg.shuttle.angularVelocity,
            isGrounded: msg.shuttle.isGrounded,
            time: this.simTime,
          });
        }
        break;
      }
      case 'STATE_SNAPSHOT': {
        this.onStateSnapshot(msg.snapshot);
        break;
      }
    }
  }

  private getSnapshotPlayerDto(snap: OnlineStateSnapshot, slotId: PlayerSlotId): OnlinePlayerStateDTO | undefined {
    if (snap.roster && snap.roster[slotId]) {
      return snap.roster[slotId];
    }
    if (slotId === 'playerA1') return snap.players.playerA;
    if (slotId === 'playerB1') return snap.players.playerB;
    return undefined;
  }

  private onStateSnapshot(snap: OnlineStateSnapshot): void {
    const prevPhase = this.latestSnapshot?.phase;
    const prevMyScore = this.latestSnapshot?.scores[this.mySlot] ?? 0;
    const prevMyGames = this.latestSnapshot?.gamesWon[this.mySlot] ?? 0;
    this.latestSnapshot = snap;
    if (snap.options) {
      this.options = { ...this.options, ...snap.options };
      if (this.options.assistPolicy === 'manual_only') {
        this.assistEngine.setMode('off');
      }
    }
    if (snap.phase !== 'SERVE_READY') {
      this.pendingServe = null;
    }
    this.lastServerTick = snap.tick;
    this.lastSnapshotTimeMs = this.nowProvider();

    if (snap.phase !== 'HAWKEYE_REPLAY') {
      this.hawkEyeReplay = null;
    }
    if (
      prevPhase !== snap.phase &&
      (snap.phase === 'CHALLENGE_WINDOW' || snap.phase === 'POINT_SCORED')
    ) {
      this.trailPoints.length = 0;
      const winnerIsMe =
        snap.scores[this.mySlot] > prevMyScore || snap.gamesWon[this.mySlot] > prevMyGames;
      this.audioEvents.push({ type: 'point', winnerIsMe });
    }
    if (prevPhase !== snap.phase && (snap.phase === 'SERVE_READY' || snap.phase === 'WAITING_FOR_OPPONENT')) {
      this.trailPoints = [];
      this.pendingInputs.length = 0;
      this.assistEngine.resetRally();
      this.lastAssistOutput = null;
      this.lastOurShotTarget = null;
      this.localSwingState = resetSwingState(this.localSwingState);
    }

    // 1. Server Reconciliation for local predicted player
    const serverMyDto = this.getSnapshotPlayerDto(snap, this.mySlotId);
    if (serverMyDto) {
      while (
        this.pendingInputs.length > 0 &&
        this.pendingInputs[0].sequence <= serverMyDto.lastAckSequence
      ) {
        this.pendingInputs.shift();
      }

      let reconciled = this.dtoToPlayerState(serverMyDto);
      for (const pending of this.pendingInputs) {
        reconciled = stepPlayerFootwork(reconciled, pending.moveInput, pending.simTime, FIXED_DT);
      }

      const errDist = Math.hypot(
        reconciled.position.x - this.localPlayer.position.x,
        reconciled.position.z - this.localPlayer.position.z,
      );

      if (errDist > 0.04) {
        this.reconciliationCount += 1;
        if (errDist > 0.45) {
          this.localPlayer = reconciled;
        } else {
          this.localPlayer = {
            ...reconciled,
            position: Vec3Math.lerp(this.localPlayer.position, reconciled.position, 0.35),
          };
        }
      } else {
        this.localPlayer.side = reconciled.side;
        this.localPlayer.burstStamina = reconciled.burstStamina;
        this.localPlayer.fatigue = reconciled.fatigue;
      }
    }

    // 2. Buffer all remote players for 80 ms Entity Interpolation
    for (const s of ALL_SLOTS) {
      if (s === this.mySlotId) continue;
      const dto = this.getSnapshotPlayerDto(snap, s);
      if (dto) {
        const buf = this.remoteBuffers[s];
        buf.push({ arrivalMs: this.lastSnapshotTimeMs, dto });
        if (buf.length > 30) {
          buf.shift();
        }
      }
    }

    // 3. Gently sync shuttle state unless optimistic hit just occurred locally
    const shuttleErr = Vec3Math.length(Vec3Math.sub(snap.shuttle.position, this.localShuttle.position));
    const serverVelocity = Vec3Math.length(snap.shuttle.velocity);
    if (snap.phase === 'SERVE_READY' && !this.pendingServe) {
      // Unconditionally lock shuttle pos & velocity to active server hand in SERVE_READY
      this.localShuttle = createShuttleState({
        position: snap.shuttlePos ?? snap.shuttle.position,
        velocity: { x: 0, y: 0, z: 0 },
        noseAxis: snap.shuttle.noseAxis,
        angularVelocity: { x: 0, y: 0, z: 0 },
        isGrounded: false,
        time: this.simTime,
      });
      this.axialSpinAngle = snap.axialSpinAngle;
    } else if (snap.phase !== 'IN_RALLY' || shuttleErr > 0.65 || serverVelocity < 0.1) {
      this.localShuttle = createShuttleState({
        position: snap.shuttle.position,
        velocity: snap.shuttle.velocity,
        noseAxis: snap.shuttle.noseAxis,
        angularVelocity: snap.shuttle.angularVelocity,
        isGrounded: snap.shuttle.isGrounded,
        time: this.simTime,
      });
      this.axialSpinAngle = snap.axialSpinAngle;
    } else if (shuttleErr > 0.03) {
      this.localShuttle.position = Vec3Math.lerp(this.localShuttle.position, snap.shuttle.position, 0.25);
      this.localShuttle.velocity = Vec3Math.lerp(this.localShuttle.velocity, snap.shuttle.velocity, 0.25);
    }

    if (snap.lastHitFeedback) {
      this.optimisticHitFeedback = snap.lastHitFeedback;
    }
  }

  private updateInterpolatedRemotePlayers(nowMs: number): void {
    const renderTime = nowMs - INTERPOLATION_DELAY_MS;
    for (const s of ALL_SLOTS) {
      if (s === this.mySlotId) continue;
      const buf = this.remoteBuffers[s];
      if (buf.length === 0) continue;

      if (renderTime <= buf[0].arrivalMs || buf.length === 1) {
        this.remotePlayers[s] = this.dtoToPlayerState(buf[0].dto);
        continue;
      }
      const last = buf[buf.length - 1];
      if (renderTime >= last.arrivalMs) {
        this.remotePlayers[s] = this.dtoToPlayerState(last.dto);
        continue;
      }

      for (let i = 0; i < buf.length - 1; i++) {
        const a = buf[i];
        const b = buf[i + 1];
        if (renderTime >= a.arrivalMs && renderTime <= b.arrivalMs) {
          const span = Math.max(1, b.arrivalMs - a.arrivalMs);
          const t = (renderTime - a.arrivalMs) / span;
          const base = this.dtoToPlayerState(b.dto);
          base.position = Vec3Math.lerp(a.dto.position, b.dto.position, t);
          base.velocity = Vec3Math.lerp(a.dto.velocity, b.dto.velocity, t);
          this.remotePlayers[s] = base;
          break;
        }
      }
    }
  }

  private getEstimatedServerTick(nowMs: number): number {
    if (this.lastSnapshotTimeMs === 0) {
      return this.lastServerTick;
    }
    const elapsedSec = Math.max(0, (nowMs - this.lastSnapshotTimeMs) / 1000);
    const halfRttSec = (this.transport.getStats().pingMs * 0.5) / 1000;
    return Math.max(0, this.lastServerTick + Math.round((elapsedSec - halfRttSec) / FIXED_DT));
  }

  public update(deltaSec: number, frameInput: PlayerFrameInput, nowMs: number = this.nowProvider()): void {
    this.gamepadConnected = frameInput.gamepadConnected;
    this.localAimTarget = frameInput.aimTarget;

    if (this.opponentDisconnectedSec !== null && this.opponentDisconnectedSec > 0) {
      this.opponentDisconnectedSec = Math.max(0, this.opponentDisconnectedSec - deltaSec);
    }

    if (this.roomCode && this.connectionStatus === 'connected' && nowMs - this.lastPingReportedAtMs >= 1500) {
      this.lastPingReportedAtMs = nowMs;
      this.transport.send({ type: 'REPORT_PING', pingMs: this.transport.getStats().pingMs });
    }

    if (this.pendingServe) {
      const curPhase = this.latestSnapshot?.phase ?? 'WAITING_FOR_OPPONENT';
      if (curPhase !== 'SERVE_READY') {
        this.pendingServe = null;
      } else if (nowMs - this.pendingServe.lastSentAtMs >= SERVE_RETRY_INTERVAL_MS) {
        if (this.pendingServe.retriesDone < MAX_SERVE_RETRIES) {
          this.pendingServe.retriesDone += 1;
          this.pendingServe.lastSentAtMs = nowMs;
          this.transport.send({ type: 'SERVE', ...this.pendingServe.packet });
        } else {
          this.pendingServe = null;
        }
      }
    }

    if (this.hawkEyeReplay) {
      this.hawkEyeReplay.elapsedSec += Math.min(deltaSec, 0.08);
      const t = this.hawkEyeReplay.elapsedSec;
      this.hawkEyeReplay.stage = t < 1.5 ? 1 : t < 3.7 ? 2 : 3;
      if (this.hawkEyeReplay.stage === 3 && !this.verdictCuePlayed) {
        this.verdictCuePlayed = true;
        this.audioEvents.push({ type: 'verdict', inBounds: this.hawkEyeReplay.outcome.trueInBounds });
      }
      return;
    }

    const phase = this.latestSnapshot?.phase ?? 'WAITING_FOR_OPPONENT';
    if (
      phase === 'WAITING_FOR_OPPONENT' ||
      phase === 'POINT_SCORED' ||
      phase === 'CHALLENGE_WINDOW' ||
      phase === 'INTERVAL' ||
      phase === 'MATCH_OVER'
    ) {
      this.localPlayer.isHoldingSwing = false;
      this.localPlayer.holdChargeTime = 0;
      this.localHoldCategory = null;
      this.localLiveChargeLevel = 0;
      this.updateInterpolatedRemotePlayers(nowMs);
      return;
    }

    const activeServerSlot = this.latestSnapshot?.activeServerSlot ?? 'playerA1';
    const isMyServe = phase === 'SERVE_READY' && activeServerSlot === this.mySlotId;
    const myTeamForLock = slotToTeam(this.mySlotId);
    const snapLastHitterRaw =
      this.optimisticHitFeedback?.hitter ?? this.latestSnapshot?.lastHitFeedback?.hitter;
    const myTeamLastForLock = snapLastHitterRaw
      ? snapLastHitterRaw === myTeamForLock
      : this.latestSnapshot?.server === myTeamForLock && (this.latestSnapshot?.rallyCount ?? 0) === 1;
    const swingLockCtx: SwingLockContext = {
      phase,
      isHumanServer: isMyServe,
      myTeamHitLast: myTeamLastForLock,
      isShuttleGrounded: this.localShuttle.isGrounded,
    };
    const allowHold = canStartCharge(this.localSwingState, swingLockCtx);

    if (allowHold && frameInput.holdIntent !== null) {
      this.localPlayer.isHoldingSwing = true;
      this.localPlayer.holdChargeTime = frameInput.holdDurationSec;
      this.localHoldCategory =
        frameInput.holdCategory ?? intentToTacticalCategory(frameInput.holdIntent);
      this.localLiveChargeLevel = normalizeChargeFromHold(
        frameInput.holdDurationSec,
        frameInput.chargeLevel,
      );
      this.localLiveSlice = frameInput.sliceVelocity;
    } else {
      this.localPlayer.isHoldingSwing = false;
      this.localPlayer.holdChargeTime = 0;
      this.localHoldCategory = null;
      this.localLiveChargeLevel = 0;
    }

    if (frameInput.releaseIntent) {
      const intent: ShotIntent = frameInput.releaseIntent;
      const relCategory: TacticalShotCategory =
        frameInput.releaseCategory ?? intentToTacticalCategory(intent);
      const relCharge = normalizeChargeFromHold(frameInput.holdDurationSec, frameInput.chargeLevel);
      const relIsHold = frameInput.isHoldRelease ?? frameInput.holdDurationSec >= 0.15;

      if (isMyServe) {
        this.sendOptimisticServe(
          intent,
          relCategory,
          frameInput.aimTarget,
          frameInput.holdDurationSec,
          relCharge,
          relIsHold,
          nowMs,
        );
      } else if (phase === 'IN_RALLY') {
        const req = requestSwing(
          this.localSwingState,
          {
            intent,
            category: frameInput.releaseCategory ?? undefined,
            chargeLevel: relCharge,
            isHoldRelease: relIsHold,
            holdDurationSec: frameInput.holdDurationSec,
            sliceVelocity: Vec3Math.clone(frameInput.sliceVelocity),
            inputDeviceMode: this.inputDeviceMode,
          },
          swingLockCtx,
        );
        this.localSwingState = req.state;
        if (req.accepted) {
          this.localSwingIntent = intent;
          this.localSwingCategory = frameInput.releaseCategory ?? undefined;
          this.localSwingChargeLevel = relCharge;
          this.localSwingIsHoldRelease = relIsHold;
          this.localSwingHoldSec = frameInput.holdDurationSec;
          this.localSwingSlice = Vec3Math.clone(frameInput.sliceVelocity);
          this.localPlayer.swingTimer = 0.22;
        }
      }
      this.localPlayer.isHoldingSwing = false;
      this.localPlayer.holdChargeTime = 0;
      this.localHoldCategory = null;
      this.localLiveChargeLevel = 0;
    }

    const clampedDt = Math.max(0, Math.min(deltaSec, 0.1));
    this.accumulator += clampedDt;
    let splitUsed = false;
    let lungeUsed = false;
    let diveUsed = false;
    let jumpUsed = false;

    const windZ = this.latestSnapshot?.windZ ?? 1.2;
    const myTeam = slotToTeam(this.mySlotId);
    const matchMode = this.options.matchMode ?? this.latestSnapshot?.matchMode ?? 'singles';
    const lastHitterTeam =
      this.optimisticHitFeedback?.hitter ?? this.latestSnapshot?.lastHitFeedback?.hitter ?? this.latestSnapshot?.server ?? 'playerA';
    const myTeamHitLast = lastHitterTeam === myTeam;
    const simOpts = { wind: { x: 0, y: 0, z: windZ }, stopOnGround: true };

    let timeToOpponentHitSec: number | null = null;
    if (phase === 'IN_RALLY' && myTeamHitLast && !this.localShuttle.isGrounded) {
      const oppPred = predictShuttleLookahead(
        this.localShuttle,
        (-this.localPlayer.side) as 1 | -1,
        simOpts,
      );
      if (oppPred.isIncoming) {
        timeToOpponentHitSec = oppPred.timeToInterceptSec;
      }
    }

    let partnerState: PlayerState | undefined;
    let partnerIsHuman = false;
    if (matchMode === 'doubles') {
      const partnerSlot: PlayerSlotId =
        this.mySlotId === 'playerA1'
          ? 'playerA2'
          : this.mySlotId === 'playerA2'
            ? 'playerA1'
            : this.mySlotId === 'playerB1'
              ? 'playerB2'
              : 'playerB1';
      partnerState = this.remotePlayers[partnerSlot];
      const partnerMeta = this.playersMeta.find((p) => (p.slotId ?? p.slot) === partnerSlot);
      partnerIsHuman = partnerMeta ? !partnerMeta.isBot : false;
    }

    const activeFeedback = this.optimisticHitFeedback ?? this.latestSnapshot?.lastHitFeedback;
    const lastTeamShotWasHighDefense =
      myTeamHitLast &&
      (activeFeedback?.shotCategory === 'clear' || activeFeedback?.shotCategory === 'lift');
    const isServeFlight = (this.latestSnapshot?.rallyCount ?? 0) === 1;
    const activeReceiverSlot = this.latestSnapshot?.activeReceiverSlot ?? this.mySlotId;

    if (this.isAssistLocked() && this.assistEngine.getMode() !== 'off') {
      this.assistEngine.setMode('off');
    }
    const assistOut = this.assistEngine.evaluate({
      player: this.localPlayer,
      shuttle: this.localShuttle,
      simTime: this.simTime,
      dtSec: clampedDt,
      isRallyActive: phase === 'IN_RALLY',
      myTeamHitLast,
      lastOurShotTarget: this.lastOurShotTarget,
      matchMode,
      partnerPos: partnerState?.position,
      partnerState,
      partnerIsHuman,
      isServeFlight,
      activeReceiverSlot,
      lastTeamShotWasHighDefense,
      simOptions: simOpts,
      rawMoveX: frameInput.moveX,
      rawMoveZ: frameInput.moveZ,
      rawSplitStepPressed: frameInput.splitStepPressed,
      timeToOpponentHitSec,
    });
    this.lastAssistOutput = assistOut;

    while (this.accumulator + 1e-12 >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      this.simTime += FIXED_DT;
      this.inputSeq += 1;

      const moveInput: PlayerMoveInput = {
        moveX: phase === 'SERVE_READY' ? assistOut.moveX * 0.25 : assistOut.moveX,
        moveZ: phase === 'SERVE_READY' ? 0 : assistOut.moveZ,
        splitStepPressed: !splitUsed && assistOut.splitStepPressed,
        splitStepPower: assistOut.splitStepPower,
        lungePressed: !lungeUsed && frameInput.lungePressed,
        divePressed: !diveUsed && frameInput.divePressed,
        jumpPressed: !jumpUsed && phase !== 'SERVE_READY' && frameInput.jumpPressed,
        isDeadBall: phase !== 'IN_RALLY',
      };
      splitUsed = true;
      lungeUsed = true;
      diveUsed = true;
      jumpUsed = true;

      const prevLocal = this.localPlayer;
      this.localPlayer = stepPlayerFootwork(prevLocal, moveInput, this.simTime, FIXED_DT);

      if (!this.localPlayer.isAirborne && !prevLocal.isAirborne) {
        const prevSpeed = Math.hypot(prevLocal.velocity.x, prevLocal.velocity.z);
        const dvx = (this.localPlayer.velocity.x - prevLocal.velocity.x) / FIXED_DT;
        const dvz = (this.localPlayer.velocity.z - prevLocal.velocity.z) / FIXED_DT;
        const decel = Math.hypot(dvx, dvz);
        if (prevSpeed > 2.2 && dvx * prevLocal.velocity.x + dvz * prevLocal.velocity.z < -2.0 && decel > 14.5) {
          this.audioEvents.push({
            type: 'squeak',
            pos: Vec3Math.clone(this.localPlayer.position),
            intensity: Math.min(1, decel / 24),
          });
        }
      }

      this.pendingInputs.push({
        sequence: this.inputSeq,
        moveInput,
        simTime: this.simTime,
      });
      if (this.pendingInputs.length > 180) {
        this.pendingInputs.shift();
      }

      const hasEdge =
        moveInput.splitStepPressed ||
        moveInput.lungePressed ||
        moveInput.divePressed ||
        moveInput.jumpPressed;
      if (hasEdge || this.inputSeq % 4 === 0) {
        this.transport.send({
          type: 'INPUT',
          packet: {
            tick: this.getEstimatedServerTick(nowMs),
            sequence: this.inputSeq,
            moveX: moveInput.moveX,
            moveZ: moveInput.moveZ,
            splitStepPressed: moveInput.splitStepPressed,
            splitStepPower: moveInput.splitStepPower,
            lungePressed: moveInput.lungePressed,
            divePressed: moveInput.divePressed,
            jumpPressed: moveInput.jumpPressed,
            isHoldingSwing: this.localPlayer.isHoldingSwing,
            holdDurationSec: this.localPlayer.holdChargeTime,
            holdShotCategory: this.localHoldCategory,
            chargeLevel: this.localLiveChargeLevel,
            aimTarget: frameInput.aimTarget,
          },
        });
      }

      if (phase === 'IN_RALLY' && !this.localShuttle.isGrounded) {
        const res = stepShuttle(this.localShuttle, { wind: { x: 0, y: 0, z: windZ }, stopOnGround: true }, FIXED_DT);
        this.localShuttle = res.state;
        const axialRate = Vec3Math.dot(this.localShuttle.angularVelocity, this.localShuttle.noseAxis);
        this.axialSpinAngle += axialRate * FIXED_DT;

        if (res.netCollision) {
          this.audioEvents.push({
            type: 'net',
            pos: Vec3Math.clone(res.netCollision.position),
            kind: res.netCollision.kind,
          });
        }

        if (this.localShuttle.isGrounded) {
          this.trailPoints.length = 0;
        } else if (this.simTime - this.lastTrailTime >= 1 / 120) {
          this.trailPoints.push({
            position: Vec3Math.clone(this.localShuttle.position),
            speed: Vec3Math.length(this.localShuttle.velocity),
            time: this.simTime,
          });
          this.lastTrailTime = this.simTime;
          const cutoff = this.simTime - MAX_TRAIL_AGE_SEC;
          while (
            this.trailPoints.length > MAX_TRAIL_POINTS ||
            (this.trailPoints.length > 0 && this.trailPoints[0].time < cutoff)
          ) {
            this.trailPoints.shift();
          }
        }

        this.tryOptimisticHit(nowMs);
      }
    }

    this.updateInterpolatedRemotePlayers(nowMs);
  }

  private sendOptimisticServe(
    intent: ShotIntent,
    category: TacticalShotCategory,
    aimTarget: Vec3,
    holdDurationSec: number,
    chargeLevel: number,
    isHoldRelease: boolean,
    nowMs: number,
  ): void {
    this.claimSeq += 1;
    this.serveSeq += 1;
    const matchMode = this.options.matchMode ?? 'singles';
    const oppSide = (-this.localPlayer.side) as 1 | -1;
    const snap = this.latestSnapshot;
    const teamScore = snap ? snap.scores[this.mySlot] : 0;
    const serviceCourt: 'left' | 'right' = snap?.serveBox ?? (teamScore % 2 === 0 ? 'right' : 'left');

    const { targetX, targetZ, serveStyle } = resolveServeTarget({
      category,
      rawAim: aimTarget,
      charge: chargeLevel,
      serviceCourt,
      oppSide,
      matchMode,
    });

    const serveShuttle = createShuttleState({
      position: {
        x: this.localPlayer.position.x + 0.15 * this.localPlayer.side,
        y: 1.04,
        z: this.localPlayer.position.z + 0.34 * oppSide,
      },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.1, z: oppSide },
      time: this.simTime,
    });

    const hitRes = resolveRacketHit({
      player: this.localPlayer,
      shuttle: serveShuttle,
      intent: 'serve',
      shotCategory: category,
      serveStyle,
      isHoldRelease,
      aimTarget: { x: targetX, y: 0, z: targetZ },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec,
      charge: chargeLevel,
      sweetSpotOffset: 0.16,
      reachUsed: 'normal',
      matchMode,
    });

    this.trailPoints.length = 0;
    this.localShuttle = hitRes.shuttle;
    this.lastOurShotTarget = { x: targetX, y: 0, z: targetZ };
    this.audioEvents.push({
      type: 'hit',
      pos: Vec3Math.clone(hitRes.shuttle.position),
      quality: hitRes.quality,
      speedMs: hitRes.launchSpeedMs,
      shotCategory: hitRes.shotCategory,
      contactKey: `on:serve:${this.serveSeq}`,
    });
    this.optimisticHitFeedback = {
      quality: hitRes.quality,
      shotCategory: hitRes.shotCategory,
      launchSpeedMs: hitRes.launchSpeedMs,
      launchSpeedKmh: hitRes.launchSpeedKmh,
      spinRadPerSec: hitRes.spinRadPerSec,
      sweetSpotOffset: hitRes.sweetSpotOffset,
      hitter: this.mySlot,
      hitterSlotId: this.mySlotId,
    };

    const servePacket: OnlineServePacket = {
      serveSeq: this.serveSeq,
      intent,
      shotCategory: category,
      aimTarget: Vec3Math.clone(aimTarget),
      holdDurationSec,
      chargeLevel,
      isHoldRelease,
    };
    this.pendingServe = {
      packet: servePacket,
      lastSentAtMs: nowMs,
      retriesDone: 0,
    };
    this.transport.send({ type: 'SERVE', ...servePacket });
  }

  private tryOptimisticHit(nowMs: number): void {
    const snap = this.latestSnapshot;
    const phase = snap?.phase ?? 'WAITING_FOR_OPPONENT';
    const myTeam = slotToTeam(this.mySlotId);
    const lastHitterTeam = this.optimisticHitFeedback?.hitter ?? snap?.lastHitFeedback?.hitter;
    const swingLockCtx: SwingLockContext = {
      phase,
      isHumanServer: (snap?.activeServerSlot ?? 'playerA1') === this.mySlotId,
      myTeamHitLast: lastHitterTeam === myTeam,
      isShuttleGrounded: this.localShuttle.isGrounded,
    };
    const swingStep = stepSwingState(this.localSwingState, FIXED_DT, swingLockCtx);
    this.localSwingState = swingStep.state;
    if (swingStep.consumedBufferedSwing && this.localSwingState.activePayload) {
      const p = this.localSwingState.activePayload;
      this.localSwingIntent = p.intent;
      this.localSwingCategory = p.category;
      this.localSwingChargeLevel = p.chargeLevel;
      this.localSwingIsHoldRelease = p.isHoldRelease;
      this.localSwingHoldSec = p.holdDurationSec;
      this.localSwingSlice = Vec3Math.clone(p.sliceVelocity);
      this.localPlayer.swingTimer = 0.22;
    }
    if (swingStep.whiffed) {
      this.localPlayer.burstStamina = Math.max(
        0,
        this.localPlayer.burstStamina - SWING_WHIFF_STAMINA_COST,
      );
      this.audioEvents.push({ type: 'whiff', pos: Vec3Math.clone(this.localPlayer.position) });
    }
    if (this.localSwingState.phase !== 'ACTIVE_HIT') {
      return;
    }
    if (lastHitterTeam === myTeam) {
      return;
    }

    const horizDist = Math.hypot(
      this.localShuttle.position.x - this.localPlayer.position.x,
      this.localShuttle.position.z - this.localPlayer.position.z,
    );
    const reachScale = this.activeBalanceConfig.shotBalance.hitReachHorizontalScale;
    const expandedNormal = NORMAL_REACH * reachScale;
    const expandedLunge = LUNGE_REACH * reachScale;
    const expandedDive = DIVE_REACH * reachScale;
    const onMySide = this.localShuttle.position.z * this.localPlayer.side > -0.55;
    const timingErr =
      this.localSwingState.phaseRemainingSec - this.localSwingState.phaseDurationSec * 0.5;
    const contact = computeContactSweetSpotOffset(this.localPlayer, this.localShuttle.position, timingErr);

    if (!onMySide || !contact.reachable || horizDist > expandedDive) {
      return;
    }

    if (horizDist > expandedNormal && horizDist <= expandedLunge && this.localPlayer.action === 'normal') {
      this.localPlayer.action = 'lunge';
      this.localPlayer.recoveryRemaining = 0.18;
      this.localPlayer.recoveryDuration = 0.18;
    } else if (horizDist > expandedLunge && this.localPlayer.action === 'normal') {
      this.localPlayer.action = 'dive';
      this.localPlayer.recoveryRemaining = 0.36;
      this.localPlayer.recoveryDuration = 0.36;
    }

    const matchMode = this.options.matchMode ?? 'singles';
    const tacticalCat = this.localSwingCategory ?? intentToTacticalCategory(this.localSwingIntent);
    const isJumpAirborne = isPlayerJumpAirborne(this.localPlayer);
    const useTouchRandomSmash =
      this.inputDeviceMode === 'TOUCH' &&
      tacticalCat === 'ATTACK' &&
      this.localShuttle.position.y >= this.activeBalanceConfig.shotBalance.smashMinContactHeightM &&
      (isJumpAirborne || Math.abs(this.localPlayer.position.z) > 2.4);
    const forwardZ: 1 | -1 = this.localPlayer.side === 1 ? -1 : 1;
    const chosenAimTarget = useTouchRandomSmash
      ? sampleTouchRandomSmashTarget(forwardZ, matchMode)
      : this.localAimTarget;

    const hitRes = resolveRacketHit({
      player: this.localPlayer,
      shuttle: this.localShuttle,
      intent: this.localSwingIntent,
      shotCategory: this.localSwingCategory,
      isHoldRelease: this.localSwingIsHoldRelease,
      aimTarget: chosenAimTarget,
      sliceVelocity: this.localSwingSlice,
      holdDurationSec: this.localSwingHoldSec,
      charge: this.localSwingChargeLevel,
      sweetSpotOffset: contact.offset,
      localOffsetX: contact.localX,
      localOffsetY: contact.localY,
      reachUsed: contact.reachUsed,
      matchMode,
      inputMode: this.inputDeviceMode,
      autoRandomSmashTarget: useTouchRandomSmash,
      preSampledRandomTarget: useTouchRandomSmash,
    });

    this.trailPoints.length = 0;
    this.localShuttle = hitRes.shuttle;
    this.localSwingState = notifySwingHitConnected(this.localSwingState);
    this.lastOurShotTarget = Vec3Math.clone(chosenAimTarget);
    this.audioEvents.push({
      type: 'hit',
      pos: Vec3Math.clone(hitRes.shuttle.position),
      quality: hitRes.quality,
      speedMs: hitRes.launchSpeedMs,
      shotCategory: hitRes.shotCategory,
      contactKey: `on:opt:${this.claimSeq + 1}`,
    });
    this.optimisticHitFeedback = {
      quality: hitRes.quality,
      shotCategory: hitRes.shotCategory,
      launchSpeedMs: hitRes.launchSpeedMs,
      launchSpeedKmh: hitRes.launchSpeedKmh,
      spinRadPerSec: hitRes.spinRadPerSec,
      sweetSpotOffset: hitRes.sweetSpotOffset,
      hitter: this.mySlot,
      hitterSlotId: this.mySlotId,
    };

    this.claimSeq += 1;
    this.transport.send({
      type: 'HIT_CLAIM',
      claim: {
        tick: this.getEstimatedServerTick(nowMs),
        sequence: this.claimSeq,
        intent: this.localSwingIntent,
        shotCategory: this.localSwingCategory,
        chargeLevel: this.localSwingChargeLevel,
        isHoldRelease: this.localSwingIsHoldRelease,
        autoRandomSmashTarget: useTouchRandomSmash,
        aimTarget: chosenAimTarget,
        sliceVelocity: this.localSwingSlice,
        holdDurationSec: this.localSwingHoldSec,
        clientShuttlePos: Vec3Math.clone(this.localShuttle.position),
        clientPlayerPos: Vec3Math.clone(this.localPlayer.position),
        clientSweetSpotOffset: contact.offset,
      },
    });
  }

  public getHawkEyeOutcome(): HawkEyeChallengeOutcome | null {
    return this.hawkEyeReplay?.outcome ?? null;
  }

  public getHUDState(): OnlineHUDState {
    const snap = this.latestSnapshot;
    const matchMode = this.options.matchMode ?? snap?.matchMode ?? 'singles';
    const activeServerSlot = snap?.activeServerSlot ?? 'playerA1';
    const activeReceiverSlot = snap?.activeReceiverSlot ?? 'playerB1';

    const phase = snap?.phase ?? 'WAITING_FOR_OPPONENT';
    const chargeRatio = this.localPlayer.isHoldingSwing
      ? this.localLiveChargeLevel || Math.min(1, this.localPlayer.holdChargeTime / UNIVERSAL_CHARGE_FULL_SEC)
      : 0;
    let previewContextualShot: ContextualShotDecision | null = null;
    let holdPreviewLabel: string | null = null;
    let holdGoldenRange: [number, number] = [0.85, 0.94];
    let holdChargeZone: ChargeZone = 'controllable';

    if (this.localPlayer.isHoldingSwing && this.localHoldCategory) {
      if (phase === 'SERVE_READY') {
        const sp = resolveServePreview(this.localHoldCategory, chargeRatio);
        holdPreviewLabel = sp.labelZh;
        holdGoldenRange = sp.goldenRange;
        holdChargeZone = sp.chargeZone;
      } else {
        const onMyHalf = this.localShuttle.position.z * this.localPlayer.side > -0.35;
        const estContact: Vec3 =
          phase === 'IN_RALLY' && !this.localShuttle.isGrounded && onMyHalf
            ? this.localShuttle.position
            : { x: this.localPlayer.position.x, y: this.localPlayer.position.y + 1.85, z: this.localPlayer.position.z };
        previewContextualShot = resolveContextualShot(
          this.localHoldCategory,
          this.localPlayer.position,
          estContact,
          this.localAimTarget,
          chargeRatio,
          this.localLiveSlice,
          isPlayerJumpAirborne(this.localPlayer),
        );
        holdPreviewLabel = previewContextualShot.labelZh;
        holdGoldenRange = previewContextualShot.goldenRange;
        holdChargeZone = previewContextualShot.chargeZone;
      }
    }

    return {
      connectionStatus: this.connectionStatus,
      roomCode: this.roomCode,
      mySlot: this.mySlot,
      mySlotId: this.mySlotId,
      matchMode,
      players: this.playersMeta,
      roomError: this.roomError,
      rulePresetId: this.options.presetId,
      lineJudgeMode: this.options.lineJudgeMode,
      debugEdgeEnabled: this.options.debugEdgeEnabled,
      phase: snap?.phase ?? 'WAITING_FOR_OPPONENT',
      server: snap?.server ?? 'playerA',
      activeServerSlot,
      activeReceiverSlot,
      isMyTurnToServe: activeServerSlot === this.mySlotId,
      currentGame: snap?.currentGame ?? 1,
      gamesWon: snap?.gamesWon ?? { playerA: 0, playerB: 0 },
      scores: snap?.scores ?? { playerA: 0, playerB: 0 },
      challengesRemaining: snap?.challengesRemaining ?? { playerA: 2, playerB: 2 },
      sidesSwapped: snap?.sidesSwapped ?? false,
      windZ: snap?.windZ ?? 1.2,
      rallyCount: snap?.rallyCount ?? 0,
      challengeWindowSecRemaining: snap?.challengeWindowSecRemaining ?? 0,
      canMyChallenge: snap
        ? snap.lastPoint
          ? canLocalPlayerChallenge(
              {
                phase: snap.phase,
                lastPoint: snap.lastPoint,
                challengesRemaining: snap.challengesRemaining,
              },
              this.mySlot,
            ) && snap.canChallenge[this.mySlot]
          : snap.canChallenge[this.mySlot]
        : false,
      lineJudgeAnnouncement: snap?.lineJudgeAnnouncement ?? null,
      pointBanner: snap?.pointBanner ?? (this.roomCode ? '等待球員加入房間…' : '連線至伺服器中…'),
      intervalBanner: snap?.intervalBanner ?? null,
      matchWinner: snap?.matchWinner ?? null,
      lastPoint: snap?.lastPoint ?? null,
      lastLineCall: snap?.lastLineCall ?? null,
      hawkEyeReplay: this.hawkEyeReplay ? { ...this.hawkEyeReplay } : null,
      humanBurstStamina: this.localPlayer.burstStamina,
      humanFatigue: this.localPlayer.fatigue,
      splitStepStatus: this.localPlayer.splitStepStatus,
      splitStepBoostMs: Math.round(this.localPlayer.splitStepBoostRemaining * 1000),
      footworkAction: this.localPlayer.action,
      isHoldingSwing: this.localPlayer.isHoldingSwing,
      holdChargeRatio: chargeRatio,
      holdShotCategory: this.localHoldCategory,
      previewContextualShot,
      holdPreviewLabel,
      holdGoldenRange,
      holdChargeZone,
      lastHitFeedback: this.optimisticHitFeedback ?? snap?.lastHitFeedback ?? null,
      shuttleSpeedKmh: Vec3Math.length(this.localShuttle.velocity) * 3.6,
      networkStats: this.transport.getStats(),
      simulatedRttMs: this.transport.getSimulatedLatency(),
      reconciliationCount: this.reconciliationCount,
      rollbackCount: this.rollbackCount,
      opponentDisconnectedSec: this.opponentDisconnectedSec,
      gamepadConnected: this.gamepadConnected,
      assistMode: this.isAssistLocked() ? 'off' : this.assistEngine.getMode(),
      assistLocked: this.isAssistLocked(),
      assistPolicy: this.options.assistPolicy ?? 'open',
      autoSplitEnabled: this.assistEngine.isAutoSplitEnabled(),
      doublesOwnership: this.lastAssistOutput?.doublesOwnership ?? null,
      windEnabled: this.options.windEnabled ?? true,
      hawkEyeEnabled: this.options.hawkEyeEnabled ?? true,
      emptySlotPolicy: this.options.emptySlotPolicy ?? 'wait_human',
      serveSyncing: this.pendingServe !== null,
      serveBox: snap?.serveBox ?? ((snap ? snap.scores[snap.server] : 0) % 2 === 0 ? 'right' : 'left'),
      incomingRematchProposal: this.incomingRematchProposal,
      opponentLeftNotice: this.opponentLeftNotice,
      kickedReason: this.kickedReason,
      aiDifficulty: normalizeAiDifficulty(
        snap?.aiDifficulty ?? this.options.aiDifficulty ?? 'INTERMEDIATE',
      ),
      ...(() => {
        const cd = getSwingCooldownProgress(this.localSwingState);
        const phase = snap?.phase ?? 'WAITING_FOR_OPPONENT';
        const myTeam = slotToTeam(this.mySlotId);
        const lastHitter = this.optimisticHitFeedback?.hitter ?? snap?.lastHitFeedback?.hitter;
        return {
          swingCooldownRatio: cd.remainingRatio,
          swingIsWhiff: cd.isWhiff,
          swingLocked: isSwingLocked({
            phase,
            isHumanServer: activeServerSlot === this.mySlotId,
            myTeamHitLast: lastHitter === myTeam,
            isShuttleGrounded: this.localShuttle.isGrounded,
          }),
        };
      })(),
    };
  }

  public dispose(): void {
    this.unsubMsg();
    this.unsubStatus();
    this.transport.close();
  }
}
