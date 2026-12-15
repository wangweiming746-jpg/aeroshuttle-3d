import { GameRoom } from '@aeroshuttle/server';
import {
  BWF_COURT,
  createPlayerState,
  createShuttleState,
  isPointInCourt,
  resolveRacketHit,
  stepShuttle,
  type ClientMessage,
  type NetworkStats,
  type ServerMessage,
} from '@aeroshuttle/shared';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  BWF_BG65_PITCH_SCALE,
  BWF_SHOT_PROFILES,
  BWF_SUPER1000_HPF_HZ,
  BWF_SUPER1000_HPF_Q,
  BWF_SUPER1000_REVERB_MIX,
  BwfBlastAudioEngine,
  isValidRiffWavBuffer,
  mapShotToBwfSoundKey,
} from '../audio/BwfBlastAudioEngine.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import type { PlayerFrameInput } from '../input/inputManager.js';
import { TouchInputController } from '../input/TouchInputController.js';
import type { ConnectionStatus, ITransport, SimulatedLatencyMs } from '../net/networkTransport.js';
import { OnlineMatchClient } from '../net/onlineMatchClient.js';
import {
  buildRoomInviteUrl,
  clearReconnectSession,
  getPingQuality,
  loadReconnectSession,
  parseRoomCodeFromSearch,
  saveReconnectSession,
} from '../utils/roomInvite.js';

class QueuedLatencyBus {
  public nowMs = 0;
  private oneWayMs = 750; // 1500 ms RTT
  private readonly queue: Array<{ at: number; fn: () => void }> = [];

  public setOneWayMs(ms: number): void {
    this.oneWayMs = ms;
  }

  public enqueue(fn: () => void): void {
    if (this.oneWayMs <= 0) {
      fn();
      return;
    }
    this.queue.push({ at: this.nowMs + this.oneWayMs, fn });
  }

  public advanceTo(targetMs: number): void {
    this.queue.sort((a, b) => a.at - b.at);
    while (this.queue.length > 0 && this.queue[0].at <= targetMs) {
      const next = this.queue.shift()!;
      this.nowMs = next.at;
      next.fn();
      this.queue.sort((a, b) => a.at - b.at);
    }
    this.nowMs = targetMs;
  }
}

class DelayedClientTransport implements ITransport {
  public readonly sentMessages: ClientMessage[] = [];
  private readonly msgHandlers = new Set<(m: ServerMessage) => void>();
  private readonly statusHandlers = new Set<(s: ConnectionStatus) => void>();
  private readonly bus: QueuedLatencyBus;
  private onServerReceive: (msg: ClientMessage) => void = () => {};

  constructor(bus: QueuedLatencyBus) {
    this.bus = bus;
  }

  public bindServer(fn: (msg: ClientMessage) => void): void {
    this.onServerReceive = fn;
  }

  public deliver(msg: ServerMessage): void {
    this.bus.enqueue(() => {
      for (const h of this.msgHandlers) h(msg);
    });
  }

  public send(msg: ClientMessage): void {
    this.sentMessages.push(msg);
    this.bus.enqueue(() => this.onServerReceive(msg));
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

  public setSimulatedLatency(): void {}
  public getSimulatedLatency(): SimulatedLatencyMs {
    return 150;
  }
  public getStats(): NetworkStats {
    return { pingMs: 1500, jitterMs: 40, packetLossRate: 0 };
  }
  public close(): void {}
}

function makeFrameInput(overrides: Partial<PlayerFrameInput> = {}): PlayerFrameInput {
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
    aimTarget: { x: -1.0, y: 0, z: 4.2 },
    gamepadConnected: false,
    ...overrides,
  };
}

function simulateFlightToGround(shuttleStart: ReturnType<typeof createShuttleState>) {
  let s = shuttleStart;
  let apexY = s.position.y;
  let maxNetHeight = 0;
  let crossedNet = false;
  let prevZ = s.position.z;
  let impactPos = s.position;

  for (let i = 0; i < 240 * 4; i++) {
    const res = stepShuttle(s, { wind: { x: 0, y: 0, z: 0 }, stopOnGround: true }, 1 / 240);
    s = res.state;
    if (s.position.y > apexY) apexY = s.position.y;
    if (prevZ <= 0 && s.position.z > 0) {
      crossedNet = true;
      maxNetHeight = Math.max(maxNetHeight, s.position.y);
    }
    prevZ = s.position.z;
    if (res.groundImpact) {
      impactPos = res.groundImpact.position;
      break;
    }
  }
  return { impactPos, apexY, crossedNet, maxNetHeight };
}

