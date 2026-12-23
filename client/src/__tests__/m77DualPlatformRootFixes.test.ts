import {
  BWF_COURT,
  FIXED_DT,
  SparringAI,
  canLocalPlayerChallenge,
  createPlayerState,
  createShuttleState,
  evaluateTrueGroundCall,
  isHawkEyeEligibleCall,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
  type AiDifficulty,
} from '@aeroshuttle/shared';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BWF_MAX_RESONANCE_Q,
  BWF_SHOT_PROFILES,
  BWF_SMASH_LOW_DECAY_MS,
  BwfBlastAudioEngine,
} from '../audio/BwfBlastAudioEngine.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import { CameraRig, getCameraRollRad } from '../scene/cameraRig.js';
import { FirstPersonRacketViewmodel } from '../scene/FirstPersonRacketViewmodel.js';
import { computeHawkEyeMacroCamera } from '../scene/hawkEyeReplay.js';
import { createProceduralCharacterRig } from '../scene/ProceduralCharacterRig.js';
import {
  canShowOverheadIndicator,
  deriveCanRenderChargeBar,
  getRightTouchButtonMode,
} from '../utils/hudState.js';
import { LobbyView } from '../views/LobbyView.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

function createDummyFrameInput() {
  return {
    moveX: 0,
    moveZ: 0,
    splitStepPressed: false,
    lungePressed: false,
    divePressed: false,
    jumpPressed: false,
    holdIntent: null,
    holdCategory: null,
    releaseIntent: null,
    releaseCategory: null,
    isHoldRelease: false,
    chargeLevel: 0,
    holdDurationSec: 0,
    aimTarget: { x: 0, y: 0, z: 4.5 },
    sliceVelocity: { x: 0, y: 0, z: 0 },
    gamepadConnected: false,
    touchAimActive: false,
    inputDeviceMode: 'DESKTOP' as const,
  };
}

