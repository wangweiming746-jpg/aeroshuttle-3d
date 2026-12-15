import {
  type ClientMessage,
  type CompetitorId,
  type NetworkStats,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '@aeroshuttle/server';
import type { PlayerFrameInput } from '../input/inputManager.js';
import type {
  ConnectionStatus,
  ITransport,
  SimulatedLatencyMs,
} from '../net/networkTransport.js';
import { OnlineMatchClient } from '../net/onlineMatchClient.js';

function makeInput(overrides: Partial<PlayerFrameInput> = {}): PlayerFrameInput {
  return {
    moveX: 0,
    moveZ: 0,
    splitStepPressed: false,
    lungePressed: false,
    divePressed: false,
    jumpPressed: false,
    holdIntent: null,
    releaseIntent: null,
    holdDurationSec: 0,
    sliceVelocity: { x: 0, y: 0, z: 0 },
    aimTarget: { x: -1.1, y: 0, z: 4.5 },
    gamepadConnected: false,
    ...overrides,
  };
}

/**
 * Deterministic virtual-clock in-memory network simulator supporting exact RTT latency (e.g. 80 ms RTT).
 */
class VirtualNetworkBus {
  public nowMs = 1000;
  private rttMs = 80;
  private readonly queue: Array<{ deliverAt: number; fn: () => void }> = [];

  public setRtt(rttMs: number): void {
    this.rttMs = rttMs;
  }

  public schedule(fn: () => void): void {
    const delay = this.rttMs * 0.5;
    if (delay <= 0) {
      fn();
      return;
    }
    this.queue.push({ deliverAt: this.nowMs + delay, fn });
  }

  public flushUpTo(targetMs: number): void {
    this.nowMs = targetMs;
    this.queue.sort((a, b) => a.deliverAt - b.deliverAt);
    while (this.queue.length > 0 && this.queue[0].deliverAt <= this.nowMs) {
      const item = this.queue.shift()!;
      item.fn();
    }
  }
}

class VirtualClientTransport implements ITransport {
  private readonly bus: VirtualNetworkBus;
  private readonly msgHandlers = new Set<(m: ServerMessage) => void>();
  private readonly statusHandlers = new Set<(s: ConnectionStatus) => void>();
  private onOutbound: (msg: ClientMessage) => void = () => {};

  constructor(bus: VirtualNetworkBus) {
    this.bus = bus;
  }

  public bindServerReceiver(fn: (msg: ClientMessage) => void): void {
    this.onOutbound = fn;
  }

  public deliverFromServer(msg: ServerMessage): void {
    this.bus.schedule(() => {
      for (const h of this.msgHandlers) h(msg);
    });
  }

  public send(msg: ClientMessage): void {
    this.bus.schedule(() => {
      this.onOutbound(msg);
    });
  }

  public onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }

  public onStatusChange(handler: (status: ConnectionStatus) => void): () => void {
    this.statusHandlers.add(handler);
    handler('connected');
    return () => this.statusHandlers.delete(handler);
  }

  public setSimulatedLatency(rttMs: SimulatedLatencyMs): void {
    this.bus.setRtt(rttMs);
  }

  public getSimulatedLatency(): SimulatedLatencyMs {
    return 100;
  }

  public getStats(): NetworkStats {
    return { pingMs: 80, jitterMs: 4, packetLossRate: 0 };
  }

  public close(): void {
    this.msgHandlers.clear();
    this.statusHandlers.clear();
  }
}

