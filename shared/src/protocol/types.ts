import type { AiDifficulty, GameBalanceConfig } from '../config/gameBalanceConfig.js';
import type {
  FootworkAction,
  HitQuality,
  ShotCategory,
  ShotIntent,
  SplitStepStatus,
  TacticalShotCategory,
} from '../physics/index.js';
import type { CourtSide, MatchMode } from '../rules/courtGeometry.js';
import type {
  HawkEyeChallengeOutcome,
  LineJudgeCallResult,
  PointEligibilityEvent,
} from '../rules/hawkEye.js';
import type { LineJudgeMode, RulePresetId } from '../rules/matchRuleConfig.js';
import type { CompetitorId, PlayerSlotId } from '../rules/matchStateMachine.js';

export type AntiCheatViolationCode =
  | 'INVALID_PAYLOAD'
  | 'TELEPORT_REJECTED'
  | 'SPEED_HACK_REJECTED'
  | 'INVALID_CHARGE'
  | 'OUT_OF_REACH_HIT'
  | 'DOUBLE_HIT_REJECTED'
  | 'UNAUTHORIZED_ACTION'
  | 'INVALID_CHALLENGE'
  | 'UNAUTHORIZED_DEBUG'
  | 'RATE_LIMITED';

export interface Vec3DTO {
  x: number;
  y: number;
  z: number;
}

export interface ShuttleSnapshot {
  tick: number;
  position: Vec3DTO;
  velocity: Vec3DTO;
  noseAxis: Vec3DTO;
  angularVelocity: Vec3DTO;
  isGrounded: boolean;
}

export interface ClientInputPacket {
  tick: number;
  sequence: number;
  moveX: number;
  moveZ: number;
  splitStepPressed: boolean;
  lungeOrDivePressed: boolean;
  jumpPressed: boolean;
  aimTarget: Vec3DTO;
}

export interface RacketPoseDTO {
  position: Vec3DTO;
  normal: Vec3DTO;
  velocity: Vec3DTO;
  sliceTangentialVelocity: Vec3DTO;
}

export interface HitClaimPacket {
  tick: number;
  playerId: string;
  inputVector: Vec3DTO;
  racketPose: RacketPoseDTO;
  clientShuttleState: ShuttleSnapshot;
}

export interface PlayerSnapshot {
  playerId: string;
  position: Vec3DTO;
  velocity: Vec3DTO;
  stamina: number;
  fatigue: number;
  recoveryFrames: number;
  lastAckSequence: number;
}

export interface ServerStateSnapshot {
  tick: number;
  serverTimeMs: number;
  shuttle: ShuttleSnapshot;
  players: PlayerSnapshot[];
}

export interface NetworkStats {
  pingMs: number;
  jitterMs: number;
  packetLossRate: number;
}

// ============================================================================
// M4 Authoritative Room Server & Low-Latency Netcode Wire Protocol
// ============================================================================

export type FootworkAssistMode = 'off' | 'standard' | 'assisted';
export type RoomAssistPolicy = 'open' | 'manual_only';

export interface RoomRuleOptions {
  presetId: RulePresetId;
  lineJudgeMode: LineJudgeMode;
  debugEdgeEnabled: boolean;
  matchMode?: MatchMode;
  assistPolicy?: RoomAssistPolicy;
  egregiousErrorRate?: number;
  aiDifficulty?: AiDifficulty;
}

export interface RoomPlayerMeta {
  slot: CompetitorId;
  slotId?: PlayerSlotId;
  playerName: string;
  connected: boolean;
  isBot?: boolean;
}

export interface OnlineInputPacket {
  tick: number;
  sequence: number;
  moveX: number;
  moveZ: number;
  splitStepPressed: boolean;
  splitStepPower?: number;
  lungePressed: boolean;
  divePressed: boolean;
  jumpPressed: boolean;
  isHoldingSwing: boolean;
  holdDurationSec: number;
  holdShotCategory?: TacticalShotCategory | null;
  chargeLevel?: number;
  clientPos?: Vec3DTO;
  aimTarget: Vec3DTO;
}

export interface OnlineHitClaimPacket {
  tick: number;
  sequence: number;
  intent: ShotIntent;
  shotCategory?: TacticalShotCategory;
  chargeLevel?: number;
  isHoldRelease?: boolean;
  aimTarget: Vec3DTO;
  sliceVelocity: Vec3DTO;
  holdDurationSec: number;
  clientShuttlePos: Vec3DTO;
  clientPlayerPos: Vec3DTO;
  clientSweetSpotOffset: number;
}

export interface OnlineHitFeedback {
  quality: HitQuality;
  shotCategory: ShotCategory;
  launchSpeedMs: number;
  launchSpeedKmh: number;
  spinRadPerSec: number;
  sweetSpotOffset: number;
  hitter: CompetitorId;
  hitterSlotId?: PlayerSlotId;
}