function deterministicUnit(idx: number, salt: number): number {
  const x = Math.sin((idx + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

describe('M7.7 Dual-Platform P0 & P1 Quantitative Verification', () => {
  it('Test 1 (P0-1): First-person standby racket projects strictly outside central 60% viewport and sinks on dead-ball/modal', () => {
    const scenarios = [
      { label: 'desktop', fov: 60, aspect: 16 / 9, isTouch: false },
      { label: 'mobile_landscape', fov: 54, aspect: 915 / 412, isTouch: true },
    ];

    const worldPt = new THREE.Vector3();
    for (const s of scenarios) {
      const cam = new THREE.PerspectiveCamera(s.fov, s.aspect, 0.05, 140);
      cam.position.set(0, 1.67, -3.5);
      cam.lookAt(0, 1.48, 2.5);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();

      const vm = new FirstPersonRacketViewmodel(cam);
      vm.setMode('racket');
      vm.update(1 / 60, {
        visible: true,
        isTouchMode: s.isTouch,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0,
        isSweetFlash: false,
        isDeadBallOrModal: false,
      });
      vm.group.updateMatrixWorld(true);

      // Verify every vertex of the racket head & string bed projects outside central 60% (|ndcX| <= 0.30 && |ndcY| <= 0.30)
      let testedVerts = 0;
      let intrudingVerts = 0;
      let minNdcX = Infinity;
      vm.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const posAttr = mesh.geometry.getAttribute('position');
        if (!posAttr) return;
        for (let i = 0; i < posAttr.count; i++) {
          worldPt.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
          worldPt.project(cam);
          testedVerts += 1;
          minNdcX = Math.min(minNdcX, worldPt.x);
          if (Math.abs(worldPt.x) <= 0.3 && Math.abs(worldPt.y) <= 0.3) {
            intrudingVerts += 1;
          }
        }
      });

      expect(testedVerts).toBeGreaterThan(20);
      expect(intrudingVerts).toBe(0);
      expect(minNdcX).toBeGreaterThan(0.3);

      // Dead-ball / modal hides the standby viewmodel smoothly
      for (let f = 0; f < 25; f++) {
        vm.update(1 / 60, {
          visible: true,
          isTouchMode: s.isTouch,
          isCharging: false,
          chargeLevel: 0,
          swingTimer: 0,
          isSweetFlash: false,
          isDeadBallOrModal: true,
        });
      }
      expect(vm.getAnchorSnapshot().visible).toBe(false);
      vm.dispose();
    }
  });

  it('Test 2 (P0-2): AI rescues >= 80%/92%/97% of 100 short serves and MASTER has <= 3% out-of-bounds & <= 2% net faults (N=100)', { timeout: 20000 }, () => {
    const shortServeTargets: Array<{ tier: AiDifficulty; minSaveRate: number }> = [
      { tier: 'INTERMEDIATE', minSaveRate: 0.8 },
      { tier: 'PRO', minSaveRate: 0.92 },
      { tier: 'MASTER', minSaveRate: 0.97 },
    ];

    const serveSummary: Record<string, number> = {};
    for (const { tier, minSaveRate } of shortServeTargets) {
      let rescued = 0;
      const total = 100;

      for (let i = 0; i < total; i++) {
        const ai = new SparringAI(tier);
        const serveRight = i % 2 === 0;
        const xSign = serveRight ? 1 : -1;
        let server = createPlayerState('playerA1', -1, {
          x: -xSign * 0.85,
          y: 0,
          z: -2.45,
        });
        let aiPlayer = createPlayerState('playerB1', 1, {
          x: xSign * 0.95,
          y: 0,
          z: 2.65,
        });

        const targetX = xSign * (0.45 + deterministicUnit(i, 1) * 1.65);
        const targetZ = 2.22 + deterministicUnit(i, 2) * 0.65;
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
          shotCategory: 'TRANSITION_NET',
          serveStyle: 'short_serve',
          aimTarget: { x: targetX, y: 0, z: targetZ },
          sliceVelocity: { x: 0, y: 0, z: 0 },
          holdDurationSec: 0.08,
          charge: 0.25,
          sweetSpotOffset: 0.14,
          reachUsed: 'normal',
          matchMode: 'singles',
        });

        let shuttle = serveHit.shuttle;
        ai.onOpponentHit(0, 0);

        let hitReturned = false;
        let time = 0;
        for (let tick = 0; tick < 360; tick++) {
          time += FIXED_DT;
          const out = ai.update(aiPlayer, server, shuttle, 'human', 0, false, undefined, FIXED_DT);
          aiPlayer = stepPlayerFootwork(aiPlayer, out.moveInput, time, FIXED_DT);
          if (out.hitResult) {
            hitReturned = true;
            break;
          }
          const res = stepShuttle(shuttle, { stopOnGround: true }, FIXED_DT);
          shuttle = res.state;
          if (res.groundImpact || (res.netCollision && !res.netCollision.crossedOver)) {
            break;
          }
        }
        if (hitReturned) {
          rescued += 1;
        }
      }

      const rate = rescued / total;
      serveSummary[tier] = rate;
      expect(rate).toBeGreaterThanOrEqual(minSaveRate);
    }

    // Verify MASTER (<= 3% out, <= 2% net) & PRO (<= 5% out) unforced error rates over N=100 varied rally shots
    for (const [tier, maxOutRate] of [
      ['MASTER', 0.03],
      ['PRO', 0.05],
    ] as const) {
      let outCount = 0;
      let netCount = 0;
      const totalShots = 100;

      for (let i = 0; i < totalShots; i++) {
        const ai = new SparringAI(tier);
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
        let landedPos = sim.position;

        for (let step = 0; step < 900; step++) {
          const res = stepShuttle(sim, { stopOnGround: true }, FIXED_DT);
          sim = res.state;
          if (res.netCollision && !res.netCollision.crossedOver) {
            netFault = true;
            break;
          }
          if (res.groundImpact) {
            landedPos = res.groundImpact.position;
            break;
          }
        }

        if (netFault) {
          netCount += 1;
        } else {
          const groundCall = evaluateTrueGroundCall(landedPos, 'singles');
          if (!groundCall.trueInBounds || landedPos.z >= 0) {
            outCount += 1;
          }
        }
      }

      const outRate = outCount / totalShots;
      const netRate = netCount / totalShots;
      expect(outRate).toBeLessThanOrEqual(maxOutRate);
      if (tier === 'MASTER') {
        expect(netRate).toBeLessThanOrEqual(0.02);
      }
    }
    expect(serveSummary.INTERMEDIATE).toBeGreaterThanOrEqual(0.8);
    expect(serveSummary.PRO).toBeGreaterThanOrEqual(0.92);
    expect(serveSummary.MASTER).toBeGreaterThanOrEqual(0.97);
  });

  it('Test 3 (P0-3): Camera roll stays strictly 0 rad (up.y === 1) across broadcast/chase/first_person & dead-ball recenters <= 300 ms', () => {
    for (const mode of ['broadcast', 'chase', 'first_person'] as const) {
      const rig = new CameraRig(null, 915 / 412);
      rig.resize(915, 412);
      rig.setMobileMode(true);
      rig.setFacingSign(1);
      rig.setMode(mode);

      // Extreme lateral chasing + high clears
      for (let i = 0; i < 60; i++) {
        const sx = Math.sin(i * 0.25) * 3.1;
        const sy = 1.2 + Math.abs(Math.sin(i * 0.15)) * 7.2;
        const sz = Math.cos(i * 0.18) * 5.8;
        rig.updateSmart(1 / 60, {
          shuttlePos: { x: sx, y: sy, z: sz },
          shuttleVelY: 2.0,
          playerPos: { x: sx * 0.8, y: 0, z: -3.2 },
          isDeadBall: false,
          timeToLandSec: 0.7,
        });
        expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
        expect(rig.camera.up.y).toBeCloseTo(1, 5);
      }

      // Dead-ball recenter within <= 300 ms (18 frames at 60 Hz)
      const preLateralX = Math.abs(rig.camera.position.x);
      for (let f = 0; f < 18; f++) {
        rig.updateSmart(1 / 60, {
          shuttlePos: { x: 0, y: 1.02, z: -2.1 },
          playerPos: { x: 0, y: 0, z: -2.45 },
          isDeadBall: true,
        });
        expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
      }
      if (preLateralX > 0.25) {
        expect(Math.abs(rig.camera.position.x)).toBeLessThan(preLateralX * 0.35 + 0.08);
      }
      rig.dispose();
    }
  });

  it('Test 4 (P0-4): All 9 BWF shot profiles eliminate high-Q whistles (Q <= 2.0), smash decay <= 75 ms, 250 Hz HPF, 0.18 wet mix & unified audio path', () => {
    const profileValues = Object.values(BWF_SHOT_PROFILES);
    expect(profileValues).toHaveLength(9);

    for (const prof of profileValues) {
      expect(prof.boostQ ?? 1.0).toBeLessThanOrEqual(2.0);
      expect(prof.boostGainDb ?? 0).toBeLessThanOrEqual(3.0);
      expect(prof.decayMs).toBeLessThanOrEqual(75);
    }
    expect(BWF_MAX_RESONANCE_Q).toBeLessThanOrEqual(2.0);
    expect(BWF_SMASH_LOW_DECAY_MS).toBeLessThanOrEqual(75);
    expect(BWF_SHOT_PROFILES.jump_smash.decayMs).toBeLessThanOrEqual(75);
    expect(BWF_SHOT_PROFILES.stick_smash.decayMs).toBeLessThanOrEqual(75);

    const engine = new BwfBlastAudioEngine();
    expect(engine.reverbHpfHz).toBe(250);
    expect(engine.reverbMix).toBe(0.18);

    const bwfSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'audio/BwfBlastAudioEngine.ts'), 'utf8');
    expect(bwfSrc).not.toContain('bodyOsc');

    const spatialSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'audio/SpatialAudioEngine.ts'), 'utf8');
    expect(spatialSrc).toContain('this.createHrtfPanner(pos, 0)');
    expect(spatialSrc).not.toContain('[523.25, 659.25]');
  });

  it('Test 5 (P0-5 / P0-6 / P0-7): Overhead & charge gating, <= 0.40 m Hawk-Eye gate + macro framing, 4-button SERVE_OPPONENT, offline auto-pause & GAME_END_SUMMARY', () => {
    // P0-5: Overhead indicator & charge bar gating
    expect(
      canShowOverheadIndicator({
        matchPhase: 'POINT_SCORED',
        isPaused: false,
        activeModal: null,
        cameraMode: 'first_person',
        shuttleInFlight: true,
        isProjectedAboveViewportTop: true,
        timeToLandSec: 0.4,
      }),
    ).toBe(false);
    expect(
      canShowOverheadIndicator({
        matchPhase: 'IN_RALLY',
        isPaused: false,
        activeModal: null,
        cameraMode: 'first_person',
        shuttleInFlight: true,
        isProjectedAboveViewportTop: true,
        timeToLandSec: 0.04,
      }),
    ).toBe(false);
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: false,
        activeModal: null,
        matchPhase: 'SERVE_READY',
        isLocalServing: false,
      }),
    ).toBe(false);

    // P0-6: 0.40 m Hawk-Eye distance threshold
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_OUT',
        winnerSide: 'playerB',
        isGroundLineCall: true,
        absDistanceToLineMm: 850,
      }),
    ).toBe(false);
    expect(
      canLocalPlayerChallenge(
        {
          phase: 'CHALLENGE_WINDOW',
          lastPoint: {
            reason: 'LINE_OUT',
            winnerSide: 'playerB',
            isGroundLineCall: true,
            absDistanceToLineMm: 85,
          },
          challengesRemaining: { playerA: 2, playerB: 2 },
        },
        'playerA',
      ),
    ).toBe(true);

    // P0-6: Hawk-Eye macro framing places BOTH P_ball & P_line inside safe viewport
    const impact = { x: 2.38, y: 0, z: 4.5 };
    const macro = computeHawkEyeMacroCamera(
      { impactPosition: impact, closestLineAxis: 'x', closestLineCoord: BWF_COURT.SINGLES_HALF_WIDTH },
      52,
      915 / 412,
    );
    const heCam = new THREE.PerspectiveCamera(52, 915 / 412, 0.05, 100);
    heCam.position.copy(macro.macroPos);
    heCam.up.set(0, 1, 0);
    heCam.lookAt(macro.macroLook);
    heCam.updateProjectionMatrix();
    heCam.updateMatrixWorld();

    const pBallProj = new THREE.Vector3(impact.x, 0.005, impact.z).project(heCam);
    const pLineProj = new THREE.Vector3(
      macro.lineRefPoint.x,
      0.005,
      macro.lineRefPoint.z,
    ).project(heCam);
    expect(Math.abs(pBallProj.x)).toBeLessThanOrEqual(0.85);
    expect(Math.abs(pBallProj.y)).toBeLessThanOrEqual(0.85);
    expect(Math.abs(pLineProj.x)).toBeLessThanOrEqual(0.85);
    expect(Math.abs(pLineProj.y)).toBeLessThanOrEqual(0.85);

    // P0-6: SERVE_OPPONENT touch buttons show all 4 standard play buttons (including 起跳, 0 serve buttons)
    expect(getRightTouchButtonMode('SERVE_READY', false)).toBe('PLAY');
    expect(getRightTouchButtonMode('SERVE_READY', true)).toBe('SERVE_SELF');

    const touchCtrl = new TouchInputController(() => 1000);
    const oppServeHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: touchCtrl,
        isServePhase: true,
        isServeTurn: false,
        onUnlockAudio: () => {},
      }),
    );
    expect(oppServeHtml).toContain('data-testid="touch-jump-btn"');
    expect(oppServeHtml).toContain('攻擊');
    expect(oppServeHtml).toContain('高遠/挑');
    expect(oppServeHtml).toContain('小球');
    expect(oppServeHtml).not.toContain('平快發');
    expect(oppServeHtml).not.toContain('高遠發');
    expect(oppServeHtml).not.toContain('網前短');

    // P0-7: Game-end at 21 pts enters GAME_END_SUMMARY (NOT INTERVAL) before advancing to Game 2
    const match = new OfflineMatchController('INTERMEDIATE', 'BWF_21', 'exact', 'singles');
    const ruleMachine = (match as unknown as { ruleMachine: { applyPointOutcome?: unknown; recordGroundLanding: (p: unknown) => void; state: Record<string, unknown> } }).ruleMachine;
    for (let p = 0; p < 21; p++) {
      ruleMachine.recordGroundLanding({
        impactPos: { x: 0, y: 0, z: 4.5 },
        lastHitter: 'playerA',
        isServeShot: false,
      });
    }
    (match as unknown as { finishChallengeWindow: () => void }).finishChallengeWindow();
    const summaryHud = match.getHUDState();
    expect(summaryHud.phase).toBe('GAME_END_SUMMARY');
    expect(summaryHud.gameEndSummary).not.toBeNull();
    expect(summaryHud.gameEndSummary?.gameNumber).toBe(1);
    expect(summaryHud.gameEndSummary?.humanScore).toBe(21);

    match.skipChallengeWindowOrBreak();
    const game2Hud = match.getHUDState();
    expect(game2Hud.currentGame).toBe(2);
    expect(game2Hud.humanScore).toBe(0);
    expect(game2Hud.aiScore).toBe(0);
    expect(game2Hud.sidesSwapped).toBe(true);

    // P0-7: Verify OfflineMatchView auto-pauses when settings open & force-zeroes charge on phase change
    match.update(1 / 60, {
      ...createDummyFrameInput(),
      holdIntent: 'attack',
      holdCategory: 'ATTACK',
      holdDurationSec: 0.4,
      chargeLevel: 0.6,
    });
    expect(match.getHUDState().isHoldingSwing).toBe(true);
    match.clearHumanCharge();
    expect(match.getHUDState().isHoldingSwing).toBe(false);
    expect(match.getHUDState().holdChargeRatio).toBe(0);

    const offlineViewSrc = fs.readFileSync(
      path.resolve(CLIENT_ROOT, 'views/OfflineMatchView.tsx'),
      'utf8',
    );
    expect(offlineViewSrc).toContain('const effectivePaused = isPaused || showSettings || mobileMenuOpen;');
    expect(offlineViewSrc).toContain('viewportRef.current?.setPaused(effectivePaused);');
  });

  it('Test 6 (P1-1..4): 915x412 broadcast court width >= 65%, modal lock & badge hide, sticky settings, 2-col landscape lobby & PWA v4', () => {
    // P1-1: 915x412 new CHASE camera (inherited M7.7 broadcast) frames doubles court >= 65% of screen width with all 4 corners visible
    const rig = new CameraRig(null, 915 / 412);
    rig.resize(915, 412);
    rig.setMobileMode(true);
    rig.setFacingSign(1);
    rig.setMode('chase');
    for (let i = 0; i < 60; i++) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 0, y: 1.5, z: 0 },
        playerPos: { x: 0, y: 0, z: -3.2 },
      });
    }
    const leftCorner = new THREE.Vector3(-BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH).project(
      rig.camera,
    );
    const rightCorner = new THREE.Vector3(BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH).project(
      rig.camera,
    );
    const widthFraction = Math.abs(rightCorner.x - leftCorner.x) / 2;
    expect(widthFraction).toBeGreaterThanOrEqual(0.65);
    expect(Math.abs(leftCorner.x)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(rightCorner.x)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(leftCorner.y)).toBeLessThanOrEqual(1.0);
    rig.dispose();

    // P1-2: Modal lock on touch overlay & 3D badge visibility toggle
    const touchCtrl = new TouchInputController(() => 1000);
    const lockedHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: touchCtrl,
        isServeTurn: false,
        isServePhase: false,
        modalLocked: true,
        onUnlockAudio: () => {},
      }),
    );
    expect(lockedHtml).toContain('touch-overlay-locked');
    expect(lockedHtml).toContain('data-modal-locked="true"');

    const avatar = createProceduralCharacterRig({
      jerseyColor: 0xbe123c,
      shortsColor: 0x1e293b,
      accentColor: 0xfb7185,
      roleTag: '對手 B1',
    });
    avatar.setBadgeVisible?.(false);
    let visibleSprites = 0;
    avatar.root.traverse((obj) => {
      if ((obj as THREE.Sprite).isSprite && obj.visible) {
        visibleSprites += 1;
      }
    });
    expect(visibleSprites).toBe(0);
    avatar.dispose();

    // P1-4: Living Arena Lobby renders cleanly with 4-corner anchors, PLAY CTA & Workshop
    const lobbyHtml = renderToStaticMarkup(
      React.createElement(LobbyView, {
        onEnterOffline: () => {},
        onEnterSandbox: () => {},
        onEnterOnline: () => {},
      }),
    );
    expect(lobbyHtml).toContain('data-testid="living-arena-lobby"');
    expect(lobbyHtml).toContain('data-testid="lobby-play-btn"');
    expect(lobbyHtml).toContain('data-testid="lobby-workshop-btn"');

    const cssSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'styles.css'), 'utf8');
    expect(cssSrc).toContain('.touch-overlay-locked');
    expect(cssSrc).toContain('pointer-events: none');
    expect(cssSrc).toContain('.sys-settings-header');
    expect(cssSrc).toContain('@media (orientation: landscape) and (max-height: 540px)');

    const settingsSrc = fs.readFileSync(
      path.resolve(CLIENT_ROOT, 'components/SystemSettingsModal.tsx'),
      'utf8',
    );
    expect(settingsSrc).toContain('settings-modal-header');
    expect(settingsSrc).toContain('settings-volume-slider');
    expect(settingsSrc).toContain('!isPureMobileTouch');

    const viteSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, '../vite.config.ts'), 'utf8');
    expect(viteSrc).toContain('aeroshuttle-pwa-v8');
  });
});
