import type {
  AntiCheatViolationCode,
  ClientMessage,
  OnlineHitClaimPacket,
  OnlineInputPacket,
  PlayerSlotId,
  Vec3,
  Vec3DTO,
} from '@aeroshuttle/shared';

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024;
const COORD_ABS_LIMIT = 100;
const VEL_ABS_LIMIT = 200;

export interface AntiCheatLogEntry {
  tick: number;
  slotId: PlayerSlotId | 'connection';
  code: AntiCheatViolationCode;
  reason: string;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isValidVec3DTO(v: unknown, maxAbs = COORD_ABS_LIMIT): v is Vec3DTO {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    isFiniteNum(o.x) &&
    isFiniteNum(o.y) &&
    isFiniteNum(o.z) &&
    Math.abs(o.x) <= maxAbs &&
    Math.abs(o.y) <= maxAbs &&
    Math.abs(o.z) <= maxAbs
  );
}

const VALID_INTENTS = new Set(['attack', 'control', 'defense', 'serve', 'net_shot']);
const VALID_CATEGORIES = new Set(['ATTACK', 'CLEAR_LIFT', 'TRANSITION_NET']);
const VALID_PRESETS = new Set(['BWF_21', 'BWF_15', 'BWF_11_BO3', 'BWF_11_SINGLE']);
const VALID_JUDGES = new Set(['realistic', 'exact']);
const VALID_MATCH_MODES = new Set(['singles', 'doubles']);
const VALID_ASSIST_POLICIES = new Set(['open', 'manual_only']);
const VALID_EMPTY_SLOT_POLICIES = new Set(['wait_human', 'fill_ai']);
const VALID_AI_DIFFICULTIES = new Set(['NOVICE', 'INTERMEDIATE', 'PRO', 'MASTER']);
const VALID_SLOTS = new Set(['playerA1', 'playerA2', 'playerB1', 'playerB2']);

function isValidRoomOptions(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  if (!VALID_PRESETS.has(String(o.presetId)) || !VALID_JUDGES.has(String(o.lineJudgeMode))) {
    return false;
  }
  if (typeof o.debugEdgeEnabled !== 'boolean') return false;
  if (o.matchMode !== undefined && !VALID_MATCH_MODES.has(String(o.matchMode))) return false;
  if (o.assistPolicy !== undefined && !VALID_ASSIST_POLICIES.has(String(o.assistPolicy))) return false;
  if (o.egregiousErrorRate !== undefined && !isFiniteNum(o.egregiousErrorRate)) return false;
  if (o.windEnabled !== undefined && typeof o.windEnabled !== 'boolean') return false;
  if (o.hawkEyeEnabled !== undefined && typeof o.hawkEyeEnabled !== 'boolean') return false;
  if (o.emptySlotPolicy !== undefined && !VALID_EMPTY_SLOT_POLICIES.has(String(o.emptySlotPolicy))) return false;
  if (o.aiDifficulty !== undefined && !VALID_AI_DIFFICULTIES.has(String(o.aiDifficulty))) return false;
  return true;
}

function isValidPartialRoomOptions(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  if (o.presetId !== undefined && !VALID_PRESETS.has(String(o.presetId))) return false;
  if (o.lineJudgeMode !== undefined && !VALID_JUDGES.has(String(o.lineJudgeMode))) return false;
  if (o.debugEdgeEnabled !== undefined && typeof o.debugEdgeEnabled !== 'boolean') return false;
  if (o.matchMode !== undefined && !VALID_MATCH_MODES.has(String(o.matchMode))) return false;
  if (o.assistPolicy !== undefined && !VALID_ASSIST_POLICIES.has(String(o.assistPolicy))) return false;
  if (o.egregiousErrorRate !== undefined && !isFiniteNum(o.egregiousErrorRate)) return false;
  if (o.windEnabled !== undefined && typeof o.windEnabled !== 'boolean') return false;
  if (o.hawkEyeEnabled !== undefined && typeof o.hawkEyeEnabled !== 'boolean') return false;
  if (o.emptySlotPolicy !== undefined && !VALID_EMPTY_SLOT_POLICIES.has(String(o.emptySlotPolicy))) return false;
  if (o.aiDifficulty !== undefined && !VALID_AI_DIFFICULTIES.has(String(o.aiDifficulty))) return false;
  return true;
}

