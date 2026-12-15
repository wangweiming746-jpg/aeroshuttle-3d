import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerMessage } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '../gameRoom.js';
import { RoomManager } from '../roomManager.js';
import { createAeroShuttleServer } from '../server.js';

function createTempDistWithAudio(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroshuttle-m75-'));
  fs.mkdirSync(path.join(dir, 'audio', 'shots'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><body>AeroShuttle Index</body></html>',
    'utf-8',
  );
  // Minimal 12-byte RIFF header wav fixture
  const riff = Buffer.from('RIFF\x24\x00\x00\x00WAVE', 'ascii');
  fs.writeFileSync(path.join(dir, 'audio', 'shots', 'BWF_jump_smash_30lbs_exbolt63.wav'), riff);
  return dir;
}

describe('M7.5 Server Serve Lockout, Room Management, 15s Grace & Audio 404', () => {
  it('locks shuttle on SERVE_READY, bypasses OUT_OF_REACH_HIT under high latency, deduplicates serveSeq, and runs 3.5s sceneReady failsafe', () => {
    const inboxA: ServerMessage[] = [];
    const inboxB: ServerMessage[] = [];
    const room = new GameRoom(
      'SRV75',
      {
        presetId: 'BWF_21',
        lineJudgeMode: 'realistic',
        debugEdgeEnabled: false,
        matchMode: 'singles',
      },
      {
        sendToSlot: (slot, msg) => {
          if (slot === 'playerA1' || slot === 'playerA2') inboxA.push(msg);
          else inboxB.push(msg);
        },
        broadcast: (msg) => {
          inboxA.push(msg);
          inboxB.push(msg);
        },
      },
    );

    room.addOrReconnectPlayer('HostA');
    room.addOrReconnectPlayer('GuestB');
    expect(room.getPhase()).toBe('SERVE_READY');

    // Initial SERVE_READY snapshot strictly locks shuttle position & inFlight=false
    const initSnap = room.buildSnapshot();
    expect(initSnap.shuttle.inFlight).toBe(false);
    expect(initSnap.shuttle.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(initSnap.serverSide).toBe(-1);
    expect(initSnap.serveBox).toBe('right');
    expect(initSnap.sceneReadyComplete).toBe(false);

    // Advance 3.6 seconds -> 3.5s failsafe forces sceneReadyComplete=true without blocking serve
    for (let i = 0; i < 60; i++) {
      room.advance(0.06);
    }
    expect(room.buildSnapshot().sceneReadyComplete).toBe(true);

    // Client with 1500 ms stale/spoofed clientShuttlePos far across court sends single-tap SERVE -> bypasses OUT_OF_REACH_HIT!
    inboxA.length = 0;
    room.handleHitClaim('playerA1', {
      tick: 1,
      sequence: 10,
      serveSeq: 42,
      intent: 'serve',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: 1.2, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: { x: 3.0, y: 0.2, z: 6.5 }, // deliberately offset across court!
      clientPlayerPos: { x: -0.85, y: 0, z: -2.45 },
      clientSweetSpotOffset: 0.16,
    });
    expect(room.getPhase()).toBe('IN_RALLY');
    expect(room.getAntiCheatLog().filter((e) => e.code === 'OUT_OF_REACH_HIT').length).toBe(0);
    const ack1 = inboxA.find((m) => m.type === 'SERVE_ACK');
    expect(ack1?.type === 'SERVE_ACK' && ack1.accepted).toBe(true);
    expect(room.buildSnapshot().shuttle.inFlight).toBe(true);

    // Duplicate retry with identical serveSeq=42 is safely deduplicated without triggering violation or double-serve
    const velAfterFirstServe = { ...room.buildSnapshot().shuttle.velocity };
    inboxA.length = 0;
    room.handleServe('playerA1', {
      serveSeq: 42,
      intent: 'serve',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: -1.0, y: 0, z: 4.0 },
    });
    expect(room.getAntiCheatLog().length).toBe(0);
    expect(room.buildSnapshot().shuttle.velocity).toEqual(velAfterFirstServe);
    const ack2 = inboxA.find((m) => m.type === 'SERVE_ACK');
    expect(ack2?.type === 'SERVE_ACK' && ack2.serveSeq).toBe(42);
  });

  it('syncs 11/21 pt presets, wind/Hawk-Eye toggles, swapSeat, Resync, 15s grace, LeaveRoom & Rematch', () => {
    const manager = new RoomManager();
    const inboxA: ServerMessage[] = [];
    const inboxB: ServerMessage[] = [];
    const clientA = { id: 'a1', send: (m: ServerMessage) => inboxA.push(m) };
    const clientB = { id: 'b1', send: (m: ServerMessage) => inboxB.push(m) };

    const created = manager.createRoom(clientA, 'Alice', {
      presetId: 'BWF_21',
      lineJudgeMode: 'realistic',
      debugEdgeEnabled: false,
      matchMode: 'singles',
      windEnabled: true,
      hawkEyeEnabled: true,
    });
    expect(manager.joinRoom(clientB, created.roomCode, 'Bob')).toBe(true);
    const room = manager.getRoom(created.roomCode)!;
    const tokenB = inboxB.find((m) => m.type === 'ROOM_JOINED')!;
    expect(tokenB.type).toBe('ROOM_JOINED');
    const tokB = tokenB.type === 'ROOM_JOINED' ? tokenB.reconnectToken : '';

    // 1. Test 11-point BO3 & Single Game presets + wind/Hawk-Eye off in waiting room
    const waitRoom = new GameRoom(
      'OPT11',
      {
        presetId: 'BWF_11_SINGLE',
        lineJudgeMode: 'exact',
        debugEdgeEnabled: false,
        matchMode: 'doubles',
        windEnabled: false,
        hawkEyeEnabled: false,
      },
      {
        sendToSlot: (_s, m) => inboxA.push(m),
        broadcast: (m) => inboxA.push(m),
      },
    );
    waitRoom.addOrReconnectPlayer('Host11');
    expect(waitRoom.getRuleMachine().getState().config.targetPoints).toBe(11);
    expect(waitRoom.getRuleMachine().getState().config.bestOfGames).toBe(1);
    expect(waitRoom.getRuleMachine().getState().challengesRemaining.playerA).toBe(0);
    expect(waitRoom.buildSnapshot().windZ).toBe(0);

    // Host switches preset to BWF_11_BO3, re-enables wind & swaps seat
    inboxA.length = 0;
    expect(
      waitRoom.updateRoomOptions('playerA1', {
        presetId: 'BWF_11_BO3',
        windEnabled: true,
        hawkEyeEnabled: true,
        aiDifficulty: 'MASTER',
      }),
    ).toBe(true);
    expect(inboxA.some((m) => m.type === 'ROOM_OPTIONS_UPDATED')).toBe(true);
    expect(waitRoom.getRuleMachine().getState().config.bestOfGames).toBe(3);
    expect(waitRoom.getRuleMachine().getState().challengesRemaining.playerA).toBe(2);

    const swapRes = waitRoom.swapSeat('playerA1');
    expect(swapRes.ok).toBe(true);
    if (swapRes.ok) {
      expect(swapRes.newSlotId).toBe('playerB1');
    }

    // 2. Test REQUEST_RESYNC in live match
    inboxA.length = 0;
    room.handleResync('playerA1');
    expect(inboxA.some((m) => m.type === 'STATE_SNAPSHOT')).toBe(true);

    // 3. Test PROPOSE_REMATCH & RESPOND_REMATCH
    inboxB.length = 0;
    room.proposeRematch('playerA1');
    expect(inboxB.some((m) => m.type === 'REMATCH_PROPOSED')).toBe(true);
    inboxA.length = 0;
    room.respondRematch('playerB1', true);
    expect(room.getPhase()).toBe('SERVE_READY');
    expect(room.getRuleMachine().getState().scores).toEqual({ playerA: 0, playerB: 0 });

    // 4. Test 15-second reconnect grace: 12s -> succeeds; 16s -> expires
    manager.detachClient('b1', false);
    manager.tickAll(12);
    const inboxB2: ServerMessage[] = [];
    const clientB2 = { id: 'b2', send: (m: ServerMessage) => inboxB2.push(m) };
    expect(manager.joinRoom(clientB2, created.roomCode, 'Bob', tokB)).toBe(true);

    // Now detach again and tick 16s -> room expires
    manager.detachClient('b2', false);
    manager.tickAll(16);
    expect(room.isEmptyAndExpired()).toBe(false); // Alice is still connected, Bob expired

    // 5. Intentional LEAVE_ROOM notifies remaining player "對手已離開房間"
    inboxA.length = 0;
    room.leavePlayer('playerB1');
    const leftMsg = inboxA.find((m) => m.type === 'PLAYER_LEFT');
    expect(leftMsg?.type === 'PLAYER_LEFT' && leftMsg.message).toBe('對手已離開房間');
    expect(room.getPhase()).toBe('WAITING_FOR_OPPONENT');
  });

  it('returns HTTP 404 (not SPA index.html) for missing /audio/* routes and 200 audio/wav for existing shots', async () => {
    const dir = createTempDistWithAudio();
    const srv = createAeroShuttleServer(0, undefined, { host: '127.0.0.1', staticDir: dir });
    try {
      if (!srv.httpServer.listening) {
        await new Promise<void>((resolve) => srv.httpServer.once('listening', () => resolve()));
      }
      const base = `http://127.0.0.1:${srv.port}`;

      const validWav = await fetch(`${base}/audio/shots/BWF_jump_smash_30lbs_exbolt63.wav`);
      expect(validWav.status).toBe(200);
      expect(validWav.headers.get('content-type')).toContain('audio/wav');

      const missingWav = await fetch(`${base}/audio/shots/nonexistent_shot.wav`);
      expect(missingWav.status).toBe(404);
      const missingText = await missingWav.text();
      expect(missingText).not.toContain('<!doctype html>');

      const missingNoExt = await fetch(`${base}/audio/missing_folder`);
      expect(missingNoExt.status).toBe(404);
    } finally {
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
