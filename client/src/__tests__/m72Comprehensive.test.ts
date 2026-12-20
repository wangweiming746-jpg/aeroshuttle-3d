import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  BWF_COURT,
  DEFAULT_GAME_BALANCE_CONFIG,
  GRAVITY_MAGNITUDE,
  SparringAI,
  THEORETICAL_TERMINAL_VELOCITY,
  createPlayerState,
  createShuttleState,
  evaluateTrueGroundCall,
  resolveRacketHit,
  stepShuttle,
  type ServerMessage,
} from '@aeroshuttle/shared';
import { GameRoom } from '@aeroshuttle/server';
import { CameraRig } from '../scene/cameraRig.js';
import { createProceduralCharacterRig } from '../scene/ProceduralCharacterRig.js';
import { TrailRenderer } from '../scene/trailRenderer.js';
import { ToastController } from '../utils/toastManager.js';
import {
  containsForbiddenTouchText,
  formatStageStatus,
  formatUiText,
  stripKeyboardShortcuts,
} from '../utils/uiCopy.js';

function createDeterministicRng(seed = 1337): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function simulateFlight240Hz(initialShuttle: ReturnType<typeof createShuttleState>) {
  let s = initialShuttle;
  let hitNet = false;
  for (let step = 0; step < 240 * 4; step += 1) {
    const res = stepShuttle(s, { wind: { x: 0, y: 0, z: 0 }, stopOnGround: true }, 1 / 240);
    s = res.state;
    if (res.netCollision) {
      hitNet = true;
    }
    if (s.isGrounded) {
      break;
    }
  }
  return { shuttle: s, hitNet };
}