function isValidServePayload(m: Record<string, unknown>): boolean {
  if (!isFiniteNum(m.serveSeq) || m.serveSeq < 0) return false;
  if (m.intent !== undefined && !VALID_INTENTS.has(String(m.intent))) return false;
  if (m.shotCategory !== undefined && !VALID_CATEGORIES.has(String(m.shotCategory))) return false;
  if (m.aimTarget !== undefined && !isValidVec3DTO(m.aimTarget)) return false;
  if (m.holdDurationSec !== undefined && (!isFiniteNum(m.holdDurationSec) || m.holdDurationSec < 0 || m.holdDurationSec > 15)) {
    return false;
  }
  if (m.chargeLevel !== undefined && (!isFiniteNum(m.chargeLevel) || m.chargeLevel < 0 || m.chargeLevel > 1)) {
    return false;
  }
  if (m.isHoldRelease !== undefined && typeof m.isHoldRelease !== 'boolean') return false;
  return true;
}

export function validateInputPacketShape(pkt: unknown): pkt is OnlineInputPacket {
  if (!pkt || typeof pkt !== 'object') return false;
  const p = pkt as Record<string, unknown>;
  if (!isFiniteNum(p.tick) || p.tick < -120 || !isFiniteNum(p.sequence) || p.sequence < 0) return false;
  if (!isFiniteNum(p.moveX) || !isFiniteNum(p.moveZ)) return false;
  if (
    typeof p.splitStepPressed !== 'boolean' ||
    typeof p.lungePressed !== 'boolean' ||
    typeof p.divePressed !== 'boolean' ||
    typeof p.jumpPressed !== 'boolean' ||
    typeof p.isHoldingSwing !== 'boolean'
  ) {
    return false;
  }
  if (!isFiniteNum(p.holdDurationSec) || p.holdDurationSec < 0 || p.holdDurationSec > 30) return false;
  if (p.splitStepPower !== undefined && !isFiniteNum(p.splitStepPower)) return false;
  if (p.chargeLevel !== undefined && !isFiniteNum(p.chargeLevel)) return false;
  if (
    p.holdShotCategory !== undefined &&
    p.holdShotCategory !== null &&
    !VALID_CATEGORIES.has(String(p.holdShotCategory))
  ) {
    return false;
  }
  if (p.clientPos !== undefined && !isValidVec3DTO(p.clientPos)) return false;
  if (!isValidVec3DTO(p.aimTarget)) return false;
  return true;
}

export function validateHitClaimShape(raw: unknown): raw is OnlineHitClaimPacket {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Record<string, unknown>;
  if (!isFiniteNum(c.tick) || c.tick < -120 || !isFiniteNum(c.sequence) || c.sequence < 0) return false;
  if (c.serveSeq !== undefined && (!isFiniteNum(c.serveSeq) || c.serveSeq < 0)) return false;
  if (!VALID_INTENTS.has(String(c.intent))) return false;
  if (c.shotCategory !== undefined && !VALID_CATEGORIES.has(String(c.shotCategory))) return false;
  if (c.chargeLevel !== undefined && !isFiniteNum(c.chargeLevel)) return false;
  if (c.isHoldRelease !== undefined && typeof c.isHoldRelease !== 'boolean') return false;
  if (c.autoRandomSmashTarget !== undefined && typeof c.autoRandomSmashTarget !== 'boolean') return false;
  if (!isValidVec3DTO(c.aimTarget)) return false;
  if (!isValidVec3DTO(c.sliceVelocity, VEL_ABS_LIMIT)) return false;
  if (!isValidVec3DTO(c.clientShuttlePos)) return false;
  if (!isValidVec3DTO(c.clientPlayerPos)) return false;
  if (!isFiniteNum(c.holdDurationSec) || !isFiniteNum(c.clientSweetSpotOffset)) return false;
  return true;
}

