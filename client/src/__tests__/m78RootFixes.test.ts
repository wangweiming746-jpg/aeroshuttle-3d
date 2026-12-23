import {
  BWF_COURT,
  FIXED_DT,
  SparringAI,
  computeDistanceToActiveOuterLineMm,
  createPlayerState,
  createShuttleState,
  evaluateTrueGroundCall,
  isHawkEyeEligibleCall,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
} from '@aeroshuttle/shared';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BWF_ALL_WAV_URLS,
  BWF_HIT_DEBOUNCE_MS,
  BWF_MAX_RESONANCE_Q,
  BWF_SHOT_PROFILES,
  BWF_SMASH_LOW_DECAY_MS,
  BwfBlastAudioEngine,
} from '../audio/BwfBlastAudioEngine.js';
import { ChargeArcHUD } from '../components/ChargeArcHUD.js';
import { HawkEyePromptBar } from '../components/HawkEyePromptBar.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import {
  CAMERA_PRESET_SUMMARY,
  CAMERA_SAFE_BOUNDS,
  CameraRig,
  clampCameraToArenaSafeBounds,
  clampShuttleTrackTarget,
  getCameraRollRad,
  getEndBleacherMinCameraY,
} from '../scene/cameraRig.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');
const CLIENT_PUBLIC_ROOT = path.resolve(CLIENT_ROOT, '../public');

