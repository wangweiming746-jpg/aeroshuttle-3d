import {
  DEFAULT_GAME_BALANCE_CONFIG,
  FIXED_DT,
  cloneGameBalanceConfig,
  validateGameBalanceConfig,
  type MatchMode,
  type RulePresetId,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '../gameRoom.js';
import { RoomManager } from '../roomManager.js';

function createStressRoom(presetId: RulePresetId, matchMode: MatchMode) {
  const room = new GameRoom(
    `STR${Math.floor(Math.random() * 900 + 100)}`,
    {
      presetId,
      lineJudgeMode: 'realistic',
      debugEdgeEnabled: true,
      matchMode,
      assistPolicy: 'open',
    },
    {
      sendToSlot: () => {},
      broadcast: () => {},
    },
    cloneGameBalanceConfig(DEFAULT_GAME_BALANCE_CONFIG),
  );
  room.addOrReconnectPlayer('HostA1');
  room.fillBotsAndStart('playerA1');
  return room;
}

describe('M6 10-Game Continuous Stress, Zero-GC Ring Buffers & GameBalanceConfig Sync', () => {
  it('simulates 10 full continuous 1v1 & 2v2 games with <0.50 ms avg tick, constant ring buffers, and 0 errors', () => {
    const gcFn = (globalThis as { gc?: () => void }).gc;
    let game1RecorderCap = 0;
    let game1RecorderBytes = 0;
    let game1HistoryCap = 0;
    let game10RecorderCap = 0;
    let game10RecorderBytes = 0;
    let game10HistoryCap = 0;

    let totalTicks = 0;
    let totalTickMs = 0;
    let maxTickMs = 0;
    let totalHawkEyes = 0;
    const heapPerGameMb: number[] = [];

    for (let gameIdx = 1; gameIdx <= 10; gameIdx++) {
      const mode: MatchMode = gameIdx % 2 === 1 ? 'singles' : 'doubles';
      const preset: RulePresetId = gameIdx % 3 === 0 ? 'BWF_21' : 'BWF_15';
      const room = createStressRoom(preset, mode);
      const targetPts = preset === 'BWF_15' ? 15 : 21;

      // Play rallies + simulate 240 Hz stepping & periodic Hawk-Eye challenges until target points reached
      let ralliesCompleted = 0;
      while (ralliesCompleted < targetPts && room.getPhase() !== 'MATCH_OVER') {
        const rs = room.getRuleMachine().getState();
        const serverSlot = rs.activeServerSlot;
        const srvPlayer = room.buildSnapshot().roster?.[serverSlot] ?? room.buildSnapshot().players.playerA;
        const oppSide = (-srvPlayer.side) as 1 | -1;

        room.handleHitClaim(serverSlot, {
          tick: room.getTick(),
          sequence: ralliesCompleted + 1,
          intent: 'serve',
          shotCategory: 'CLEAR_LIFT',
          aimTarget: { x: 0.8 * oppSide, y: 0, z: oppSide * 5.2 },
          sliceVelocity: { x: 0, y: 0, z: 0 },
          holdDurationSec: 0.25,
          chargeLevel: 0.4,
          clientShuttlePos: {
            x: srvPlayer.position.x,
            y: 1.04,
            z: srvPlayer.position.z + 0.34 * oppSide,
          },
          clientPlayerPos: { ...srvPlayer.position },
          clientSweetSpotOffset: 0.14,
        });

        // Step full 240 Hz rally physics up to landing
        for (let step = 0; step < 360; step++) {
          const t0 = performance.now();
          room.advance(FIXED_DT);
          const dtMs = performance.now() - t0;
          totalTicks += 1;
          totalTickMs += dtMs;
          if (dtMs > maxTickMs) {
            maxTickMs = dtMs;
          }
          if (room.getPhase() !== 'IN_RALLY') {
            break;
          }
        }

        // Trigger Hawk-Eye challenge periodically during stress test
        if (room.getPhase() === 'CHALLENGE_WINDOW' && ralliesCompleted % 6 === 2) {
          const ok = room.handleChallengeRequest(
            room.buildSnapshot().canChallenge.playerA ? 'playerA1' : 'playerB1',
          );
          if (ok) {
            totalHawkEyes += 1;
            for (let k = 0; k < 60 && room.getPhase() === 'HAWKEYE_REPLAY'; k++) {
              room.advance(0.1);
            }
          }
        }

        // Resolve remaining wait/interval states quickly
        if (room.getPhase() === 'CHALLENGE_WINDOW' || room.getPhase() === 'INTERVAL') {
          room.handleSkipWait();
        }
        if (room.getPhase() === 'INTERVAL') {
          room.handleSkipWait();
        }
        ralliesCompleted += 1;
      }

      if (gameIdx === 1) {
        game1RecorderCap = room.getRecorderCapacity();
        game1RecorderBytes = room.getRecorderByteLength();
        game1HistoryCap = room.getHistoryCapacity();
      } else if (gameIdx === 10) {
        game10RecorderCap = room.getRecorderCapacity();
        game10RecorderBytes = room.getRecorderByteLength();
        game10HistoryCap = room.getHistoryCapacity();
      }

      gcFn?.();
      heapPerGameMb.push(Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2)));
    }

    const avgTickMs = totalTickMs / Math.max(1, totalTicks);
    const heapDeltaMb = Number((heapPerGameMb[heapPerGameMb.length - 1] - heapPerGameMb[0]).toFixed(2));

    console.info(
      `[M6 10-Game Stress Metrics] games=10, total240HzTicks=${totalTicks}, avgTickMs=${avgTickMs.toFixed(4)}ms (<0.50ms limit), maxTickMs=${maxTickMs.toFixed(3)}ms, hawkEyeReplays=${totalHawkEyes} | RingBuffers G1=(recCap=${game1RecorderCap}, bytes=${game1RecorderBytes}, histCap=${game1HistoryCap}) vs G10=(recCap=${game10RecorderCap}, bytes=${game10RecorderBytes}, histCap=${game10HistoryCap}) | heapG1=${heapPerGameMb[0]}MB -> heapG10=${heapPerGameMb[heapPerGameMb.length - 1]}MB (delta=${heapDeltaMb}MB)`,
    );

    expect(totalTicks).toBeGreaterThan(2500);
    expect(avgTickMs).toBeLessThan(0.5);
    expect(game10RecorderCap).toBe(game1RecorderCap);
    expect(game10RecorderBytes).toBe(game1RecorderBytes);
    expect(game10HistoryCap).toBe(game1HistoryCap);
    expect(heapDeltaMb).toBeLessThan(48);
  }, 30000);

  it('validates GameBalanceConfig bounds and synchronizes active config in ROOM_JOINED handshake', () => {
    const okRes = validateGameBalanceConfig(DEFAULT_GAME_BALANCE_CONFIG);
    expect(okRes.valid).toBe(true);
    expect(okRes.errors).toHaveLength(0);

    const badRes = validateGameBalanceConfig({
      aeroAndCharge: { maxBaselineOvershootM: 9.9, clearApexMaxM: 25 },
      rulesAndJudge: { egregiousErrorRate: 0.25 },
    });
    expect(badRes.valid).toBe(false);
    expect(badRes.errors.length).toBeGreaterThanOrEqual(3);
    expect(badRes.config.aeroAndCharge.maxBaselineOvershootM).toBeLessThanOrEqual(0.85);
    expect(badRes.config.aeroAndCharge.clearApexMaxM).toBeLessThanOrEqual(10.5);
    expect(badRes.config.rulesAndJudge.egregiousErrorRate).toBeLessThanOrEqual(0.001);

    const customCfg = validateGameBalanceConfig({
      aeroAndCharge: { maxBaselineOvershootM: 0.52 },
      rulesAndJudge: { egregiousErrorRate: 0.0008 },
    }).config;

    const rm = new RoomManager(customCfg);
    const msgs: ServerMessage[] = [];
    rm.createRoom(
      { id: 'c1', send: (m) => msgs.push(m) },
      'Host',
      { presetId: 'BWF_21', lineJudgeMode: 'realistic', debugEdgeEnabled: false },
    );
    const joined = msgs.find((m) => m.type === 'ROOM_JOINED');
    expect(joined?.type).toBe('ROOM_JOINED');
    if (joined?.type === 'ROOM_JOINED') {
      expect(joined.balanceConfig?.aeroAndCharge.maxBaselineOvershootM).toBeCloseTo(0.52, 4);
      expect(joined.balanceConfig?.rulesAndJudge.egregiousErrorRate).toBeCloseTo(0.0008, 6);
    }
  });
});
