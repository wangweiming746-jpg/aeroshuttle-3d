import { GameRoom } from '@aeroshuttle/server';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  predictShuttleLookahead,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
  type ClientMessage,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { FootworkAssistEngine } from '../assist/footworkAssist.js';
import type { ITransport, ConnectionStatus, SimulatedLatencyMs } from '../net/networkTransport.js';
import { OnlineMatchClient } from '../net/onlineMatchClient.js';

class LoopbackTransport implements ITransport {
  private readonly msgHandlers = new Set<(m: ServerMessage) => void>();
  private readonly statusHandlers = new Set<(s: ConnectionStatus) => void>();
  private onSend: (msg: ClientMessage) => void = () => {};

  public bindOutbound(fn: (msg: ClientMessage) => void): void {
    this.onSend = fn;
  }

  public deliver(msg: ServerMessage): void {
    for (const h of this.msgHandlers) h(msg);
  }

  public emitConnected(): void {
    for (const h of this.statusHandlers) h('connected');
  }

  public send(message: ClientMessage): void {
    this.onSend(message);
  }
  public onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }
  public onStatusChange(handler: (status: ConnectionStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }
  public setSimulatedLatency(_rttMs: SimulatedLatencyMs): void {}
  public getSimulatedLatency(): SimulatedLatencyMs {
    return 0;
  }
  public getStats() {
    return { pingMs: 0, jitterMs: 0, packetLossRate: 0 };
  }
  public close(): void {}
}

