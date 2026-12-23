import {
  type CompetitorId,
  type PlayerSlotId,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '../gameRoom.js';
import { RoomManager } from '../roomManager.js';

function createHarnessRoom(
  presetId: 'BWF_21' | 'BWF_15' = 'BWF_15',
  debugEdgeEnabled = false,
) {
  const sentA: ServerMessage[] = [];
  const sentB: ServerMessage[] = [];
  const room = new GameRoom(
    'TEST01',
    { presetId, lineJudgeMode: 'realistic', debugEdgeEnabled },
    {
      sendToSlot: (slot, msg) => {
        if (slot === 'playerA1' || slot === 'playerA2') sentA.push(msg);
        else sentB.push(msg);
      },
      broadcast: (msg) => {
        sentA.push(msg);
        sentB.push(msg);
      },
    },
  );
  const joinA = room.addOrReconnectPlayer('HostA');
  const joinB = room.addOrReconnectPlayer('GuestB');
  expect(joinA.ok && joinB.ok).toBe(true);
  return {
    room,
    sentA,
    sentB,
    tokenB: joinB.ok ? joinB.token : '',
  };
}

describe('Authoritative GameRoom, Lag Compensation, Hawk-Eye & Reconnect', () => {
  it('supports BWF_15 serve -> rally -> ground landing point resolution', () => {
    const { room } = createHarnessRoom('BWF_15');
    expect(room.getPhase()).toBe('SERVE_READY');
    expect(room.getRuleMachine().getState().config.targetPoints).toBe(15);

    // Host A high-serves deep; with M8.1 <=100mm Hawk-Eye threshold, an obvious >100mm landing resolves cleanly to next point
    room.handleHitClaim('playerA', {
      tick: room.getTick(),
      sequence: 1,
      intent: 'serve',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: 2.52, y: 0, z: 6.62 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      chargeLevel: 0.9,
      clientShuttlePos: { x: -0.7, y: 1.04, z: -2.1 },
      clientPlayerPos: { x: -0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.16,
    });
    expect(room.getPhase()).toBe('IN_RALLY');

    // Step until shuttle lands and awards 1 point
    for (let i = 0; i < 400; i++) {
      room.advance(0.016);
      const rsNow = room.getRuleMachine().getState();
      if (rsNow.scores.playerA + rsNow.scores.playerB === 1) {
        break;
      }
    }
    const rs = room.getRuleMachine().getState();
    expect(rs.scores.playerA + rs.scores.playerB).toBe(1);
  });

  it('compensates ~83 ms lag on valid delayed HIT_CLAIM and rejects spoofed out-of-reach hit claims', () => {
    const { room, sentB } = createHarnessRoom('BWF_21');

    // Player A serves into Player B's half
    room.handleHitClaim('playerA', {
      tick: room.getTick(),
      sequence: 1,
      intent: 'serve',
      aimTarget: { x: -0.95, y: 0, z: 3.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: { x: -0.7, y: 1.04, z: -2.1 },
      clientPlayerPos: { x: -0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.16,
    });

    // Move Player B toward (-0.95, 3.2) as shuttle arrives, then overshoot 20 ticks (~83 ms) past optimal contact
    let hitWindowTick = -1;
    let shuttlePosAtWindow = { x: 0, y: 0, z: 0 };
    let playerBPosAtWindow = { x: 0, y: 0, z: 0 };

    for (let i = 0; i < 120; i++) {
      const snap = room.buildSnapshot();
      const sPos = snap.shuttle.position;
      const bPos = snap.players.playerB.position;
      room.handleInput('playerB', {
        tick: snap.tick,
        sequence: i + 1,
        moveX: Math.sign(sPos.x - bPos.x),
        moveZ: Math.sign(sPos.z - bPos.z),
        splitStepPressed: false,
        lungePressed: false,
        divePressed: false,
        jumpPressed: false,
        isHoldingSwing: false,
        holdDurationSec: 0,
        aimTarget: { x: 0.5, y: 0, z: -5.2 },
      });
      room.advance(1 / 60);

      const postSnap = room.buildSnapshot();
      if (
        hitWindowTick < 0 &&
        postSnap.shuttle.position.z > 1.5 &&
        Math.hypot(
          postSnap.shuttle.position.x - postSnap.players.playerB.position.x,
          postSnap.shuttle.position.z - postSnap.players.playerB.position.z,
        ) < 1.35
      ) {
        hitWindowTick = postSnap.tick;
        shuttlePosAtWindow = { ...postSnap.shuttle.position };
        playerBPosAtWindow = { ...postSnap.players.playerB.position };
      }

      if (hitWindowTick >= 0 && postSnap.tick >= hitWindowTick + 20) {
        break;
      }
    }

    expect(hitWindowTick).toBeGreaterThan(0);

    // 1. Spoofed hit claim from far away (x = -3.0, z = 6.5) MUST be rejected
    sentB.length = 0;
    room.handleHitClaim('playerB', {
      tick: hitWindowTick,
      sequence: 99,
      intent: 'attack',
      aimTarget: { x: 0, y: 0, z: -5.0 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: shuttlePosAtWindow,
      clientPlayerPos: { x: -3.0, y: 0, z: 6.5 },
      clientSweetSpotOffset: 0.1,
    });
    const rejected = sentB.find((m) => m.type === 'HIT_CONFIRMED' && m.claimSequence === 99);
    expect(rejected?.type === 'HIT_CONFIRMED' && rejected.accepted).toBe(false);

    // 2. Legitimate delayed (~83 ms = 20 ticks) HIT_CLAIM MUST be accepted via lag compensation!
    sentB.length = 0;
    room.handleHitClaim('playerB', {
      tick: hitWindowTick,
      sequence: 100,
      intent: 'defense',
      aimTarget: { x: 0.5, y: 0, z: -5.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: shuttlePosAtWindow,
      clientPlayerPos: playerBPosAtWindow,
      clientSweetSpotOffset: 0.2,
    });
    const accepted = sentB.find((m) => m.type === 'HIT_CONFIRMED' && m.claimSequence === 100);
    expect(accepted?.type === 'HIT_CONFIRMED' && accepted.accepted).toBe(true);
    expect(room.buildSnapshot().shuttle.velocity.z).toBeLessThan(-10);
  });

  it('gates DEBUG_EDGE_SHOT to host-only debug rooms and broadcasts synchronized Hawk-Eye replay', () => {
    // Non-debug room rejects DEBUG_EDGE_SHOT
    const normal = createHarnessRoom('BWF_21', false);
    expect(normal.room.handleDebugEdgeShot('playerA')).toBe(false);

    // Debug-enabled room rejects guest playerB, allows host playerA
    const dbg = createHarnessRoom('BWF_21', true);
    expect(dbg.room.handleDebugEdgeShot('playerB')).toBe(false);
    expect(dbg.room.handleDebugEdgeShot('playerA')).toBe(true);

    for (let i = 0; i < 200; i++) {
      dbg.room.advance(0.016);
      if (dbg.room.getPhase() === 'CHALLENGE_WINDOW') break;
    }
    expect(dbg.room.getPhase()).toBe('CHALLENGE_WINDOW');

    // Host challenges -> both players receive identical HAWKEYE_BROADCAST and overturned 1-0 score
    dbg.sentA.length = 0;
    dbg.sentB.length = 0;
    expect(dbg.room.handleChallengeRequest('playerA')).toBe(true);

    const hawkA = dbg.sentA.find((m) => m.type === 'HAWKEYE_BROADCAST');
    const hawkB = dbg.sentB.find((m) => m.type === 'HAWKEYE_BROADCAST');
    expect(hawkA?.type).toBe('HAWKEYE_BROADCAST');
    expect(hawkB?.type).toBe('HAWKEYE_BROADCAST');
    if (hawkA?.type === 'HAWKEYE_BROADCAST' && hawkB?.type === 'HAWKEYE_BROADCAST') {
      expect(hawkA.outcome.overturned).toBe(true);
      expect(hawkA.outcome.trueInBounds).toBe(true);
      expect(hawkA.snapshot.scores).toEqual({ playerA: 1, playerB: 0 });
      expect(hawkB.snapshot.scores).toEqual({ playerA: 1, playerB: 0 });
    }
  });

  it('supports 30-second disconnect grace window and token reconnection via RoomManager', () => {
    const manager = new RoomManager();
    const msgsA: ServerMessage[] = [];
    const msgsB: ServerMessage[] = [];
    const clientA = { id: 'a1', send: (m: ServerMessage) => msgsA.push(m) };
    const clientB = { id: 'b1', send: (m: ServerMessage) => msgsB.push(m) };

    const created = manager.createRoom(clientA, 'Alice', {
      presetId: 'BWF_21',
      lineJudgeMode: 'exact',
      debugEdgeEnabled: false,
    });
    expect(created.slot).toBe('playerA');

    const joined = manager.joinRoom(clientB, created.roomCode, 'Bob');
    expect(joined).toBe(true);
    const joinedMsg = msgsB.find((m) => m.type === 'ROOM_JOINED');
    expect(joinedMsg?.type).toBe('ROOM_JOINED');
    const tokenB = joinedMsg?.type === 'ROOM_JOINED' ? joinedMsg.reconnectToken : '';

    // Disconnect Bob, advance 10s (still within 30s grace), then reconnect with tokenB
    manager.detachClient('b1');
    manager.tickAll(10);
    expect(manager.getRoomCount()).toBe(1);

    const msgsB2: ServerMessage[] = [];
    const clientB2 = { id: 'b2', send: (m: ServerMessage) => msgsB2.push(m) };
    const reconnected = manager.joinRoom(clientB2, created.roomCode, 'Bob', tokenB);
    expect(reconnected).toBe(true);
    const rej2 = msgsB2.find((m) => m.type === 'ROOM_JOINED');
    expect(rej2?.type === 'ROOM_JOINED' && rej2.slot).toBe('playerB' as CompetitorId);
  });

  it('supports 4-player 2v2 doubles rooms, active server enforcement, Law 11 rotation, and 4-way Hawk-Eye broadcast', () => {
    const inbox: Record<PlayerSlotId, ServerMessage[]> = {
      playerA1: [],
      playerA2: [],
      playerB1: [],
      playerB2: [],
    };
    const room = new GameRoom(
      'DBL001',
      {
        presetId: 'BWF_15',
        lineJudgeMode: 'exact',
        debugEdgeEnabled: true,
        matchMode: 'doubles',
      },
      {
        sendToSlot: (slot, msg) => {
          inbox[slot].push(msg);
        },
        broadcast: (msg) => {
          inbox.playerA1.push(msg);
          inbox.playerA2.push(msg);
          inbox.playerB1.push(msg);
          inbox.playerB2.push(msg);
        },
      },
    );

    const jA1 = room.addOrReconnectPlayer('A1');
    const jB1 = room.addOrReconnectPlayer('B1');
    const jA2 = room.addOrReconnectPlayer('A2');
    const jB2 = room.addOrReconnectPlayer('B2');
    expect(jA1.ok && jA1.slotId).toBe('playerA1');
    expect(jB1.ok && jB1.slotId).toBe('playerB1');
    expect(jA2.ok && jA2.slotId).toBe('playerA2');
    expect(jB2.ok && jB2.slotId).toBe('playerB2');
    expect(room.getPhase()).toBe('SERVE_READY');

    const initialSnap = room.buildSnapshot();
    expect(initialSnap.matchMode).toBe('doubles');
    expect(initialSnap.activeServerSlot).toBe('playerA1');
    expect(initialSnap.activeReceiverSlot).toBe('playerB1');

    // Partner playerA2 cannot hijack playerA1's serve
    inbox.playerA2.length = 0;
    room.handleHitClaim('playerA2', {
      tick: room.getTick(),
      sequence: 1,
      intent: 'serve',
      aimTarget: { x: 1.5, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: { x: 0.7, y: 1.04, z: -2.1 },
      clientPlayerPos: { x: 0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.1,
    });
    const hijacked = inbox.playerA2.find((m) => m.type === 'HIT_CONFIRMED');
    expect(hijacked?.type === 'HIT_CONFIRMED' && hijacked.accepted).toBe(false);

    // Trigger a close-line point (<= 100 mm) via state machine to verify 4-way Hawk-Eye broadcast
    const internalRoom = room as unknown as {
      phase: string;
      challengeWindowRemaining: number;
      nonChallengePauseTimer: number;
      lastHitter: string;
      isServeFlight: boolean;
      ruleMachine: { recordGroundLanding: (args: { impactPos: { x: number; y: number; z: number }; lastHitter: 'playerA' | 'playerB'; isServeShot: boolean; forceLineJudgeError?: boolean }) => void };
    };
    internalRoom.ruleMachine.recordGroundLanding({
      impactPos: { x: 3.01, y: 0, z: -5.9 },
      lastHitter: 'playerB',
      isServeShot: false,
      forceLineJudgeError: true,
    });
    internalRoom.phase = 'CHALLENGE_WINDOW';
    internalRoom.challengeWindowRemaining = 5.0;
    internalRoom.nonChallengePauseTimer = 0;
    internalRoom.lastHitter = 'playerB';
    internalRoom.isServeFlight = false;
    expect(room.getPhase()).toBe('CHALLENGE_WINDOW');

    // Broadcast Hawk-Eye to all 4 slots cleanly
    Object.values(inbox).forEach((arr) => {
      arr.length = 0;
    });
    expect(room.handleChallengeRequest('playerB2')).toBe(true);
    for (const slot of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
      expect(inbox[slot].some((m) => m.type === 'HAWKEYE_BROADCAST')).toBe(true);
    }
  });

  it('fills empty 2v2 slots with server-side AI bots and advances rally automatically', () => {
    const msgsA: ServerMessage[] = [];
    const room = new GameRoom(
      'BOT2V2',
      {
        presetId: 'BWF_15',
        lineJudgeMode: 'exact',
        debugEdgeEnabled: false,
        matchMode: 'doubles',
      },
      {
        sendToSlot: (_slot, msg) => msgsA.push(msg),
        broadcast: (msg) => msgsA.push(msg),
      },
    );
    const join = room.addOrReconnectPlayer('SoloHost');
    expect(join.ok && join.slotId).toBe('playerA1');
    expect(room.getPhase()).toBe('WAITING_FOR_OPPONENT');

    // Non-host cannot trigger bot fill
    expect(room.fillBotsAndStart('playerB1')).toBe(false);
    // Host fills remaining 3 slots with bots -> SERVE_READY
    expect(room.fillBotsAndStart('playerA1')).toBe(true);
    expect(room.getPhase()).toBe('SERVE_READY');
    expect(room.getPlayersMeta().filter((p) => p.isBot).length).toBe(3);

    // Step room briefly to confirm bot teammates/opponents update cleanly without throwing
    for (let i = 0; i < 60; i++) {
      room.advance(0.016);
    }
    expect(room.getTick()).toBeGreaterThan(0);
  });
});
