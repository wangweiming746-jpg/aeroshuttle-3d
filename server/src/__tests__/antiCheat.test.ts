import { validateGameBalanceConfig, type ServerMessage } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ConnectionRateLimiter, validateRawPayload } from '../antiCheat.js';
import { GameRoom } from '../gameRoom.js';
import { createAeroShuttleServer } from '../server.js';

function createAntiCheatRoom() {
  const sentA: ServerMessage[] = [];
  const sentB: ServerMessage[] = [];
  const room = new GameRoom(
    'AC0001',
    { presetId: 'BWF_15', lineJudgeMode: 'realistic', debugEdgeEnabled: true, matchMode: 'singles' },
    {
      sendToSlot: (slot, m) => {
        if (slot === 'playerA1' || slot === 'playerA2') sentA.push(m);
        else sentB.push(m);
      },
      broadcast: (m) => {
        sentA.push(m);
        sentB.push(m);
      },
    },
  );
  room.addOrReconnectPlayer('HostA');
  room.addOrReconnectPlayer('GuestB');
  return { room, sentA, sentB };
}

describe('M6 Zero-Trust Authoritative Server Anti-Cheat (8 Vectors) & /health Probe', () => {
  it('blocks all 8 malicious/tampered vectors with exact reason codes while keeping legitimate match intact', () => {
    const { room, sentA, sentB } = createAntiCheatRoom();

    // 1. NaN coordinate / JSON payload check -> INVALID_PAYLOAD
    const nanRaw = JSON.stringify({
      type: 'INPUT',
      packet: {
        tick: 1,
        sequence: 1,
        moveX: 9999999,
        moveZ: 0,
        splitStepPressed: false,
        lungePressed: false,
        divePressed: false,
        jumpPressed: false,
        isHoldingSwing: false,
        holdDurationSec: 0,
        aimTarget: { x: 1e7, y: 0, z: 0 },
      },
    });
    expect(validateRawPayload(nanRaw).ok).toBe(false);
    expect(validateRawPayload('{"type":"INPUT","packet":{"moveX":null}}').ok).toBe(false);

    room.handleInput('playerB1', {
      tick: 1,
      sequence: 1,
      moveX: Number.NaN,
      moveZ: 0,
      splitStepPressed: false,
      lungePressed: false,
      divePressed: false,
      jumpPressed: false,
      isHoldingSwing: false,
      holdDurationSec: 0,
      aimTarget: { x: 0, y: 0, z: -2 },
    });
    expect(room.getAntiCheatLog().some((e) => e.code === 'INVALID_PAYLOAD')).toBe(true);

    // 2. Single-step 5 m Teleport -> TELEPORT_REJECTED + authoritative reconciliation snapshot
    room.handleInput('playerB1', {
      tick: 2,
      sequence: 2,
      moveX: 0.5,
      moveZ: 0,
      splitStepPressed: false,
      lungePressed: false,
      divePressed: false,
      jumpPressed: false,
      isHoldingSwing: false,
      holdDurationSec: 0,
      clientPos: { x: 5.9, y: 0, z: 2.55 },
      aimTarget: { x: 0, y: 0, z: -2 },
    });
    expect(room.getAntiCheatLog().some((e) => e.code === 'TELEPORT_REJECTED')).toBe(true);
    expect(sentB.some((m) => m.type === 'ROOM_ERROR' && m.code === 'TELEPORT_REJECTED')).toBe(true);
    expect(sentB.some((m) => m.type === 'STATE_SNAPSHOT')).toBe(true);

    // Legitimate Host A serve starts rally normally
    room.handleHitClaim('playerA1', {
      tick: room.getTick(),
      sequence: 1,
      intent: 'serve',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: -1.1, y: 0, z: 5.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.25,
      chargeLevel: 0.45,
      clientShuttlePos: { x: -0.7, y: 1.04, z: -2.1 },
      clientPlayerPos: { x: -0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.16,
    });
    expect(room.getPhase()).toBe('IN_RALLY');

    // 3. Invalid chargeLevel = 999 -> INVALID_CHARGE
    room.handleHitClaim('playerB1', {
      tick: room.getTick(),
      sequence: 2,
      intent: 'attack',
      shotCategory: 'ATTACK',
      chargeLevel: 999,
      aimTarget: { x: 0, y: 0, z: -4 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.5,
      clientShuttlePos: { x: 0.85, y: 1.8, z: 2.5 },
      clientPlayerPos: { x: 0.85, y: 0, z: 2.55 },
      clientSweetSpotOffset: 0.1,
    });
    expect(room.getAntiCheatLog().some((e) => e.code === 'INVALID_CHARGE')).toBe(true);
    expect(
      sentB.some((m) => m.type === 'HIT_CONFIRMED' && !m.accepted && m.code === 'INVALID_CHARGE'),
    ).toBe(true);

    // 4. Out-of-reach hit (shuttle is on A's side / 4.0+ m away from B1) -> OUT_OF_REACH_HIT
    room.handleHitClaim('playerB1', {
      tick: room.getTick(),
      sequence: 3,
      intent: 'attack',
      shotCategory: 'ATTACK',
      chargeLevel: 0.7,
      aimTarget: { x: 0, y: 0, z: -4 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.3,
      clientShuttlePos: { x: 0.85, y: 1.8, z: 2.5 },
      clientPlayerPos: { x: 0.85, y: 0, z: 2.55 },
      clientSweetSpotOffset: 0.1,
    });
    expect(room.getAntiCheatLog().some((e) => e.code === 'OUT_OF_REACH_HIT')).toBe(true);

    // 5. Double hit within < 50 ms -> DOUBLE_HIT_REJECTED
    room.advance(0.03);
    room.handleHitClaim('playerA1', {
      tick: room.getTick(),
      sequence: 2,
      intent: 'attack',
      shotCategory: 'ATTACK',
      chargeLevel: 0.5,
      aimTarget: { x: 0, y: 0, z: 4 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.2,
      clientShuttlePos: { x: -0.85, y: 1.8, z: -1.8 },
      clientPlayerPos: { x: -0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.1,
    });
    expect(room.getAntiCheatLog().some((e) => e.code === 'DOUBLE_HIT_REJECTED')).toBe(true);

    // 6. Non-host sending G debug edge shot -> UNAUTHORIZED_DEBUG
    expect(room.handleDebugEdgeShot('playerB1')).toBe(false);
    expect(room.getAntiCheatLog().some((e) => e.code === 'UNAUTHORIZED_DEBUG')).toBe(true);
    expect(sentB.some((m) => m.type === 'ROOM_ERROR' && m.code === 'UNAUTHORIZED_DEBUG')).toBe(true);

    // 7. Invalid Hawk-Eye challenge outside window AND when challengesRemaining === 0 -> INVALID_CHALLENGE
    // Out-of-window during IN_RALLY
    expect(room.handleChallengeRequest('playerA1')).toBe(false);
    expect(room.getAntiCheatLog().some((e) => e.code === 'INVALID_CHALLENGE')).toBe(true);

    // Inside live CHALLENGE_WINDOW when challengesRemaining === 0
    const sentZeroA: ServerMessage[] = [];
    const zeroRoom = new GameRoom(
      'ZERO01',
      { presetId: 'BWF_15', lineJudgeMode: 'exact', debugEdgeEnabled: true, matchMode: 'singles' },
      {
        sendToSlot: (slot, m) => {
          if (slot === 'playerA1') sentZeroA.push(m);
        },
        broadcast: (m) => sentZeroA.push(m),
      },
      validateGameBalanceConfig({ rulesAndJudge: { challengesPerGame: 0 } }).config,
    );
    zeroRoom.addOrReconnectPlayer('HostA');
    zeroRoom.addOrReconnectPlayer('GuestB');
    zeroRoom.handleDebugEdgeShot('playerA1');
    for (let i = 0; i < 360 && zeroRoom.getPhase() === 'IN_RALLY'; i++) {
      zeroRoom.advance(0.016);
    }
    expect(zeroRoom.getPhase()).toBe('CHALLENGE_WINDOW');
    expect(zeroRoom.getRuleMachine().getState().challengesRemaining.playerA).toBe(0);
    expect(zeroRoom.handleChallengeRequest('playerA1')).toBe(false);
    expect(zeroRoom.getAntiCheatLog().some((e) => e.code === 'INVALID_CHALLENGE')).toBe(true);
    expect(sentZeroA.some((m) => m.type === 'ROOM_ERROR' && m.code === 'INVALID_CHALLENGE')).toBe(true);

    // 8. Connection Rate Limiter (> 120 msg/s flood) -> RATE_LIMITED + auto-disconnect
    const limiter = new ConnectionRateLimiter(1000);
    let droppedCount = 0;
    let shouldDisconnect = false;
    for (let i = 0; i < 140; i++) {
      const r = limiter.consume('INPUT', 1000);
      if (!r.allowed) {
        droppedCount += 1;
      }
      if (r.shouldDisconnect) {
        shouldDisconnect = true;
      }
    }
    expect(droppedCount).toBe(20);
    expect(shouldDisconnect).toBe(true);

    expect(sentA.length).toBeGreaterThan(0);
    const codesObserved = Array.from(new Set(room.getAntiCheatLog().map((e) => e.code)));
    console.info(`[M6 Anti-Cheat Log Codes Observed] ${codesObserved.join(', ')} + RATE_LIMITED (dropped=${droppedCount}, disconnect=${shouldDisconnect})`);
  });

  it('serves live GET /health telemetry and rejects WebSocket flood & NaN JSON over real socket', async () => {
    const srv = createAeroShuttleServer(0, '*');
    try {
      await new Promise((r) => setTimeout(r, 40));
      const res = await fetch(`http://127.0.0.1:${srv.port}/health`);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        status: string;
        uptimeSec: number;
        activeRooms: number;
        connectedPlayers: number;
        avgTickMs: number;
        maxTickMs: number;
      };
      expect(json.status).toBe('ok');
      expect(typeof json.uptimeSec).toBe('number');
      expect(json.activeRooms).toBe(0);
      expect(json.connectedPlayers).toBe(0);

      // Connect real WS client, send malformed JSON + flood >130 INPUT packets -> rate limited & closed
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`);
      const received: ServerMessage[] = [];
      let closeCode = 0;
      await new Promise<void>((resolve) => {
        ws.on('open', () => resolve());
      });
      ws.on('message', (data) => {
        received.push(JSON.parse(data.toString()) as ServerMessage);
      });
      const closedPromise = new Promise<number>((resolve) => {
        ws.on('close', (code) => {
          closeCode = code;
          resolve(code);
        });
      });

      ws.send('{invalid-json');
      for (let i = 0; i < 145; i++) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'PING', clientTimeMs: Date.now() }));
        }
      }

      await Promise.race([
        closedPromise,
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error('WebSocket flood disconnect timed out')), 4000),
        ),
      ]);
      expect(closeCode).toBe(1008);
      expect(received.some((m) => m.type === 'ROOM_ERROR' && m.code === 'INVALID_PAYLOAD')).toBe(true);
      expect(received.some((m) => m.type === 'ROOM_ERROR' && m.code === 'RATE_LIMITED')).toBe(true);
    } finally {
      await srv.close();
    }
  }, 15000);
});
