import {
  DEFAULT_GAME_BALANCE_CONFIG,
  cloneGameBalanceConfig,
  slotToTeam,
  validateGameBalanceConfig,
  type CompetitorId,
  type GameBalanceConfig,
  type PlayerSlotId,
  type RoomRuleOptions,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { GameRoom } from './gameRoom.js';

export interface ClientConnectionHandle {
  id: string;
  send: (msg: ServerMessage) => void;
}

export interface RoomMembership {
  room: GameRoom;
  slot: CompetitorId;
  slotId: PlayerSlotId;
}

const DEFAULT_OPTIONS: RoomRuleOptions = {
  presetId: 'BWF_21',
  lineJudgeMode: 'realistic',
  debugEdgeEnabled: false,
  matchMode: 'singles',
  aiDifficulty: 'INTERMEDIATE',
  windEnabled: true,
  hawkEyeEnabled: true,
  emptySlotPolicy: 'wait_human',
};

function generateRoomCode(existing: Set<string>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!existing.has(code)) {
      return code;
    }
  }
  return `${Date.now()}`.slice(-6);
}

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly roomSockets = new Map<string, Partial<Record<PlayerSlotId, ClientConnectionHandle>>>();
  private readonly clientMembership = new Map<string, RoomMembership>();
  private balanceConfig: GameBalanceConfig;

  constructor(balanceConfig: GameBalanceConfig = DEFAULT_GAME_BALANCE_CONFIG) {
    this.balanceConfig = validateGameBalanceConfig(balanceConfig).config;
  }

  public getBalanceConfig(): GameBalanceConfig {
    return this.balanceConfig;
  }

  public setBalanceConfig(next: GameBalanceConfig): GameBalanceConfig {
    this.balanceConfig = validateGameBalanceConfig(next).config;
    return this.balanceConfig;
  }

  public getRoom(roomCode: string): GameRoom | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public getMembership(clientId: string): RoomMembership | undefined {
    return this.clientMembership.get(clientId);
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getConnectedPlayerCount(): number {
    return this.clientMembership.size;
  }

  public createRoom(
    client: ClientConnectionHandle,
    playerName: string,
    options: RoomRuleOptions = DEFAULT_OPTIONS,
  ): { roomCode: string; slot: CompetitorId; slotId: PlayerSlotId; reconnectToken: string } {
    this.detachClient(client.id);

    const code = generateRoomCode(new Set(this.rooms.keys()));
    const sockets: Partial<Record<PlayerSlotId, ClientConnectionHandle>> = {};
    this.roomSockets.set(code, sockets);

    const room = new GameRoom(
      code,
      options,
      {
        sendToSlot: (slotId, msg) => {
          sockets[slotId]?.send(msg);
        },
        broadcast: (msg) => {
          sockets.playerA1?.send(msg);
          sockets.playerA2?.send(msg);
          sockets.playerB1?.send(msg);
          sockets.playerB2?.send(msg);
        },
      },
      this.balanceConfig,
    );
    this.rooms.set(code, room);

    const joinRes = room.addOrReconnectPlayer(playerName);
    if (!joinRes.ok) {
      throw new Error(joinRes.reason);
    }
    sockets[joinRes.slotId] = client;
    this.clientMembership.set(client.id, { room, slot: joinRes.slot, slotId: joinRes.slotId });

    client.send({
      type: 'ROOM_JOINED',
      roomCode: code,
      slot: joinRes.slot,
      slotId: joinRes.slotId,
      reconnectToken: joinRes.token,
      options: room.options,
      players: room.getPlayersMeta(),
      balanceConfig: cloneGameBalanceConfig(room.getBalanceConfig()),
    });
    room.emitSnapshot();

    return {
      roomCode: code,
      slot: joinRes.slot,
      slotId: joinRes.slotId,
      reconnectToken: joinRes.token,
    };
  }

  public joinRoom(
    client: ClientConnectionHandle,
    rawCode: string,
    playerName: string,
    reconnectToken?: string,
  ): boolean {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      client.send({ type: 'ROOM_ERROR', message: `找不到房間代碼：${code}` });
      return false;
    }

    this.detachClient(client.id);
    const sockets = this.roomSockets.get(code)!;
    const res = room.addOrReconnectPlayer(playerName, reconnectToken);
    if (!res.ok) {
      client.send({ type: 'ROOM_ERROR', message: res.reason });
      return false;
    }

    sockets[res.slotId] = client;
    this.clientMembership.set(client.id, { room, slot: res.slot, slotId: res.slotId });

    client.send({
      type: 'ROOM_JOINED',
      roomCode: code,
      slot: res.slot,
      slotId: res.slotId,
      reconnectToken: res.token,
      options: room.options,
      players: room.getPlayersMeta(),
      balanceConfig: cloneGameBalanceConfig(room.getBalanceConfig()),
    });
    room.emitSnapshot();
    return true;
  }

  public quickMatch(
    client: ClientConnectionHandle,
    playerName: string,
    options: RoomRuleOptions = DEFAULT_OPTIONS,
  ): void {
    const targetMode = options.matchMode ?? 'singles';
    for (const [code, room] of this.rooms.entries()) {
      if (
        !room.isFull() &&
        room.matchMode === targetMode &&
        room.getPhase() === 'WAITING_FOR_OPPONENT'
      ) {
        this.joinRoom(client, code, playerName);
        return;
      }
    }
    this.createRoom(client, playerName, options);
  }

  public detachClient(clientId: string, intentionalLeave = false): void {
    const membership = this.clientMembership.get(clientId);
    if (!membership) {
      return;
    }
    const { room, slotId } = membership;
    this.clientMembership.delete(clientId);

    const sockets = this.roomSockets.get(room.roomCode);
    if (sockets && sockets[slotId]?.id === clientId) {
      delete sockets[slotId];
    }
    if (intentionalLeave) {
      room.leavePlayer(slotId);
    } else {
      room.disconnectPlayer(slotId);
    }

    // Free room memory immediately when zero connected human clients remain
    if (!sockets || Object.keys(sockets).length === 0) {
      this.rooms.delete(room.roomCode);
      this.roomSockets.delete(room.roomCode);
    }
  }

  public swapClientSeat(clientId: string, targetSlotId?: PlayerSlotId): void {
    const membership = this.clientMembership.get(clientId);
    if (!membership) return;
    const { room, slotId } = membership;
    const sockets = this.roomSockets.get(room.roomCode);
    if (!sockets) return;

    const handle = sockets[slotId];
    const res = room.swapSeat(slotId, targetSlotId);
    if (!res.ok) {
      handle?.send({ type: 'ROOM_ERROR', message: res.reason });
      return;
    }

    delete sockets[res.oldSlotId];
    if (handle) {
      sockets[res.newSlotId] = handle;
      this.clientMembership.set(clientId, {
        room,
        slot: slotToTeam(res.newSlotId),
        slotId: res.newSlotId,
      });
      handle.send({
        type: 'ROOM_JOINED',
        roomCode: room.roomCode,
        slot: slotToTeam(res.newSlotId),
        slotId: res.newSlotId,
        reconnectToken: room.getPlayersMeta().find((p) => p.slotId === res.newSlotId)
          ? room.getSlotToken(res.newSlotId)
          : '',
        options: room.options,
        players: room.getPlayersMeta(),
        balanceConfig: cloneGameBalanceConfig(room.getBalanceConfig()),
      });
    }
  }

  public kickClient(requesterId: string, targetSlotId: PlayerSlotId): void {
    const membership = this.clientMembership.get(requesterId);
    if (!membership) return;
    const { room, slotId } = membership;
    const sockets = this.roomSockets.get(room.roomCode);
    const res = room.kickPlayer(slotId, targetSlotId);
    if (!res.ok) {
      sockets?.[slotId]?.send({ type: 'ROOM_ERROR', message: res.reason });
      return;
    }
    const kickedSocket = sockets?.[targetSlotId];
    if (kickedSocket) {
      kickedSocket.send({ type: 'KICKED', reason: '房主已將你移出房間' });
      this.clientMembership.delete(kickedSocket.id);
      if (sockets) delete sockets[targetSlotId];
    }
  }

  public tickAll(deltaSec: number): void {
    for (const [code, room] of this.rooms.entries()) {
      room.advance(deltaSec);
      if (room.isEmptyAndExpired()) {
        this.rooms.delete(code);
        this.roomSockets.delete(code);
      }
    }
  }
}