describe('Client Netcode: Prediction, Reconciliation, Interpolation & 80 ms RTT Dual-Client', () => {
  it('reconciles predicted player position and interpolates remote opponent cleanly', () => {
    const bus = new VirtualNetworkBus();
    bus.setRtt(0);
    const transport = new VirtualClientTransport(bus);
    const client = new OnlineMatchClient(transport, () => bus.nowMs);

    transport.deliverFromServer({
      type: 'ROOM_JOINED',
      roomCode: 'NET001',
      slot: 'playerA',
      reconnectToken: 'tok-a',
      options: { presetId: 'BWF_21', lineJudgeMode: 'exact', debugEdgeEnabled: false },
      players: [
        { slot: 'playerA', playerName: 'A', connected: true },
        { slot: 'playerB', playerName: 'B', connected: true },
      ],
    });

    const mkSnap = (tick: number, ax: number, bx: number, lastAckSeq = 0) => ({
      tick,
      serverTimeMs: bus.nowMs,
      phase: 'IN_RALLY' as const,
      shuttle: {
        tick,
        position: { x: 0, y: 1.8, z: 0 },
        velocity: { x: 0, y: 0, z: 12 },
        noseAxis: { x: 0, y: 0, z: 1 },
        angularVelocity: { x: 0, y: 0, z: 0 },
        isGrounded: false,
      },
      axialSpinAngle: 0,
      players: {
        playerA: {
          slot: 'playerA' as CompetitorId,
          side: -1 as const,
          position: { x: ax, y: 0, z: -2.45 },
          velocity: { x: 0, y: 0, z: 0 },
          burstStamina: 95,
          fatigue: 0,
          action: 'normal' as const,
          splitStepStatus: 'none' as const,
          splitStepBoostRemaining: 0,
          recoveryRemaining: 0,
          recoveryDuration: 0,
          isAirborne: false,
          isHoldingSwing: false,
          holdChargeTime: 0,
          swingTimer: 0,
          lastAckSequence: lastAckSeq,
        },
        playerB: {
          slot: 'playerB' as CompetitorId,
          side: 1 as const,
          position: { x: bx, y: 0, z: 2.55 },
          velocity: { x: 0, y: 0, z: 0 },
          burstStamina: 100,
          fatigue: 0,
          action: 'normal' as const,
          splitStepStatus: 'none' as const,
          splitStepBoostRemaining: 0,
          recoveryRemaining: 0,
          recoveryDuration: 0,
          isAirborne: false,
          isHoldingSwing: false,
          holdChargeTime: 0,
          swingTimer: 0,
          lastAckSequence: 0,
        },
      },
      currentGame: 1,
      gamesWon: { playerA: 0, playerB: 0 },
      scores: { playerA: 0, playerB: 0 },
      server: 'playerA' as CompetitorId,
      sidesSwapped: false,
      windZ: 1.2,
      challengesRemaining: { playerA: 2, playerB: 2 },
      rallyCount: 1,
      challengeWindowSecRemaining: 0,
      canChallenge: { playerA: false, playerB: false },
      lineJudgeAnnouncement: null,
      pointBanner: null,
      intervalBanner: null,
      matchWinner: null,
      lastLineCall: null,
      lastHitFeedback: null,
    });

    // Enter IN_RALLY first, then simulate 15 frames (250 ms) of local movement prediction
    transport.deliverFromServer({ type: 'STATE_SNAPSHOT', snapshot: mkSnap(1, -0.85, 0.0, 0) });
    for (let i = 0; i < 15; i++) {
      client.update(1 / 60, makeInput({ moveX: 1 }), bus.nowMs + i * 16.67);
    }
    expect(client.getLocalPlayer().position.x).toBeGreaterThan(-0.65);

    bus.nowMs = 2000;
    transport.deliverFromServer({ type: 'STATE_SNAPSHOT', snapshot: mkSnap(20, 0.25, 0.0, 999) });
    expect(client.getReconciliationCount()).toBeGreaterThanOrEqual(1);

    bus.nowMs = 2100;
    transport.deliverFromServer({ type: 'STATE_SNAPSHOT', snapshot: mkSnap(40, 0.25, 1.0, 999) });

    // Evaluate Entity Interpolation at renderTime = 2130 - 80 = 2050 ms (midway between 2000 and 2100)
    client.update(0.016, makeInput(), 2130);
    expect(client.getOpponentPlayer().position.x).toBeGreaterThan(0.2);
    expect(client.getOpponentPlayer().position.x).toBeLessThan(0.8);

    client.dispose();
  });

  it('runs dual clients + authoritative GameRoom under 80 ms RTT with instant local hit feedback and identical Hawk-Eye/scores', () => {
    const bus = new VirtualNetworkBus();
    bus.setRtt(80); // 40 ms one-way delay each direction!

    const tA = new VirtualClientTransport(bus);
    const tB = new VirtualClientTransport(bus);

    const room = new GameRoom(
      'DUAL80',
      { presetId: 'BWF_15', lineJudgeMode: 'realistic', debugEdgeEnabled: true },
      {
        sendToSlot: (slot, msg) => {
          if (slot === 'playerA1' || slot === 'playerA2') tA.deliverFromServer(msg);
          else tB.deliverFromServer(msg);
        },
        broadcast: (msg) => {
          tA.deliverFromServer(msg);
          tB.deliverFromServer(msg);
        },
      },
    );

    const wireClient = (t: VirtualClientTransport, slot: CompetitorId) => {
      t.bindServerReceiver((msg) => {
        if (msg.type === 'INPUT') room.handleInput(slot, msg.packet);
        else if (msg.type === 'SERVE') room.handleServe(slot, msg);
        else if (msg.type === 'CLIENT_SCENE_READY') room.handleClientSceneReady(slot);
        else if (msg.type === 'HIT_CLAIM') room.handleHitClaim(slot, msg.claim);
        else if (msg.type === 'REQUEST_CHALLENGE') room.handleChallengeRequest(slot);
        else if (msg.type === 'SKIP_WAIT') room.handleSkipWait();
        else if (msg.type === 'DEBUG_EDGE_SHOT') room.handleDebugEdgeShot(slot);
      });
    };
    wireClient(tA, 'playerA');
    wireClient(tB, 'playerB');

    const clientA = new OnlineMatchClient(tA, () => bus.nowMs);
    const clientB = new OnlineMatchClient(tB, () => bus.nowMs);

    const joinA = room.addOrReconnectPlayer('HostA');
    const joinB = room.addOrReconnectPlayer('GuestB');
    tA.deliverFromServer({
      type: 'ROOM_JOINED',
      roomCode: 'DUAL80',
      slot: 'playerA',
      reconnectToken: joinA.ok ? joinA.token : '',
      options: room.options,
      players: room.getPlayersMeta(),
    });
    tB.deliverFromServer({
      type: 'ROOM_JOINED',
      roomCode: 'DUAL80',
      slot: 'playerB',
      reconnectToken: joinB.ok ? joinB.token : '',
      options: room.options,
      players: room.getPlayersMeta(),
    });
    room.emitSnapshot();

    // Flush initial 40 ms join delivery
    for (let step = 0; step < 6; step++) {
      bus.flushUpTo(bus.nowMs + 16);
      room.advance(0.016);
      clientA.update(0.016, makeInput(), bus.nowMs);
      clientB.update(0.016, makeInput(), bus.nowMs);
    }

    expect(clientA.getHUDState().phase).toBe('SERVE_READY');
    expect(clientB.getHUDState().phase).toBe('SERVE_READY');

    // Client A serves -> optimistic hit feedback must appear IMMEDIATELY (0 ms delay, before 80 ms RTT!)
    clientA.update(0.016, makeInput({ releaseIntent: 'defense' }), bus.nowMs);
    expect(clientA.getHUDState().lastHitFeedback).not.toBeNull();
    expect(clientA.getHUDState().lastHitFeedback!.hitter).toBe('playerA');

    // Step simulation under 80 ms RTT until serve lands and enters CHALLENGE_WINDOW
    for (let step = 0; step < 220; step++) {
      bus.flushUpTo(bus.nowMs + 16);
      room.advance(0.016);
      clientA.update(0.016, makeInput(), bus.nowMs);
      clientB.update(0.016, makeInput(), bus.nowMs);
      if (
        clientA.getHUDState().phase === 'CHALLENGE_WINDOW' &&
        clientB.getHUDState().phase === 'CHALLENGE_WINDOW'
      ) {
        break;
      }
    }

    // Both clients must report identical scores & landing state!
    expect(clientA.getHUDState().scores).toEqual(clientB.getHUDState().scores);
    expect(clientA.getHUDState().scores.playerA + clientA.getHUDState().scores.playerB).toBe(1);

    // Skip challenge window -> test synchronized debug edge shot + Hawk-Eye under 80 ms RTT
    clientA.skipWait();
    for (let s = 0; s < 6; s++) {
      bus.flushUpTo(bus.nowMs + 16);
      room.advance(0.016);
      clientA.update(0.016, makeInput(), bus.nowMs);
      clientB.update(0.016, makeInput(), bus.nowMs);
    }

    clientA.triggerDebugEdgeShot();
    for (let step = 0; step < 180; step++) {
      bus.flushUpTo(bus.nowMs + 16);
      room.advance(0.016);
      clientA.update(0.016, makeInput(), bus.nowMs);
      clientB.update(0.016, makeInput(), bus.nowMs);
      if (
        clientA.getHUDState().phase === 'CHALLENGE_WINDOW' &&
        clientB.getHUDState().phase === 'CHALLENGE_WINDOW'
      ) {
        break;
      }
    }

    expect(clientA.getHUDState().lastLineCall?.trueInBounds).toBe(true);
    expect(clientA.getHUDState().lastLineCall?.calledInBounds).toBe(false);

    // Client A requests challenge under 80 ms RTT -> both clients synchronize HAWKEYE_REPLAY & overturned scores!
    clientA.requestChallenge();
    for (let s = 0; s < 8; s++) {
      bus.flushUpTo(bus.nowMs + 16);
      room.advance(0.016);
      clientA.update(0.016, makeInput(), bus.nowMs);
      clientB.update(0.016, makeInput(), bus.nowMs);
    }

    expect(clientA.getHUDState().phase).toBe('HAWKEYE_REPLAY');
    expect(clientB.getHUDState().phase).toBe('HAWKEYE_REPLAY');
    expect(clientA.getHUDState().hawkEyeReplay?.outcome.overturned).toBe(true);
    expect(clientB.getHUDState().hawkEyeReplay?.outcome.overturned).toBe(true);
    expect(clientA.getHUDState().scores).toEqual(clientB.getHUDState().scores);

    clientA.dispose();
    clientB.dispose();
  });
});