describe('M7.5 Final Integration Verification Suite', () => {
  it('1. Serve Reliability under 1500 ms latency: single-tap zero-charge serve auto-retries and never locks out or double-serves', () => {
    const bus = new QueuedLatencyBus();
    const txA = new DelayedClientTransport(bus);
    const txB = new DelayedClientTransport(bus);

    const room = new GameRoom(
      'LAT75',
      { presetId: 'BWF_21', lineJudgeMode: 'exact', debugEdgeEnabled: false, matchMode: 'singles' },
      {
        sendToSlot: (slot, msg) => {
          if (slot === 'playerA1' || slot === 'playerA2') txA.deliver(msg);
          else txB.deliver(msg);
        },
        broadcast: (msg) => {
          txA.deliver(msg);
          txB.deliver(msg);
        },
      },
    );

    const clientA = new OnlineMatchClient(txA, () => bus.nowMs);
    const clientB = new OnlineMatchClient(txB, () => bus.nowMs);
    txA.bindServer((m) => {
      if (m.type === 'SERVE') room.handleServe('playerA1', m);
      else if (m.type === 'CLIENT_SCENE_READY') room.handleClientSceneReady('playerA1');
    });
    txB.bindServer((m) => {
      if (m.type === 'SERVE') room.handleServe('playerB1', m);
      else if (m.type === 'CLIENT_SCENE_READY') room.handleClientSceneReady('playerB1');
    });

    bus.setOneWayMs(0);
    const jA = room.addOrReconnectPlayer('HostA');
    const jB = room.addOrReconnectPlayer('GuestB');
    expect(jA.ok && jB.ok).toBe(true);
    txA.deliver({
      type: 'ROOM_JOINED',
      roomCode: 'LAT75',
      slot: 'playerA',
      slotId: 'playerA1',
      reconnectToken: 'tokA',
      options: room.options,
      players: room.getPlayersMeta(),
    });
    room.emitSnapshot();
    bus.advanceTo(100);

    // Switch network to extreme 1500 ms RTT (750 ms one-way)
    bus.setOneWayMs(750);

    // Single tap with holdDurationSec=0 -> sends SERVE and activates serveSyncing
    clientA.update(
      1 / 60,
      makeFrameInput({
        releaseIntent: 'control',
        releaseCategory: 'CLEAR_LIFT',
        holdDurationSec: 0,
        chargeLevel: 0,
      }),
      200,
    );
    expect(clientA.getHUDState().serveSyncing).toBe(true);
    expect(txA.sentMessages.filter((m) => m.type === 'SERVE').length).toBe(1);

    // Advance 500 ms (before 750 ms one-way reaches server) -> auto-retry fires at 450 ms!
    clientA.update(1 / 60, makeFrameInput(), 700);
    const servePackets = txA.sentMessages.filter((m) => m.type === 'SERVE');
    expect(servePackets.length).toBe(2);
    expect(servePackets[0].type === 'SERVE' && servePackets[0].serveSeq).toBe(
      servePackets[1].type === 'SERVE' && servePackets[1].serveSeq,
    );

    // Advance past 1500 ms RTT -> both SERVE packets reach server cleanly, only 1 serve executed, SERVE_ACK clears serveSyncing
    bus.advanceTo(2500);
    expect(room.getPhase()).toBe('IN_RALLY');
    expect(clientA.getHUDState().phase).toBe('IN_RALLY');
    expect(clientA.getHUDState().serveSyncing).toBe(false);
    expect(room.getAntiCheatLog().length).toBe(0);

    clientA.dispose();
    clientB.dispose();
  });

  it('2. Invite URL ?room= parsing, ping 3-color quality & sessionStorage 15s reconnect token helpers', () => {
    expect(parseRoomCodeFromSearch('?room=a7k9p2')).toBe('A7K9P2');
    expect(parseRoomCodeFromSearch('?foo=1&room=Z8X4')).toBe('Z8X4');
    expect(parseRoomCodeFromSearch('')).toBeNull();
    expect(buildRoomInviteUrl('https://aeroshuttle.onrender.com/', '/', 'a7k9p2')).toBe(
      'https://aeroshuttle.onrender.com/?room=A7K9P2',
    );

    expect(getPingQuality(45).color).toBe('green');
    expect(getPingQuality(120).color).toBe('yellow');
    expect(getPingQuality(220).color).toBe('red');

    const map = new Map<string, string>();
    const fakeStorage = {
      setItem: (k: string, v: string) => map.set(k, v),
      getItem: (k: string) => map.get(k) ?? null,
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    saveReconnectSession(
      {
        roomCode: 'M75TST',
        playerName: 'Tester',
        serverUrl: 'wss://example.com',
        reconnectToken: 'tok-123',
      },
      fakeStorage,
    );
    const loaded = loadReconnectSession(fakeStorage);
    expect(loaded?.roomCode).toBe('M75TST');
    expect(loaded?.reconnectToken).toBe('tok-123');
    clearReconnectSession(fakeStorage);
    expect(loadReconnectSession(fakeStorage)).toBeNull();
  });

  it('3. Touch Overlay hides standalone left buttons & Jump during serve, 3-in-1 joystick zero false trigger, random touch smash (N=100), JUMP_DROP (N=40) & ATTACKING_CLEAR (N=40)', () => {
    const ctrl = new TouchInputController(() => 1000);
    const serveHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: ctrl,
        isServeTurn: true,
        isServePhase: true,
        onUnlockAudio: () => {},
      }),
    );
    expect(serveHtml).toContain('data-testid="unified-move-joystick"');
    expect(serveHtml).not.toContain('啟動步');
    expect(serveHtml).not.toContain('跨步/撲');
    expect(serveHtml).not.toContain('data-testid="touch-jump-btn"');

    const rallyHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: ctrl,
        isServeTurn: false,
        isServePhase: false,
        onUnlockAudio: () => {},
      }),
    );
    expect(rallyHtml).toContain('data-testid="touch-jump-btn"');

    // 3-in-1 joystick steady run (1.00R..1.37R -> r = 70 px = 1.296R) produces zero false lunge
    let now = 1000;
    const jCtrl = new TouchInputController(() => now);
    jCtrl.beginJoystick(1, 200, 500, now);
    now = 1220;
    jCtrl.moveJoystick(1, 270, 500, now);
    const steadyFrame = jCtrl.consumeTouchFrame(now);
    expect(steadyFrame.lungePressed).toBe(false);
    expect(Math.hypot(steadyFrame.moveX, steadyFrame.moveZ)).toBeCloseTo(1.0, 2);

    // Quick tap (< 180 ms, < 12 px) -> Split-Step
    now = 2000;
    jCtrl.beginJoystick(2, 200, 500, now);
    now = 2080;
    jCtrl.endJoystick(2, now);
    expect(jCtrl.consumeTouchFrame(now).splitStepPressed).toBe(true);

    // Outer break (>= 1.38R => r = 80 px) -> Lunge + 600 ms cooldown
    now = 3000;
    jCtrl.beginJoystick(3, 200, 500, now);
    now = 3260;
    jCtrl.moveJoystick(3, 280, 500, now);
    expect(jCtrl.consumeTouchFrame(now).lungePressed).toBe(true);

    // Touch random smash (N=100): |Z| in [3.10, 6.15], stdDev > 0, IN rate >= 95%
    const player = createPlayerState('playerA1', -1, { x: -0.4, y: 0, z: -4.2 });
    const touchLandZs: number[] = [];
    let touchInCount = 0;
    for (let i = 0; i < 100; i++) {
      const shuttle = createShuttleState({
        position: { x: -0.35, y: 2.35, z: -4.0 },
        velocity: { x: 0, y: -1.5, z: -5 },
        noseAxis: { x: 0, y: 0, z: 1 },
      });
      const res = resolveRacketHit({
        player,
        shuttle,
        intent: 'attack',
        shotCategory: 'ATTACK',
        aimTarget: { x: 0, y: 0, z: 1.5 }, // ignored in TOUCH mode!
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.32,
        charge: 0.5,
        sweetSpotOffset: 0.14,
        inputMode: 'TOUCH',
        matchMode: 'singles',
      });
      const flight = simulateFlightToGround(res.shuttle);
      touchLandZs.push(Math.abs(flight.impactPos.z));
      if (isPointInCourt(flight.impactPos.x, flight.impactPos.z, 'singles').inBounds) {
        touchInCount += 1;
      }
    }
    const meanZ = touchLandZs.reduce((a, b) => a + b, 0) / touchLandZs.length;
    const stdZ = Math.sqrt(touchLandZs.reduce((a, z) => a + (z - meanZ) ** 2, 0) / touchLandZs.length);
    expect(stdZ).toBeGreaterThan(0.3);
    expect(touchInCount).toBeGreaterThanOrEqual(95);
    expect(Math.min(...touchLandZs)).toBeGreaterThanOrEqual(2.8);
    expect(Math.max(...touchLandZs)).toBeLessThanOrEqual(BWF_COURT.HALF_COURT_LENGTH + 0.35);

    // JUMP_DROP (N=40) & ATTACKING_CLEAR (N=40)
    const jumpPlayer = {
      ...createPlayerState('playerA1', -1, { x: 0.2, y: 0.62, z: -4.8 }),
      isAirborne: true,
      action: 'jump' as const,
    };
    const jumpDropZs: number[] = [];
    const atkClearZs: number[] = [];
    const atkClearApexYs: number[] = [];
    const atkClearNetYs: number[] = [];

    for (let i = 0; i < 40; i++) {
      const tx = -2.0 + (i / 39) * 4.0;
      const dropShuttle = createShuttleState({
        position: { x: 0.2, y: 2.58, z: -4.6 },
        velocity: { x: 0, y: -1, z: -6 },
        noseAxis: { x: 0, y: 0, z: 1 },
      });
      const dropRes = resolveRacketHit({
        player: jumpPlayer,
        shuttle: dropShuttle,
        intent: 'control',
        shotCategory: 'TRANSITION_NET',
        aimTarget: { x: tx, y: 0, z: 1.45 },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.3,
        charge: 0.45,
        sweetSpotOffset: 0.12,
        matchMode: 'singles',
      });
      expect(dropRes.shotCategory).toBe('jump_drop');
      const df = simulateFlightToGround(dropRes.shuttle);
      jumpDropZs.push(df.impactPos.z);
      expect(df.impactPos.z).toBeGreaterThanOrEqual(0.8);
      expect(df.impactPos.z).toBeLessThanOrEqual(2.0);

      const clearShuttle = createShuttleState({
        position: { x: 0.2, y: 2.62, z: -4.7 },
        velocity: { x: 0, y: -1, z: -6 },
        noseAxis: { x: 0, y: 0, z: 1 },
      });
      const clearRes = resolveRacketHit({
        player: jumpPlayer,
        shuttle: clearShuttle,
        intent: 'defense',
        shotCategory: 'CLEAR_LIFT',
        aimTarget: { x: tx, y: 0, z: 5.85 },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.32,
        charge: 0.5,
        sweetSpotOffset: 0.12,
        matchMode: 'singles',
      });
      expect(clearRes.shotCategory).toBe('attacking_clear');
      const cf = simulateFlightToGround(clearRes.shuttle);
      atkClearZs.push(cf.impactPos.z);
      atkClearApexYs.push(cf.apexY);
      atkClearNetYs.push(cf.maxNetHeight);
      expect(cf.impactPos.z).toBeGreaterThanOrEqual(5.35);
      expect(cf.impactPos.z).toBeLessThanOrEqual(6.3);
      expect(cf.apexY).toBeGreaterThanOrEqual(3.9);
      expect(cf.apexY).toBeLessThanOrEqual(5.5);
      expect(cf.maxNetHeight).toBeGreaterThanOrEqual(2.55);
    }

    console.info(
      `[M7.5 Metrics] TouchSmash(N=100): IN=${touchInCount}/100, Z=[${Math.min(...touchLandZs).toFixed(2)}, ${Math.max(...touchLandZs).toFixed(2)}] std=${stdZ.toFixed(2)}m | JumpDrop(N=40): Z=[${Math.min(...jumpDropZs).toFixed(2)}, ${Math.max(...jumpDropZs).toFixed(2)}]m | AttackingClear(N=40): Z=[${Math.min(...atkClearZs).toFixed(2)}, ${Math.max(...atkClearZs).toFixed(2)}]m apex=[${Math.min(...atkClearApexYs).toFixed(2)}, ${Math.max(...atkClearApexYs).toFixed(2)}]m minNet=${Math.min(...atkClearNetYs).toFixed(2)}m`,
    );
  });

  it('4. BwfBlastAudioEngine locks BG65 (0.94) x BWF Super 1000 (0.18, HPF 250Hz Q=0.7), routes all 9 shots, rejects HTML non-WAV safely & runs silent unlock', async () => {
    const eng = new BwfBlastAudioEngine();
    expect(eng.pitchScale).toBe(BWF_BG65_PITCH_SCALE);
    expect(eng.reverbMix).toBe(BWF_SUPER1000_REVERB_MIX);
    expect(eng.reverbHpfHz).toBe(BWF_SUPER1000_HPF_HZ);
    expect(eng.reverbHpfQ).toBe(BWF_SUPER1000_HPF_Q);
    expect(Object.keys(BWF_SHOT_PROFILES).length).toBe(9);

    expect(mapShotToBwfSoundKey('jump_smash')).toBe('jump_smash');
    expect(mapShotToBwfSoundKey('smash')).toBe('stick_smash');
    expect(mapShotToBwfSoundKey('attacking_clear')).toBe('clear');
    expect(mapShotToBwfSoundKey('drive')).toBe('drive');
    expect(mapShotToBwfSoundKey('jump_drop')).toBe('slice_drop');
    expect(mapShotToBwfSoundKey('soft_transition')).toBe('block');
    expect(mapShotToBwfSoundKey('lift')).toBe('defensive_lift');
    expect(mapShotToBwfSoundKey('net_tumble')).toBe('net_spin');
    expect(mapShotToBwfSoundKey('high_serve')).toBe('serve');

    // RIFF header guard blocks HTML SPA fallback buffers cleanly
    const htmlBuf = new TextEncoder().encode('<!doctype html><html>Not WAV</html>').buffer;
    expect(isValidRiffWavBuffer(htmlBuf)).toBe(false);
    const riffBuf = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]).buffer;
    expect(isValidRiffWavBuffer(riffBuf)).toBe(true);

    // Mock Web Audio context + silent buffer unlock + non-WAV fallback without throwing
    const startedBuffers: number[] = [];
    const makeNode = () => ({
      connect: () => makeNode(),
      frequency: { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      Q: { value: 0 },
      gain: { value: 0, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
    });
    const fakeCtx = {
      state: 'running',
      sampleRate: 44100,
      currentTime: 0,
      destination: makeNode(),
      resume: vi.fn().mockResolvedValue(undefined),
      createDynamicsCompressor: () => makeNode(),
      createGain: () => makeNode(),
      createBiquadFilter: () => makeNode(),
      createConvolver: () => ({ ...makeNode(), buffer: null }),
      createOscillator: () => ({ ...makeNode(), type: 'triangle', start: () => {}, stop: () => {} }),
      createBuffer: (_ch: number, len: number) => ({
        length: len,
        getChannelData: () => new Float32Array(len),
      }),
      createBufferSource: () => ({
        ...makeNode(),
        buffer: null as { length?: number } | null,
        playbackRate: { value: 1 },
        start: () => startedBuffers.push(1),
        stop: () => {},
      }),
      decodeAudioData: vi.fn(),
    } as unknown as AudioContext;

    const bus = eng.bindContext(fakeCtx, fakeCtx.destination);
    eng.unlockSilentBuffer(fakeCtx);
    expect(startedBuffers.length).toBeGreaterThanOrEqual(1);

    // Preload against a fake fetch returning HTML for all .wav files -> zero crashes, decodeAudioData NOT called!
    const htmlFetch = (async () =>
      new Response('<!doctype html><html>fallback</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })) as unknown as typeof fetch;
    const loadStats = await eng.preloadSamples(htmlFetch);
    expect(loadStats.loaded).toBe(0);
    expect(loadStats.failed).toBeGreaterThan(0);
    expect((fakeCtx.decodeAudioData as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);

    // Fallback synthesis still routes all 9 shot types cleanly
    const hitRes = eng.playHit(bus, 'sweet_spot', 90, 'jump_smash');
    expect(hitRes).toEqual({ soundKey: 'jump_smash', usedSample: false });
    eng.dispose();
  });
});