function deterministicUnit(idx: number, salt: number): number {
  const x = Math.sin((idx + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function createFakeAudioContext() {
  const createdNodes: Array<{ kind: string }> = [];
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  });
  const makeNode = (kind: string) => {
    const node = {
      kind,
      type: 'peaking',
      frequency: makeParam(0),
      Q: makeParam(1),
      gain: makeParam(1),
      threshold: makeParam(-14),
      knee: makeParam(12),
      ratio: makeParam(4),
      attack: makeParam(0.003),
      release: makeParam(0.12),
      playbackRate: makeParam(1),
      buffer: null,
      connect: (dest: unknown) => dest,
      start: () => {},
      stop: () => {},
    };
    createdNodes.push(node);
    return node;
  };
  const ctx = {
    state: 'running' as const,
    currentTime: 0,
    sampleRate: 44100,
    destination: makeNode('destination'),
    createDynamicsCompressor: () => makeNode('compressor'),
    createGain: () => makeNode('gain'),
    createBiquadFilter: () => makeNode('filter'),
    createConvolver: () => makeNode('convolver'),
    createBufferSource: () => makeNode('bufferSource'),
    createBuffer: (_ch: number, len: number, sr: number) => ({
      length: len,
      sampleRate: sr,
      getChannelData: () => new Float32Array(len),
    }),
    decodeAudioData: async () => ({}),
    resume: async () => {},
  };
  return { ctx: ctx as unknown as AudioContext, createdNodes };
}

describe('M7.8 Root Fixes Verification Suite', () => {
  it('1. (CAM-SWAP) Swaps CHASE <- M7.7 HEAD broadcast and restores BROADCAST <- M7.6 broadcast', () => {
    const desktopRig = new CameraRig(null, 16 / 9);
    desktopRig.setFacingSign(1);
    desktopRig.setMode('chase');
    expect(desktopRig.camera.position.y).toBeCloseTo(6.2, 2);
    expect(desktopRig.camera.position.z).toBeCloseTo(-12.4, 2);
    expect(desktopRig.camera.fov).toBeCloseTo(46, 2);

    desktopRig.setMode('broadcast');
    expect(desktopRig.camera.position.y).toBeCloseTo(8.1, 2);
    expect(desktopRig.camera.position.z).toBeCloseTo(-13.0, 2);
    expect(desktopRig.camera.fov).toBeCloseTo(52, 2);
    desktopRig.dispose();

    const mobileRig = new CameraRig(null, 915 / 412);
    mobileRig.resize(915, 412);
    mobileRig.setMobileMode(true);
    mobileRig.setFacingSign(1);
    mobileRig.setMode('chase');
    expect(mobileRig.camera.position.y).toBeCloseTo(3.1, 2);
    expect(mobileRig.camera.position.z).toBeCloseTo(-11.4, 2);
    expect(mobileRig.camera.fov).toBeCloseTo(42, 2);
    mobileRig.dispose();

    expect(CAMERA_PRESET_SUMMARY.chase.source).toContain('3582479');
    expect(CAMERA_PRESET_SUMMARY.broadcast.source).toContain('118a5f5');
  });

  it('2. (P0-1) Enforces CAMERA_SAFE_BOUNDS, out-of-bounds track clamp, anti-ceiling pitch, zero roll & <=300ms recenter', () => {
    // Direct out-of-bounds clamp sanity
    const extremePos = new THREE.Vector3(12.5, 0.2, -14.2);
    clampCameraToArenaSafeBounds(extremePos);
    expect(extremePos.x).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.xMax);
    expect(extremePos.z).toBeGreaterThanOrEqual(CAMERA_SAFE_BOUNDS.zMin);
    expect(extremePos.y).toBeGreaterThanOrEqual(getEndBleacherMinCameraY(Math.abs(extremePos.z)));

    const clampedTrack = clampShuttleTrackTarget({ x: 8.5, y: 12.0, z: -11.0 });
    expect(clampedTrack.x).toBeCloseTo(3.6, 5);
    expect(clampedTrack.z).toBeCloseTo(-7.2, 5);

    const netWorld = new THREE.Vector3(0, BWF_COURT.NET_CENTER_HEIGHT, 0);
    const configs = [
      { label: 'desktop', w: 1280, h: 720, mobile: false },
      { label: 'mobile_land', w: 915, h: 412, mobile: true },
    ];

    for (const cfg of configs) {
      for (const mode of ['chase', 'broadcast'] as const) {
        const rig = new CameraRig(null, cfg.w / cfg.h);
        rig.resize(cfg.w, cfg.h);
        rig.setMobileMode(cfg.mobile);
        rig.setFacingSign(1);
        rig.setMode(mode);

        let maxAbsRoll = 0;
        let maxPitchOn85 = -90;
        let netMinY = 99;
        let netMaxY = -99;

        // Stress with extreme out-of-bounds lateral balls + high clears (y = 8.5 m)
        for (let i = 0; i < 120; i++) {
          const sx = i % 2 === 0 ? 6.5 : -6.5;
          const sy = i < 60 ? 2.2 : 8.5;
          const sz = i < 60 ? -9.5 : 9.5;
          rig.updateSmart(1 / 60, {
            shuttlePos: { x: sx, y: sy, z: sz },
            shuttleVelY: 1.5,
            playerPos: { x: sx * 0.45, y: 0, z: -3.2 },
            isDeadBall: false,
          });
          const p = rig.camera.position;
          expect(p.x).toBeGreaterThanOrEqual(CAMERA_SAFE_BOUNDS.xMin - 1e-4);
          expect(p.x).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.xMax + 1e-4);
          expect(p.z).toBeGreaterThanOrEqual(CAMERA_SAFE_BOUNDS.zMin - 1e-4);
          expect(p.z).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.zMax + 1e-4);
          expect(p.y).toBeGreaterThanOrEqual(getEndBleacherMinCameraY(Math.abs(p.z)) - 1e-4);
          expect(p.y).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.yMax + 1e-4);

          const rollAbs = Math.abs(getCameraRollRad(rig.camera));
          maxAbsRoll = Math.max(maxAbsRoll, rollAbs);
          expect(rollAbs).toBeLessThan(1e-4);
          expect(rig.camera.up.y).toBeCloseTo(1, 5);

          if (sy === 8.5) {
            maxPitchOn85 = Math.max(maxPitchOn85, rig.getPitchDeg());
            const netProj = netWorld.clone().project(rig.camera);
            netMinY = Math.min(netMinY, netProj.y);
            netMaxY = Math.max(netMaxY, netProj.y);
            expect(netProj.y).toBeGreaterThanOrEqual(-0.98);
            expect(netProj.y).toBeLessThanOrEqual(0.95);
          }
        }

        // Dead-ball recenter within <= 300 ms (18 frames at 60 Hz)
        const beforeX = Math.abs(rig.camera.position.x);
        for (let f = 0; f < 18; f++) {
          rig.updateSmart(1 / 60, {
            shuttlePos: { x: 0, y: 1.02, z: -2.1 },
            playerPos: { x: 0, y: 0, z: -2.45 },
            isDeadBall: true,
          });
          expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
        }
        if (beforeX > 0.25) {
          expect(Math.abs(rig.camera.position.x)).toBeLessThan(beforeX * 0.35 + 0.08);
        }

        console.info(
          `[M7.8 Camera ${cfg.label}/${mode}] maxRoll=${maxAbsRoll.toExponential(2)}rad, maxPitch@8.5m=${maxPitchOn85.toFixed(2)}°, netNdcY=[${netMinY.toFixed(2)}, ${netMaxY.toFixed(2)}], endCamX=${rig.camera.position.x.toFixed(3)}m`,
        );
        rig.dispose();
      }
    }
  });

  it('3. (P0-2) Audits 9 RIFF WAVs, Q<=1.8 (lift<=1.6/+2.5dB), smash decay<=75ms, 18%/250Hz reverb & >=100ms hit debounce', () => {
    for (const relUrl of BWF_ALL_WAV_URLS) {
      const fullPath = path.join(CLIENT_PUBLIC_ROOT, relUrl.replace(/^\//, ''));
      expect(fs.existsSync(fullPath), `Missing WAV: ${relUrl}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.byteLength).toBeGreaterThan(1000);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
    }

    const profiles = Object.values(BWF_SHOT_PROFILES);
    expect(profiles).toHaveLength(9);
    for (const prof of profiles) {
      expect(prof.boostQ ?? 1.0).toBeLessThanOrEqual(BWF_MAX_RESONANCE_Q);
      expect(prof.boostGainDb ?? 0).toBeLessThanOrEqual(2.5);
      expect(prof.decayMs).toBeLessThanOrEqual(75);
    }
    expect(BWF_SHOT_PROFILES.defensive_lift.boostQ).toBeLessThanOrEqual(1.6);
    expect(BWF_SHOT_PROFILES.defensive_lift.boostGainDb).toBeLessThanOrEqual(2.5);
    expect(BWF_SMASH_LOW_DECAY_MS).toBeLessThanOrEqual(75);
    expect(BWF_HIT_DEBOUNCE_MS).toBeGreaterThanOrEqual(100);

    const { ctx } = createFakeAudioContext();
    const engine = new BwfBlastAudioEngine();
    const bus = engine.bindContext(ctx, ctx.destination);
    expect(engine.reverbMix).toBe(0.18);
    expect(engine.reverbHpfHz).toBe(250);
    expect(engine.reverbHpfQ).toBe(0.7);
    expect(engine.pitchScale).toBe(0.94);

    // Same contactKey / < 100 ms duplicate triggers must play exactly ONCE
    const r1 = engine.playHit(bus, 'sweet_spot', 96, 'jump_smash', 'rally1:hit1', 1000);
    const r2 = engine.playHit(bus, 'sweet_spot', 96, 'jump_smash', 'rally1:hit1', 1015);
    const r3 = engine.playHit(bus, 'sweet_spot', 96, 'jump_smash', 'rally1:hit2', 1060);
    const r4 = engine.playHit(bus, 'sweet_spot', 96, 'jump_smash', 'rally1:hit2', 1150);
    expect(r1.debounced).toBeFalsy();
    expect(r2.debounced).toBe(true);
    expect(r3.debounced).toBe(true);
    expect(r4.debounced).toBeFalsy();
    engine.dispose();

    const spatialSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'audio/SpatialAudioEngine.ts'), 'utf8');
    expect(spatialSrc).not.toContain('Q.value = 7.5');
    expect(spatialSrc).not.toContain('Q.value = 6.5');
    expect(spatialSrc).not.toContain('exponentialRampToValueAtTime(980');
    expect(spatialSrc).toContain('winnerIsMe ? 310 : 240');

    console.info(
      `[M7.8 Audio Audit] wavFiles=${BWF_ALL_WAV_URLS.length}/9 RIFF ok, smashDecay=${BWF_SMASH_LOW_DECAY_MS}ms, liftQ=${BWF_SHOT_PROFILES.defensive_lift.boostQ}, liftGain=+${BWF_SHOT_PROFILES.defensive_lift.boostGainDb}dB, reverb=${engine.reverbMix}@${engine.reverbHpfHz}Hz, debounce=${BWF_HIT_DEBOUNCE_MS}ms`,
    );
  });

  it('4. (P0-3) INTERMEDIATE rescues >=80% short & flick serves (N=50 each), low OOB (N=100), maxRallyShots=15 at interval & outer-line Hawk-Eye gate', { timeout: 20000 }, () => {
    const runServeTest = (serveStyle: 'short_serve' | 'flick_serve', category: 'TRANSITION_NET' | 'ATTACK', charge: number) => {
      let saved = 0;
      const N = 50;
      for (let i = 0; i < N; i++) {
        const ai = new SparringAI('INTERMEDIATE');
        const serveRight = i % 2 === 0;
        const xSign = serveRight ? 1 : -1;
        const server = createPlayerState('playerA1', -1, { x: -xSign * 0.85, y: 0, z: -2.45 });
        let aiPlayer = createPlayerState('playerB1', 1, { x: xSign * 0.95, y: 0, z: 2.65 });

        const targetX = xSign * (0.45 + deterministicUnit(i, 11) * 1.55);
        const targetZ =
          serveStyle === 'short_serve'
            ? 2.24 + deterministicUnit(i, 12) * 0.65
            : 5.1 + deterministicUnit(i, 12) * 0.85;
        const initShuttle = createShuttleState({
          position: { x: server.position.x - 0.15, y: 1.03, z: server.position.z + 0.34 },
          velocity: { x: 0, y: 0, z: 0 },
          noseAxis: { x: 0, y: 0.12, z: 1 },
          time: 0,
        });

        const serveHit = resolveRacketHit({
          player: server,
          shuttle: initShuttle,
          intent: 'serve',
          shotCategory: category,
          serveStyle,
          aimTarget: { x: targetX, y: 0, z: targetZ },
          sliceVelocity: { x: 0, y: 0, z: 0 },
          holdDurationSec: charge * 0.65,
          charge,
          sweetSpotOffset: 0.14,
          reachUsed: 'normal',
          matchMode: 'singles',
        });

        let shuttle = serveHit.shuttle;
        ai.onOpponentHit(0, 0);

        let returned = false;
        let t = 0;
        for (let tick = 0; tick < 420; tick++) {
          t += FIXED_DT;
          const out = ai.update(aiPlayer, server, shuttle, 'human', 0, false, undefined, FIXED_DT, true);
          aiPlayer = stepPlayerFootwork(aiPlayer, out.moveInput, t, FIXED_DT);
          if (out.hitResult) {
            returned = true;
            break;
          }
          const stepRes = stepShuttle(shuttle, { stopOnGround: true }, FIXED_DT);
          shuttle = stepRes.state;
          if (stepRes.groundImpact || (stepRes.netCollision && !stepRes.netCollision.crossedOver)) {
            break;
          }
        }
        if (returned) saved += 1;
      }
      return saved / N;
    };

    const shortSaveRate = runServeTest('short_serve', 'TRANSITION_NET', 0.25);
    const flickSaveRate = runServeTest('flick_serve', 'ATTACK', 0.65);
    expect(shortSaveRate).toBeGreaterThanOrEqual(0.8);
    expect(flickSaveRate).toBeGreaterThanOrEqual(0.8);

    // INTERMEDIATE N=100 varied rally out-of-bounds rate (<= 10%, wild >0.8m == 0%)
    let outCount = 0;
    let wildOutCount = 0;
    const totalShots = 100;
    for (let i = 0; i < totalShots; i++) {
      const ai = new SparringAI('INTERMEDIATE');
      const aiX = (deterministicUnit(i, 3) * 2 - 1) * 1.9;
      const aiZ = 1.6 + deterministicUnit(i, 4) * 4.2;
      const shY = 0.72 + deterministicUnit(i, 5) * 1.75;
      const humanX = (deterministicUnit(i, 6) * 2 - 1) * 1.8;
      const humanZ = -(2.0 + deterministicUnit(i, 7) * 3.8);
      const aiPlayer = createPlayerState('playerB1', 1, { x: aiX, y: 0, z: aiZ });
      const humanPlayer = createPlayerState('playerA1', -1, { x: humanX, y: 0, z: humanZ });
      const shuttle = createShuttleState({
        position: { x: aiX, y: shY, z: aiZ - 0.2 },
        velocity: { x: 0, y: -1.5, z: 4.0 },
        noseAxis: { x: 0, y: -0.2, z: 1 },
        time: i * 0.5,
      });
      let rngSeed = 0;
      const rng = () => {
        rngSeed += 1;
        return deterministicUnit(i * 13 + rngSeed, 9);
      };
      const hit = ai.executeTacticalReturn(aiPlayer, shuttle, humanPlayer, 'singles', rng);
      let sim = hit.shuttle;
      let netFault = false;
      let landed = sim.position;
      for (let step = 0; step < 900; step++) {
        const res = stepShuttle(sim, { stopOnGround: true }, FIXED_DT);
        sim = res.state;
        if (res.netCollision && !res.netCollision.crossedOver) {
          netFault = true;
          break;
        }
        if (res.groundImpact) {
          landed = res.groundImpact.position;
          break;
        }
      }
      if (!netFault) {
        const call = evaluateTrueGroundCall(landed, 'singles');
        if (!call.trueInBounds || landed.z >= 0) {
          outCount += 1;
          if (call.marginMeters < -0.8) {
            wildOutCount += 1;
          }
        }
      }
    }
    expect(outCount / totalShots).toBeLessThanOrEqual(0.1);
    expect(wildOutCount).toBe(0);

    // Hawk-Eye outer-line distance check (interior lines strictly excluded!)
    const centerLineRallyDist = computeDistanceToActiveOuterLineMm(
      { x: 0.05, y: 0, z: 3.2 },
      'singles',
      false,
    );
    const frontServiceRallyDist = computeDistanceToActiveOuterLineMm(
      { x: 0.2, y: 0, z: 2.0 },
      'singles',
      false,
    );
    const nearCenterServeDist = computeDistanceToActiveOuterLineMm(
      { x: 0.05, y: 0, z: 3.2 },
      'singles',
      true,
      0.0135,
      { targetSide: 1, serviceCourt: 'right' },
    );
    const nearOuterSidelineDist = computeDistanceToActiveOuterLineMm(
      { x: 2.52, y: 0, z: 3.2 },
      'singles',
      false,
    );
    expect(centerLineRallyDist).toBeGreaterThan(100);
    expect(frontServiceRallyDist).toBeGreaterThan(100);
    expect(nearCenterServeDist).toBeGreaterThan(100);
    expect(nearOuterSidelineDist).toBeLessThanOrEqual(100);
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_IN',
        winnerSide: 'playerA',
        isGroundLineCall: true,
        absDistanceToLineMm: 298.7,
      }),
    ).toBe(false);
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_IN',
        winnerSide: 'playerA',
        isGroundLineCall: true,
        absDistanceToLineMm: centerLineRallyDist,
      }),
    ).toBe(false);
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_IN',
        winnerSide: 'playerA',
        isGroundLineCall: true,
        absDistanceToLineMm: nearOuterSidelineDist,
      }),
    ).toBe(true);

    // Countdown text inside HawkEyePromptBar
    const promptHtml = renderToStaticMarkup(
      React.createElement(HawkEyePromptBar, {
        visible: true,
        canChallenge: true,
        challengesRemaining: 2,
        windowSecRemaining: 4.4,
        announcement: '司線初判：IN',
        pointBanner: null,
        isBlunder: false,
        touchActive: true,
        onChallenge: () => {},
        onSkip: () => {},
      }),
    );
    expect(promptHtml).toContain('data-testid="hawkeye-timer-text"');
    expect(promptHtml).toContain('5s');

    // maxRallyShots persists across 15-shot rally followed by 2-shot point into 11-point INTERVAL
    const match = new OfflineMatchController('INTERMEDIATE', 'BWF_21', 'exact', 'singles');
    const awardPoint = (winner: 'playerA' | 'playerB', shots: number) => {
      (match as unknown as { rallyCount: number }).rallyCount = shots;
      const faultWho: 'playerA' | 'playerB' = winner === 'playerA' ? 'playerB' : 'playerA';
      (match as unknown as { handleNonChallengeableFault: (w: 'playerA' | 'playerB', r: string, c?: string) => void })
        .handleNonChallengeableFault(faultWho, '失誤得分', 'NET_HIT');
      match.skipChallengeWindowOrBreak();
    };
    awardPoint('playerA', 15);
    for (let p = 1; p < 10; p++) {
      awardPoint('playerA', 3);
    }
    awardPoint('playerA', 2);
    expect(match.getHUDState().phase).toBe('INTERVAL');
    expect(match.getHUDState().gameLongestRally).toBe(15);

    console.info(
      `[M7.8 AI/Stats/HawkEye] shortSave=${(shortSaveRate * 100).toFixed(0)}%, flickSave=${(flickSaveRate * 100).toFixed(0)}%, OOB=${outCount}/100 (wild>0.8m=${wildOutCount}), intervalLongest=${match.getHUDState().gameLongestRally}, centerDist=${centerLineRallyDist.toFixed(0)}mm, outerDist=${nearOuterSidelineDist.toFixed(0)}mm`,
    );
  });

  it('5. (P1-1..P1-3) Cancel chip binding, slim <=10px charge track, 2:0 MatchEndSummary & PWA v5', () => {
    // P1-1: Cancel chip NEVER renders alone when canRenderChargeBar is false
    const touchCtrl = new TouchInputController(() => 1000);
    touchCtrl.beginShot(1, 'ATTACK', 600, 300);
    const orphanBlockedHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: touchCtrl,
        isServeTurn: false,
        isServePhase: false,
        modalLocked: false,
        canRenderChargeBar: false,
        onUnlockAudio: () => {},
      }),
    );
    expect(orphanBlockedHtml).not.toContain('data-testid="touch-cancel-chip"');

    // Charge bar slim track <= 10 px and completely hidden when visible=false
    const hiddenBar = renderToStaticMarkup(
      React.createElement(ChargeArcHUD, {
        visible: false,
        chargeRatio: 0.5,
        shotLabel: '重殺',
        goldenRange: [0.45, 0.9],
        chargeZone: 'sweet_power',
      }),
    );
    expect(hiddenBar).toBe('');

    const visibleBar = renderToStaticMarkup(
      React.createElement(ChargeArcHUD, {
        visible: true,
        chargeRatio: 0.5,
        shotLabel: '重殺',
        goldenRange: [0.45, 0.9],
        chargeZone: 'sweet_power',
      }),
    );
    expect(visibleBar).toContain('data-testid="charge-bar-track"');
    expect(visibleBar).toContain('height:6px');

    // Full 2:0 MatchEndSummary with per-game scores, winners, opponent errors & longest rally
    const match = new OfflineMatchController('INTERMEDIATE', 'BWF_15', 'exact', 'singles');
    const internal = match as unknown as {
      matchHumanWinners: number;
      rallyCount: number;
      handleNonChallengeableFault: (w: 'playerA' | 'playerB', r: string, c?: string) => void;
    };
    const scorePoint = (winner: 'playerA' | 'playerB', shots: number) => {
      internal.rallyCount = shots;
      internal.handleNonChallengeableFault(
        winner === 'playerA' ? 'playerB' : 'playerA',
        '測試得分',
        'NET_HIT',
      );
      match.skipChallengeWindowOrBreak();
      if (match.getHUDState().phase === 'INTERVAL') {
        match.skipChallengeWindowOrBreak();
      }
    };
    // Win Game 1 (15:9) with longest rally 14
    internal.matchHumanWinners = 10;
    for (let i = 0; i < 9; i++) scorePoint('playerB', 2);
    scorePoint('playerA', 14);
    for (let i = 1; i < 15; i++) scorePoint('playerA', 3);
    expect(match.getHUDState().phase).toBe('GAME_END_SUMMARY');
    match.skipChallengeWindowOrBreak();

    // Win Game 2 (15:11) with longest rally 18
    for (let i = 0; i < 11; i++) scorePoint('playerB', 2);
    scorePoint('playerA', 18);
    for (let i = 1; i < 15; i++) scorePoint('playerA', 4);
    const endHud = match.getHUDState();
    expect(endHud.phase).toBe('MATCH_OVER');
    expect(endHud.matchEndSummary).not.toBeNull();
    expect(endHud.matchEndSummary!.humanGamesWon).toBe(2);
    expect(endHud.matchEndSummary!.aiGamesWon).toBe(0);
    expect(endHud.matchEndSummary!.gameScores).toEqual([
      { game: 1, human: 15, ai: 9, winner: 'human' },
      { game: 2, human: 15, ai: 11, winner: 'human' },
    ]);
    expect(endHud.matchEndSummary!.totalHumanWinners).toBe(10);
    expect(endHud.matchEndSummary!.totalAiErrors).toBe(30);
    expect(endHud.matchEndSummary!.longestRally).toBe(18);

    // PWA v8 cache bump & skipWaiting / clients.claim
    const viteSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, '../vite.config.ts'), 'utf8');
    expect(viteSrc).toContain('aeroshuttle-pwa-v8');
    expect(viteSrc).toContain('skipWaiting()');
    expect(viteSrc).toContain('clients.claim()');

    // Update check for unified Stage 1 SystemSettingsModal (replaces legacy scroll cue) & match-end summary
    const offlineViewSrc = fs.readFileSync(
      path.resolve(CLIENT_ROOT, 'views/OfflineMatchView.tsx'),
      'utf8',
    );
    expect(offlineViewSrc).toContain('SystemSettingsModal');
    expect(offlineViewSrc).not.toContain('settings-scroll-cue');
    expect(offlineViewSrc).toContain('BroadcastScoreSummaryModal');
    expect(offlineViewSrc).toContain('hud.gameLongestRally');
    const broadcastSrc = fs.readFileSync(
      path.resolve(CLIENT_ROOT, 'components/BroadcastModals.tsx'),
      'utf8',
    );
    expect(broadcastSrc).toContain('match-end-summary');

    const settingsModalSrc = fs.readFileSync(
      path.resolve(CLIENT_ROOT, 'components/SystemSettingsModal.tsx'),
      'utf8',
    );
    expect(settingsModalSrc).toContain('!isPureMobileTouch');
  });
});