/**
 * Layer 1 Zero-Trust check: byte size, JSON parsing, strict message schema & finite numeric bounds.
 */
export function validateRawPayload(
  raw: string,
):
  | { ok: true; msg: ClientMessage }
  | { ok: false; code: 'INVALID_PAYLOAD'; reason: string } {
  if (raw.length > MAX_WS_PAYLOAD_BYTES) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      reason: `封包大小超出上限 (${raw.length} > ${MAX_WS_PAYLOAD_BYTES} bytes)`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: 'INVALID_PAYLOAD', reason: '無效的 JSON 封包格式' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, code: 'INVALID_PAYLOAD', reason: '封包主體須為 JSON 物件' };
  }
  const m = parsed as Record<string, unknown>;
  const t = m.type;

  switch (t) {
    case 'PING':
      if (!isFiniteNum(m.clientTimeMs)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'PING clientTimeMs 非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'CREATE_ROOM':
      if (typeof m.playerName !== 'string' || m.playerName.length > 48 || !isValidRoomOptions(m.options)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'CREATE_ROOM 參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'JOIN_ROOM':
      if (
        typeof m.roomCode !== 'string' ||
        m.roomCode.length > 16 ||
        typeof m.playerName !== 'string' ||
        m.playerName.length > 48
      ) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'JOIN_ROOM 參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'QUICK_MATCH':
      if (
        typeof m.playerName !== 'string' ||
        m.playerName.length > 48 ||
        (m.options !== undefined && !isValidRoomOptions(m.options))
      ) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'QUICK_MATCH 參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'INPUT':
      if (!validateInputPacketShape(m.packet)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'INPUT 封包數值或座標含非法/越界值' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'HIT_CLAIM':
      if (!validateHitClaimShape(m.claim)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'HIT_CLAIM 封包結構或座標非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'SERVE':
      if (!isValidServePayload(m)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'SERVE 封包參數或序號非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'UPDATE_ROOM_SETTINGS':
      if (!isValidPartialRoomOptions(m.options)) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'UPDATE_ROOM_SETTINGS 房規參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'SWAP_SEAT':
      if (m.targetSlotId !== undefined && !VALID_SLOTS.has(String(m.targetSlotId))) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'SWAP_SEAT 目標座位非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'TOGGLE_READY':
      if (m.ready !== undefined && typeof m.ready !== 'boolean') {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'TOGGLE_READY 參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'KICK_PLAYER':
      if (!VALID_SLOTS.has(String(m.targetSlotId))) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'KICK_PLAYER 目標座位非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'RESPOND_REMATCH':
      if (typeof m.accept !== 'boolean') {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'RESPOND_REMATCH 參數非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'REPORT_PING':
      if (!isFiniteNum(m.pingMs) || m.pingMs < 0 || m.pingMs > 30000) {
        return { ok: false, code: 'INVALID_PAYLOAD', reason: 'REPORT_PING 數值非法' };
      }
      return { ok: true, msg: parsed as ClientMessage };
    case 'CLIENT_SCENE_READY':
    case 'REQUEST_RESYNC':
    case 'PROPOSE_REMATCH':
    case 'LEAVE_ROOM':
    case 'REQUEST_CHALLENGE':
    case 'SKIP_WAIT':
    case 'DEBUG_EDGE_SHOT':
    case 'FILL_BOTS_AND_START':
    case 'REMATCH':
      return { ok: true, msg: parsed as ClientMessage };
    default:
      return { ok: false, code: 'INVALID_PAYLOAD', reason: `未知封包指令: ${String(t)}` };
  }
}

/**
 * Layer 2 Anti-Teleport & Anti-Speedhack envelope validation.
 */
export function validateMovementInput(
  packet: OnlineInputPacket,
  authoritativePos: Vec3,
  dtSinceLastSec = 0.05,
):
  | { ok: true }
  | { ok: false; code: 'INVALID_PAYLOAD' | 'SPEED_HACK_REJECTED' | 'TELEPORT_REJECTED'; reason: string } {
  if (!validateInputPacketShape(packet)) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      reason: '移動輸入含 NaN / Infinity 或越界座標',
    };
  }

  const mag = Math.hypot(packet.moveX, packet.moveZ);
  if (Math.abs(packet.moveX) > 1.05 || Math.abs(packet.moveZ) > 1.05 || mag > 1.45) {
    return {
      ok: false,
      code: 'SPEED_HACK_REJECTED',
      reason: `非法移動輸入向量 (${packet.moveX.toFixed(2)}, ${packet.moveZ.toFixed(2)}, |v|=${mag.toFixed(2)})`,
    };
  }

  if (packet.clientPos) {
    const dx = packet.clientPos.x - authoritativePos.x;
    const dz = packet.clientPos.z - authoritativePos.z;
    const drift = Math.hypot(dx, dz);
    // Max legal displacement envelope: Sprint/Split/Lunge speed (~12.5 m/s) * dt + jitter/reconcile cushion (1.45 m)
    const maxAllowedDrift = Math.max(1.5, 12.5 * Math.max(0.016, Math.min(0.5, dtSinceLastSec)) + 1.45);
    if (drift > maxAllowedDrift) {
      return {
        ok: false,
        code: 'TELEPORT_REJECTED',
        reason: `瞬移偵測：位移偏差 ${drift.toFixed(2)} m 超過合法包絡線 (${maxAllowedDrift.toFixed(2)} m)`,
      };
    }
  }

  return { ok: true };
}

/**
 * Layer 5 Dual Token-Bucket Rate Limiter per client connection.
 */
export class ConnectionRateLimiter {
  private inputTokens: number;
  private controlTokens: number;
  private readonly inputRate = 120;
  private readonly inputBurst = 120;
  private readonly controlRate = 15;
  private readonly controlBurst = 15;
  private lastRefillMs: number;
  private violationCount = 0;

  constructor(nowMs: number = Date.now()) {
    this.inputTokens = this.inputBurst;
    this.controlTokens = this.controlBurst;
    this.lastRefillMs = nowMs;
  }

  public consume(
    msgType: ClientMessage['type'],
    nowMs: number = Date.now(),
  ): { allowed: boolean; violationCount: number; shouldDisconnect: boolean } {
    const dtSec = Math.max(0, (nowMs - this.lastRefillMs) / 1000);
    if (dtSec > 0) {
      this.inputTokens = Math.min(this.inputBurst, this.inputTokens + dtSec * this.inputRate);
      this.controlTokens = Math.min(this.controlBurst, this.controlTokens + dtSec * this.controlRate);
      this.lastRefillMs = nowMs;
    }

    const isHighFreq =
      msgType === 'INPUT' ||
      msgType === 'PING' ||
      msgType === 'REPORT_PING' ||
      msgType === 'SERVE' ||
      msgType === 'CLIENT_SCENE_READY';
    if (isHighFreq) {
      if (this.inputTokens >= 1) {
        this.inputTokens -= 1;
        return { allowed: true, violationCount: this.violationCount, shouldDisconnect: false };
      }
    } else if (this.controlTokens >= 1) {
      this.controlTokens -= 1;
      return { allowed: true, violationCount: this.violationCount, shouldDisconnect: false };
    }

    this.violationCount += 1;
    return {
      allowed: false,
      violationCount: this.violationCount,
      shouldDisconnect: this.violationCount >= 10,
    };
  }
}