export interface OnlinePlayerStateDTO {
  slot: CompetitorId;
  slotId?: PlayerSlotId;
  side: CourtSide;
  position: Vec3DTO;
  velocity: Vec3DTO;
  burstStamina: number;
  fatigue: number;
  action: FootworkAction;
  splitStepStatus: SplitStepStatus;
  splitStepBoostRemaining: number;
  recoveryRemaining: number;
  recoveryDuration: number;
  isAirborne: boolean;
  isHoldingSwing: boolean;
  holdChargeTime: number;
  swingTimer: number;
  lastAckSequence: number;
}

export type OnlineMatchPhase =
  | 'WAITING_FOR_OPPONENT'
  | 'SERVE_READY'
  | 'IN_RALLY'
  | 'POINT_SCORED'
  | 'CHALLENGE_WINDOW'
  | 'HAWKEYE_REPLAY'
  | 'INTERVAL'
  | 'MATCH_OVER';

export interface OnlineStateSnapshot {
  tick: number;
  serverTimeMs: number;
  phase: OnlineMatchPhase;
  matchMode?: MatchMode;
  shuttle: ShuttleSnapshot;
  axialSpinAngle: number;
  players: Record<CompetitorId, OnlinePlayerStateDTO>;
  roster?: Partial<Record<PlayerSlotId, OnlinePlayerStateDTO>>;
  currentGame: number;
  gamesWon: Record<CompetitorId, number>;
  scores: Record<CompetitorId, number>;
  server: CompetitorId;
  activeServerSlot?: PlayerSlotId;
  activeReceiverSlot?: PlayerSlotId;
  sidesSwapped: boolean;
  windZ: number;
  challengesRemaining: Record<CompetitorId, number>;
  rallyCount: number;
  challengeWindowSecRemaining: number;
  canChallenge: Record<CompetitorId, boolean>;
  lineJudgeAnnouncement: string | null;
  pointBanner: string | null;
  intervalBanner: string | null;
  matchWinner: CompetitorId | null;
  lastPoint?: PointEligibilityEvent | null;
  lastLineCall: LineJudgeCallResult | null;
  lastHitFeedback: OnlineHitFeedback | null;
  aiDifficulty?: AiDifficulty;
}

export type ClientMessage =
  | { type: 'CREATE_ROOM'; playerName: string; options: RoomRuleOptions }
  | { type: 'JOIN_ROOM'; roomCode: string; playerName: string; reconnectToken?: string }
  | { type: 'QUICK_MATCH'; playerName: string; options?: RoomRuleOptions }
  | { type: 'INPUT'; packet: OnlineInputPacket }
  | { type: 'HIT_CLAIM'; claim: OnlineHitClaimPacket }
  | { type: 'REQUEST_CHALLENGE' }
  | { type: 'SKIP_WAIT' }
  | { type: 'DEBUG_EDGE_SHOT' }
  | { type: 'FILL_BOTS_AND_START' }
  | { type: 'REMATCH' }
  | { type: 'PING'; clientTimeMs: number };

export type ServerMessage =
  | {
      type: 'ROOM_JOINED';
      roomCode: string;
      slot: CompetitorId;
      slotId?: PlayerSlotId;
      reconnectToken: string;
      options: RoomRuleOptions;
      players: RoomPlayerMeta[];
      balanceConfig?: GameBalanceConfig;
    }
  | { type: 'ROOM_ERROR'; message: string; code?: AntiCheatViolationCode }
  | { type: 'ROOM_PLAYERS_UPDATED'; players: RoomPlayerMeta[] }
  | { type: 'STATE_SNAPSHOT'; snapshot: OnlineStateSnapshot }
  | {
      type: 'HIT_CONFIRMED';
      claimSequence: number;
      hitter: CompetitorId;
      hitterSlotId?: PlayerSlotId;
      accepted: boolean;
      corrected: boolean;
      reason?: string;
      code?: AntiCheatViolationCode;
      feedback?: OnlineHitFeedback;
      shuttle: ShuttleSnapshot;
      tick: number;
    }
  | {
      type: 'HAWKEYE_BROADCAST';
      outcome: HawkEyeChallengeOutcome;
      snapshot: OnlineStateSnapshot;
    }
  | { type: 'PLAYER_DISCONNECTED'; slot: CompetitorId; slotId?: PlayerSlotId; graceSeconds: number }
  | { type: 'PLAYER_RECONNECTED'; slot: CompetitorId; slotId?: PlayerSlotId }
  | { type: 'PONG'; clientTimeMs: number; serverTimeMs: number; serverTick: number };