describe('Footwork Assist System & Authoritative Server Compliance', () => {
  it('bounds move vector <= 1.0 across all modes, cancels auto-recovery with zero delay, and consumes zero stamina on recovery', () => {
    const incomingHit = resolveRacketHit({
      player: createPlayerState('opp', 1, { x: 0.4, y: 0, z: 4.5 }),
      shuttle: createShuttleState({ position: { x: 0.4, y: 2.0, z: 4.4 }, velocity: { x: 0, y: 0, z: 0 } }),
      intent: 'defense',
      aimTarget: { x: 0.8, y: 0, z: -4.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.15,
    });

    const pred = predictShuttleLookahead(incomingHit.shuttle, -1);
    expect(pred.isIncoming).toBe(true);
    expect(pred.landsInMyHalf).toBe(true);

    // Position player inside magnetism radius (< 1.0 m from optimalHitPos)
    const human = createPlayerState('playerA1', -1, {
      x: pred.optimalHitPos.x - 0.85,
      y: 0,
      z: pred.optimalHitPos.z - 0.1,
    });

    for (const mode of ['off', 'standard', 'assisted'] as const) {
      const engine = new FootworkAssistEngine(mode, true);
      const out = engine.evaluate({
        player: human,
        shuttle: incomingHit.shuttle,
        simTime: 1.0,
        isRallyActive: true,
        myTeamHitLast: false,
        lastOurShotTarget: { x: 0.9, y: 0, z: 4.2 },
        matchMode: 'singles',
        rawMoveX: 1.0,
        rawMoveZ: 0.25,
        rawSplitStepPressed: false,
      });

      expect(Math.hypot(out.moveX, out.moveZ)).toBeLessThanOrEqual(1.0 + 1e-6);
      expect(out.autoRecoveryActive).toBe(false);
      if (mode === 'off') {
        expect(out.magnetismActive).toBe(false);
        expect(out.showVisuals).toBe(false);
      } else {
        expect(out.magnetismActive).toBe(true);
        expect(out.showVisuals).toBe(true);
      }
    }

    // Zero-delay auto-recovery cancellation when player presses ANY direction key
    const stdEngine = new FootworkAssistEngine('standard', true);
    const farPlayer = createPlayerState('playerA1', -1, { x: 2.4, y: 0, z: -5.8 });
    const idleRecovery = stdEngine.evaluate({
      player: farPlayer,
      shuttle: incomingHit.shuttle,
      simTime: 1.0,
      isRallyActive: true,
      myTeamHitLast: true,
      lastOurShotTarget: { x: -1.5, y: 0, z: 5.5 },
      matchMode: 'singles',
      rawMoveX: 0,
      rawMoveZ: 0,
      rawSplitStepPressed: false,
      timeToOpponentHitSec: 0.45,
    });
    expect(idleRecovery.autoRecoveryActive).toBe(true);
    expect(Math.hypot(idleRecovery.moveX, idleRecovery.moveZ)).toBeLessThanOrEqual(0.72 + 1e-6);

    // Stepping footwork during auto-recovery must consume ZERO burst stamina
    let pStep = { ...farPlayer, burstStamina: 75 };
    for (let i = 0; i < 120; i++) {
      pStep = stepPlayerFootwork(
        pStep,
        {
          moveX: idleRecovery.moveX,
          moveZ: idleRecovery.moveZ,
          splitStepPressed: false,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          isDeadBall: false,
        },
        i * FIXED_DT,
        FIXED_DT,
      );
    }
    expect(pStep.burstStamina).toBeGreaterThanOrEqual(75);
    expect(Math.hypot(pStep.velocity.x, pStep.velocity.z)).toBeLessThanOrEqual(5.6 + 1e-4);

    // Immediate human override cancels auto-recovery on the exact same tick
    const interrupted = stdEngine.evaluate({
      player: farPlayer,
      shuttle: incomingHit.shuttle,
      simTime: 1.02,
      isRallyActive: true,
      myTeamHitLast: true,
      lastOurShotTarget: { x: -1.5, y: 0, z: 5.5 },
      matchMode: 'singles',
      rawMoveX: 0,
      rawMoveZ: 1,
      rawSplitStepPressed: false,
      timeToOpponentHitSec: 0.43,
    });
    expect(interrupted.autoRecoveryActive).toBe(false);
    expect(interrupted.moveX).toBeCloseTo(0, 5);
    expect(interrupted.moveZ).toBeCloseTo(1, 5);
  });

  it('triggers 50% auto Split-Step in Assisted mode while preserving 100% manual Q/Shift superiority', () => {
    const engineAuto = new FootworkAssistEngine('assisted', true);
    const shuttleAway = createShuttleState({
      position: { x: 0, y: 2.0, z: 3.0 },
      velocity: { x: 0, y: 0, z: 12 },
    });

    // Inside 220 ms timing window -> cue contracts; at <= 60 ms -> 50% auto Split-Step triggers
    const cueOut = engineAuto.evaluate({
      player: createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.5 }),
      shuttle: shuttleAway,
      simTime: 2.0,
      isRallyActive: true,
      myTeamHitLast: true,
      lastOurShotTarget: { x: 0, y: 0, z: 5.0 },
      matchMode: 'singles',
      rawMoveX: 0,
      rawMoveZ: 0,
      rawSplitStepPressed: false,
      timeToOpponentHitSec: 0.04,
    });
    expect(cueOut.splitCueProgress).not.toBeNull();
    expect(cueOut.autoSplitTriggered).toBe(true);
    expect(cueOut.splitStepPressed).toBe(true);
    expect(cueOut.splitStepPower).toBeCloseTo(0.5, 4);

    // Compare 50% auto boost displacement vs 100% manual boost displacement over 350 ms
    const runSprint = (splitPower: number) => {
      let p = createPlayerState('test', -1, { x: 0, y: 0, z: -3.5 });
      for (let i = 0; i < 110; i++) {
        p = stepPlayerFootwork(
          p,
          {
            moveX: i > 26 ? 1 : 0,
            moveZ: 0,
            splitStepPressed: i === 0,
            splitStepPower: splitPower,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            opponentLastHitTime: 0,
          },
          i * FIXED_DT,
          FIXED_DT,
        );
      }
      return p.position.x;
    };

    const dist50 = runSprint(0.5);
    const dist100 = runSprint(1.0);
    expect(dist100).toBeGreaterThan(dist50);
    expect(dist50).toBeGreaterThan(1.0);
  });

  it('keeps RK4 lookahead predictions accurate and enforces manual_only room policy via OnlineMatchClient & GameRoom', () => {
    const shot = resolveRacketHit({
      player: createPlayerState('p', 1, { x: 0, y: 0, z: 4.0 }),
      shuttle: createShuttleState({ position: { x: 0, y: 2.1, z: 3.9 }, velocity: { x: 0, y: 0, z: 0 } }),
      intent: 'control',
      aimTarget: { x: 1.4, y: 0, z: -3.8 },
      sliceVelocity: { x: -2.0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.12,
    });
    const pred = predictShuttleLookahead(shot.shuttle, -1);

    let s = shot.shuttle;
    let actualLand = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 720; i++) {
      const r = stepShuttle(s, undefined, FIXED_DT);
      s = r.state;
      if (r.groundImpact) {
        actualLand = r.groundImpact.position;
        break;
      }
    }
    expect(Math.hypot(pred.landingPos.x - actualLand.x, pred.landingPos.z - actualLand.z)).toBeLessThan(0.05);

    // 1. Open-assist room allows assisted client input to sync cleanly through GameRoom with 0 rollbacks
    const tA = new LoopbackTransport();
    const roomOpen = new GameRoom(
      'ASSIST1',
      { presetId: 'BWF_21', lineJudgeMode: 'exact', debugEdgeEnabled: false, assistPolicy: 'open' },
      {
        sendToSlot: (slot, m) => {
          if (slot === 'playerA1') tA.deliver(m);
        },
        broadcast: (m) => tA.deliver(m),
      },
    );
    tA.bindOutbound((msg) => {
      if (msg.type === 'INPUT') roomOpen.handleInput('playerA1', msg.packet);
    });
    const jA = roomOpen.addOrReconnectPlayer('Host');
    roomOpen.addOrReconnectPlayer('Guest');
    expect(jA.ok).toBe(true);

    const clientOpen = new OnlineMatchClient(tA);
    tA.deliver({
      type: 'ROOM_JOINED',
      roomCode: 'ASSIST1',
      slot: 'playerA',
      slotId: 'playerA1',
      reconnectToken: jA.ok ? jA.token : '',
      options: roomOpen.options,
      players: roomOpen.getPlayersMeta(),
    });
    clientOpen.setAssistMode('assisted');
    expect(clientOpen.getHUDState().assistMode).toBe('assisted');
    expect(clientOpen.getHUDState().assistLocked).toBe(false);

    // 2. Manual-only room locks OnlineMatchClient strictly to 'off'
    const tPro = new LoopbackTransport();
    const clientPro = new OnlineMatchClient(tPro);
    tPro.deliver({
      type: 'ROOM_JOINED',
      roomCode: 'PRO001',
      slot: 'playerA',
      slotId: 'playerA1',
      reconnectToken: 'tok',
      options: {
        presetId: 'BWF_21',
        lineJudgeMode: 'exact',
        debugEdgeEnabled: false,
        matchMode: 'singles',
        assistPolicy: 'manual_only',
      },
      players: [],
    });
    expect(clientPro.getHUDState().assistLocked).toBe(true);
    expect(clientPro.getHUDState().assistMode).toBe('off');
    clientPro.setAssistMode('assisted');
    expect(clientPro.getHUDState().assistMode).toBe('off');
    expect(clientPro.cycleAssistMode()).toBe('off');
  });

  it('yields doubles lookahead chase and steers toward complementary base when partner claims the shot', () => {
    const engine = new FootworkAssistEngine('standard', true);
    const human = createPlayerState('playerA1', -1, { x: -1.3, y: 0, z: -3.2 });
    const aiPartner = createPlayerState('playerA2', -1, { x: 1.4, y: 0, z: -3.2 });
    const shuttleToPartner = createShuttleState({
      position: { x: 1.5, y: 2.0, z: -1.8 },
      velocity: { x: 0.1, y: -2.0, z: -6.5 },
    });

    const out = engine.evaluate({
      player: human,
      shuttle: shuttleToPartner,
      simTime: 2.0,
      dtSec: 1 / 60,
      isRallyActive: true,
      myTeamHitLast: false,
      lastOurShotTarget: null,
      matchMode: 'doubles',
      partnerPos: aiPartner.position,
      partnerState: aiPartner,
      partnerIsHuman: false,
      isServeFlight: false,
      activeReceiverSlot: 'playerA1',
      rawMoveX: 0,
      rawMoveZ: 0,
      rawSplitStepPressed: false,
    });

    expect(out.doublesOwnership).toBe('partner');
    expect(out.prediction).toBeNull();
    expect(out.magnetismActive).toBe(false);
    expect(out.baseRecoveryPos.x).toBeLessThan(0);
  });
});