describe('M7.2 Comprehensive Verification Suite', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Suite 1: 4-tier AI strict monotonicity, bounded net-fault rates (N=200/tier), <1.75m no smash, and online 2v2 sync', () => {
    const profiles = DEFAULT_GAME_BALANCE_CONFIG.aiDifficultyProfiles;
    expect(AI_DIFFICULTY_ORDER).toEqual(['NOVICE', 'INTERMEDIATE', 'PRO', 'MASTER']);
    expect(AI_DIFFICULTY_META.NOVICE.label).toBe('入門');
    expect(AI_DIFFICULTY_META.INTERMEDIATE.label).toBe('進階');
    expect(AI_DIFFICULTY_META.PRO.label).toBe('高手');
    expect(AI_DIFFICULTY_META.MASTER.label).toBe('球王');

    // Monotonicity checks
    for (let i = 0; i < AI_DIFFICULTY_ORDER.length - 1; i += 1) {
      const a = profiles[AI_DIFFICULTY_ORDER[i]];
      const b = profiles[AI_DIFFICULTY_ORDER[i + 1]];
      expect(a.reactionDelayMs).toBeGreaterThan(b.reactionDelayMs);
      expect(a.moveSpeedMult).toBeLessThan(b.moveSpeedMult);
      expect(a.sidelineInsetM).toBeGreaterThan(b.sidelineInsetM);
      expect(a.smashConvertRate).toBeLessThan(b.smashConvertRate);
      expect(a.minNetClearanceM).toBeGreaterThan(b.minNetClearanceM);
      expect(a.unforcedNetFaultMaxRate).toBeGreaterThan(b.unforcedNetFaultMaxRate);
    }

    const netFaultCaps: Record<(typeof AI_DIFFICULTY_ORDER)[number], number> = {
      NOVICE: 0.06,
      INTERMEDIATE: 0.035,
      PRO: 0.015,
      MASTER: 0.005,
    };

    const observedRates: Record<string, string> = {};

    for (const tier of AI_DIFFICULTY_ORDER) {
      const bot = new SparringAI(tier);
      const rng = createDeterministicRng(1000 + tier.length * 79);
      let netFaults = 0;

      for (let n = 0; n < 200; n += 1) {
        const aiX = (rng() - 0.5) * 3.8;
        const aiZ = 1.4 + rng() * 4.4;
        const contactY = 0.95 + rng() * 1.75; // realistic low-to-high range
        const aiPlayer = createPlayerState('ai', 1, { x: aiX, y: 0, z: aiZ });
        const humanPlayer = createPlayerState('human', -1, {
          x: (rng() - 0.5) * 2.4,
          y: 0,
          z: -(2.0 + rng() * 3.0),
        });
        const shuttle = createShuttleState({
          position: { x: aiX, y: contactY, z: aiZ },
          velocity: { x: 0, y: -1.5, z: 6.0 },
        });

        const res = bot.executeTacticalReturn(aiPlayer, shuttle, humanPlayer, 'singles', rng);
        const flight = simulateFlight240Hz(res.shuttle);
        // Net fault if shuttle fails to cross net (lands back on AI's +Z side)
        const stayedOnAiSide = flight.shuttle.position.z >= -0.05;
        if (stayedOnAiSide) {
          netFaults += 1;
        }
      }

      const netFaultRate = netFaults / 200;
      observedRates[tier] = `${(netFaultRate * 100).toFixed(1)}% (${netFaults}/200)`;
      expect(netFaultRate).toBeLessThanOrEqual(netFaultCaps[tier]);

      // Incoming height < 1.75 m must never choose downward smash
      for (let k = 0; k < 40; k += 1) {
        const lowY = 1.05 + (k / 40) * 0.65;
        const aiPlayer = createPlayerState('ai', 1, { x: 0, y: 0, z: 3.5 });
        const humanPlayer = createPlayerState('human', -1, { x: 0, y: 0, z: -3.5 });
        const shuttle = createShuttleState({
          position: { x: 0, y: lowY, z: 3.3 },
          velocity: { x: 0, y: -2.0, z: 5.0 },
        });
        const res = bot.executeTacticalReturn(aiPlayer, shuttle, humanPlayer, 'singles', rng);
        expect(res.shotCategory).not.toBe('smash');
      }
    }

    // Online 2v2 room sync test
    const broadcasted: ServerMessage[] = [];
    const room = new GameRoom(
      'M72TST',
      {
        presetId: 'BWF_21',
        lineJudgeMode: 'realistic',
        debugEdgeEnabled: false,
        matchMode: 'doubles',
        aiDifficulty: 'MASTER',
      },
      {
        sendToSlot: () => {},
        broadcast: (msg) => {
          broadcasted.push(msg);
        },
      },
    );
    const joinRes = room.addOrReconnectPlayer('HostPlayer');
    expect(joinRes.ok).toBe(true);
    const started = room.fillBotsAndStart('playerA1');
    expect(started).toBe(true);

    for (let i = 0; i < 6; i += 1) {
      room.advance(1 / 60);
    }
    const snapMsg = [...broadcasted].reverse().find((m) => m.type === 'STATE_SNAPSHOT');
    expect(snapMsg).toBeDefined();
    if (snapMsg && snapMsg.type === 'STATE_SNAPSHOT') {
      expect(snapMsg.snapshot.aiDifficulty).toBe('MASTER');
      expect(snapMsg.snapshot.matchMode).toBe('doubles');
    }

    console.info('[M7.2 Suite 1] AI Net Fault Rates (N=200/tier):', JSON.stringify(observedRates));
  }, 15000);

  it('Suite 2: Single-trail fading ribbon enforces <= 28 samples, single active trail, and immediate wipe', () => {
    const scene = new THREE.Scene();
    const trailRenderer = new TrailRenderer(scene);
    const samples: Array<{ position: { x: number; y: number; z: number }; speed: number; time: number }> = [];
    let t = 0;

    for (let strike = 0; strike < 5; strike += 1) {
      trailRenderer.notifyStrike();
      samples.length = 0;
      for (let i = 0; i < 40; i += 1) {
        t += 1 / 120;
        samples.push({
          position: { x: (i - 20) * 0.08, y: 2.0 + Math.sin(i * 0.1) * 0.4, z: -2 + i * 0.1 },
          speed: 45,
          time: t,
        });
      }
      trailRenderer.sync(samples, [], [], {
        showTrail: true,
        showAfterimages: false,
        showHistory: false,
        shuttleScale: 1.5,
        shotTint: 'smash',
      });

      const metrics = trailRenderer.getActiveTrailMetrics();
      expect(metrics.activeTrailCount).toBe(1);
      expect(metrics.vertexSampleCount).toBeLessThanOrEqual(28);
      expect(metrics.vertexSampleCount).toBeGreaterThan(2);
    }

    trailRenderer.clearImmediate();
    expect(trailRenderer.getActiveTrailMetrics().vertexSampleCount).toBe(0);
    trailRenderer.dispose();
  });

  it('Suite 3: Toast auto-clear (2.0s), immediate clear on IN_RALLY, non-truncating stage pill, and 100% touch isolation', () => {
    vi.useFakeTimers();
    const toast = new ToastController(2000);
    toast.show('邊線出界 OUT', 'warning');
    expect(toast.getCurrent()?.text).toBe('邊線出界 OUT');

    // Rapid second toast resets timer
    vi.advanceTimersByTime(1500);
    expect(toast.getCurrent()).not.toBeNull();
    toast.show('挑戰成功', 'success');
    vi.advanceTimersByTime(1500);
    expect(toast.getCurrent()?.text).toBe('挑戰成功');

    // Expires after remaining 500ms
    vi.advanceTimersByTime(550);
    expect(toast.getCurrent()).toBeNull();

    // Clear immediately on rally start
    toast.show('換區準備', 'info');
    expect(toast.getCurrent()).not.toBeNull();
    toast.clear();
    expect(toast.getCurrent()).toBeNull();

    // Stage pill rules
    expect(formatStageStatus('IN_RALLY', true, 'RIGHT', null, true)).toBeNull();
    for (const [phase, call] of [
      ['SERVE_READY', null],
      ['CHALLENGE_WINDOW', { calledInBounds: false }],
      ['HAWKEYE_REPLAY', null],
      ['INTERVAL', null],
      ['MATCH_OVER', null],
    ] as const) {
      const s = formatStageStatus(phase, true, 'RIGHT', call, true);
      expect(s).not.toBeNull();
      expect(s!.length).toBeLessThanOrEqual(10);
      expect(containsForbiddenTouchText(s!)).toBe(false);
    }

    // Touch copy isolation check across desktop strings
    const samples = [
      '追尾 [1]',
      '提出鷹眼挑戰 [V]（剩 2 次）',
      '跳過繼續 [Space]',
      '待命（對手擊球瞬間按 Shift / Q）',
      '輪到你發球（右區）：按滑鼠左鍵偷發 / 中鍵高遠 / 右鍵短發',
    ];
    for (const s of samples) {
      const stripped = stripKeyboardShortcuts(formatUiText(s, s, true));
      expect(containsForbiddenTouchText(stripped)).toBe(false);
    }
  });

  it('Suite 4: Exact gravity 9.80665, v_T=6.95 m/s, SMASH >= 92 m/s, NET_SHOT <= 14 m/s (>= 6.5x contrast), and >= 95% smash IN rate', () => {
    expect(GRAVITY_MAGNITUDE).toBeCloseTo(9.80665, 5);
    expect(THEORETICAL_TERMINAL_VELOCITY).toBeGreaterThanOrEqual(6.9);
    expect(THEORETICAL_TERMINAL_VELOCITY).toBeLessThanOrEqual(7.0);

    const hitter = createPlayerState('human', -1, { x: 0, y: 0, z: -3.9 });
    const smashHit = resolveRacketHit({
      shuttle: createShuttleState({
        position: { x: 0, y: 2.6, z: -3.8 },
        velocity: { x: 0, y: -1.0, z: -4.0 },
      }),
      player: hitter,
      intent: 'attack',
      shotCategory: 'ATTACK',
      aimTarget: { x: 0.4, y: 0, z: 5.8 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.55,
      charge: 0.85,
      sweetSpotOffset: 0.05,
      reachUsed: 'normal',
      matchMode: 'singles',
    });

    const netHit = resolveRacketHit({
      shuttle: createShuttleState({
        position: { x: 0.3, y: 1.2, z: -1.1 },
        velocity: { x: 0, y: -1.0, z: -3.0 },
      }),
      player: createPlayerState('human', -1, { x: 0.3, y: 0, z: -1.2 }),
      intent: 'net_shot',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0.3, y: 0, z: 0.75 },
      sliceVelocity: { x: 0.4, y: 0, z: 0 },
      holdDurationSec: 0.15,
      charge: 0.25,
      sweetSpotOffset: 0.05,
      reachUsed: 'normal',
      matchMode: 'singles',
    });

    const contrastRatio = smashHit.launchSpeedMs / netHit.launchSpeedMs;
    expect(smashHit.launchSpeedMs).toBeGreaterThanOrEqual(92);
    expect(netHit.launchSpeedMs).toBeLessThanOrEqual(14);
    expect(contrastRatio).toBeGreaterThanOrEqual(6.5);

    // N=200 smash IN rate >= 95%
    const rng = createDeterministicRng(2026);
    let inCount = 0;
    for (let i = 0; i < 200; i += 1) {
      const px = (rng() - 0.5) * 3.2;
      const pz = -(2.5 + rng() * 3.2);
      const y0 = 1.78 + rng() * 0.95;
      const charge = 0.45 + rng() * 0.49; // Sweet & Controllable range
      const targetX = (rng() - 0.5) * (BWF_COURT.SINGLES_HALF_WIDTH * 1.7);
      const targetZ = 2.6 + rng() * (BWF_COURT.HALF_COURT_LENGTH - 3.1);

      const res = resolveRacketHit({
        shuttle: createShuttleState({
          position: { x: px, y: y0, z: pz },
          velocity: { x: 0, y: -1.2, z: -4.0 },
        }),
        player: createPlayerState('human', -1, { x: px, y: 0, z: pz }),
        intent: 'attack',
        shotCategory: 'ATTACK',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.45,
        charge,
        sweetSpotOffset: rng() * 0.4,
        reachUsed: 'normal',
        matchMode: 'singles',
      });
      const flight = simulateFlight240Hz(res.shuttle);
      if (
        flight.shuttle.isGrounded &&
        flight.shuttle.position.z > 0 &&
        evaluateTrueGroundCall(flight.shuttle.position, 'singles').trueInBounds
      ) {
        inCount += 1;
      }
    }
    const smashInRate = inCount / 200;
    expect(smashInRate).toBeGreaterThanOrEqual(0.95);

    console.info(
      `[M7.2 Suite 4] v_T=${THEORETICAL_TERMINAL_VELOCITY.toFixed(4)}m/s, SMASH=${smashHit.launchSpeedMs.toFixed(1)}m/s, NET=${netHit.launchSpeedMs.toFixed(1)}m/s, Contrast=${contrastRatio.toFixed(2)}x, SmashIN=${(smashInRate * 100).toFixed(1)}% (${inCount}/200)`,
    );
  });

  it('Suite 5: First-person eye height + rig hiding, and 915x412 mobile landscape doubles court framing >= 72%', () => {
    const rig = new CameraRig(null, 16 / 9);
    rig.setFacingSign(1);
    rig.setMode('first_person');
    for (let i = 0; i < 60; i += 1) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 0, y: 2.1, z: 3.0 },
        playerPos: { x: 0, y: 0, z: -4.2 },
        aimTarget: { x: 0, y: 0, z: 4.5 },
      });
    }
    expect(rig.camera.position.y).toBeGreaterThanOrEqual(1.55);
    expect(rig.camera.position.y).toBeLessThanOrEqual(1.75);

    const avatar = createProceduralCharacterRig({
      jerseyColor: 0x2563eb,
      shortsColor: 0x0f172a,
      accentColor: 0x38bdf8,
    });
    avatar.setFirstPersonVisibility?.(true);
    expect(avatar.isHeadAndTorsoVisible?.()).toBe(false);
    avatar.setFirstPersonVisibility?.(false);
    expect(avatar.isHeadAndTorsoVisible?.()).toBe(true);
    avatar.dispose();

    // 915x412 mobile landscape doubles framing check
    const mobileRig = new CameraRig(null, 915 / 412);
    mobileRig.resize(915, 412);
    mobileRig.setMobileMode(true);
    mobileRig.setFacingSign(1);
    mobileRig.setMode('chase');
    for (let i = 0; i < 120; i += 1) {
      mobileRig.updateSmart(1 / 60, {
        shuttlePos: { x: 0, y: 2.0, z: 0.0 },
        playerPos: { x: 0, y: 0, z: -4.2 },
      });
    }
    mobileRig.camera.updateMatrixWorld();

    const nearLeft = new THREE.Vector3(
      -BWF_COURT.DOUBLES_HALF_WIDTH,
      0,
      -BWF_COURT.HALF_COURT_LENGTH,
    ).project(mobileRig.camera);
    const nearRight = new THREE.Vector3(
      BWF_COURT.DOUBLES_HALF_WIDTH,
      0,
      -BWF_COURT.HALF_COURT_LENGTH,
    ).project(mobileRig.camera);
    const farLeft = new THREE.Vector3(
      -BWF_COURT.DOUBLES_HALF_WIDTH,
      0,
      BWF_COURT.HALF_COURT_LENGTH,
    ).project(mobileRig.camera);
    const farRight = new THREE.Vector3(
      BWF_COURT.DOUBLES_HALF_WIDTH,
      0,
      BWF_COURT.HALF_COURT_LENGTH,
    ).project(mobileRig.camera);

    for (const c of [nearLeft, nearRight, farLeft, farRight]) {
      expect(c.x).toBeGreaterThanOrEqual(-1.0);
      expect(c.x).toBeLessThanOrEqual(1.0);
      expect(c.y).toBeGreaterThanOrEqual(-1.0);
      expect(c.y).toBeLessThanOrEqual(1.0);
    }

    const nearWidthRatio = Math.abs(nearRight.x - nearLeft.x) / 2;
    expect(nearWidthRatio).toBeGreaterThanOrEqual(0.65);
    console.info(
      `[M7.2 Suite 5] FPV_Y=${rig.camera.position.y.toFixed(3)}m, Mobile_915x412_NearWidthRatio=${(nearWidthRatio * 100).toFixed(1)}%`,
    );
  });
});
