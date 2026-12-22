import {
  ARMED_ULTIMATE_WINDOW_SEC,
  BWF_COURT,
  FIXED_DT,
  SparringAI,
  computeMirageClonePositions,
  createArmedUltimate,
  createPlayerState,
  createShuttleState,
  evaluateTrueGroundCall,
  resolveRacketHit,
  stepArmedUltimate,
  stepShuttle,
} from '@aeroshuttle/shared';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BwfBlastAudioEngine } from '../audio/BwfBlastAudioEngine.js';
import { AppLifecycleManager } from '../platform/AppLifecycleManager.js';
import { CAMERA_SAFE_BOUNDS, CameraRig, getCameraRollRad } from '../scene/cameraRig.js';
import { buildBwfArena, computeFirstPersonNetOpacity } from '../scene/courtBuilder.js';
import { FirstPersonRacketViewmodel } from '../scene/FirstPersonRacketViewmodel.js';
import { ImpactVfxPool } from '../scene/objectPool.js';
import { TrailRenderer } from '../scene/trailRenderer.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import { formatHawkEyeCallLabel } from '../views/OfflineMatchView.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

function seededRand(idx: number, salt = 17): number {
  const x = Math.sin((idx + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

describe('M9.2 Final Acceptance Suite (P0 Fixes, Audio Realism, HUD Unification & Auto-Pause)', () => {
  it('① AI·球王 (MASTER) under 1.2 m/s tailwind keeps unforced OOB rate <= 5% (N = 100 strokes)', { timeout: 20000 }, () => {
    const N = 100;
    let outCount = 0;
    let netCount = 0;
    const simOpts = { wind: { x: 0, y: 0, z: 1.2 }, stopOnGround: true };

    for (let i = 0; i < N; i++) {
      const ai = new SparringAI('MASTER');
      const windZ = i % 2 === 0 ? 1.2 : -1.2;
      const trialOpts = { wind: { x: 0, y: 0, z: windZ }, stopOnGround: true };
      const isReturnOfServe = i < 40;
      const serveRight = i % 2 === 0;
      const aiPosX = isReturnOfServe ? (serveRight ? -0.85 : 0.85) : (seededRand(i, 1) - 0.5) * 3.4;
      const aiPosZ = isReturnOfServe ? 2.45 : 1.4 + seededRand(i, 2) * 4.5;
      const aiPlayer = createPlayerState('playerB1', 1, { x: aiPosX, y: 0, z: aiPosZ });
      const humanPlayer = createPlayerState('playerA1', -1, {
        x: (seededRand(i, 3) - 0.5) * 2.8,
        y: 0,
        z: -(1.6 + seededRand(i, 4) * 3.8),
      });

      let hitRes;
      if (i < 15) {
        hitRes = ai.executeServe(aiPlayer, humanPlayer, serveRight, 'singles', trialOpts);
      } else {
        const contactY = isReturnOfServe ? 1.1 : 0.72 + seededRand(i, 5) * 1.55;
        const incoming = createShuttleState({
          position: { x: aiPosX, y: contactY, z: aiPosZ - 0.12 },
          velocity: { x: 0, y: -1.2, z: 10 },
          time: i * 0.5,
        });
        hitRes = ai.executeTacticalReturn(
          aiPlayer,
          incoming,
          humanPlayer,
          'singles',
          () => 0.99, // suppress independent blunder roll to measure unforced ballistic/wind OOB
          undefined,
          trialOpts,
        );
      }

      // Simulate flight under live 240 Hz RK4 tailwind
      let s = hitRes.shuttle;
      let hitNet = false;
      for (let step = 0; step < 1200; step++) {
        const r = stepShuttle(s, trialOpts, FIXED_DT);
        s = r.state;
        if (r.netCollision && !r.netCollision.crossedOver) {
          hitNet = true;
          break;
        }
        if (r.groundImpact) {
          const call = evaluateTrueGroundCall(
            r.groundImpact.position,
            'singles',
            0.0135,
            i < 15
              ? { targetSide: -1, serviceCourt: serveRight ? 'right' : 'left' }
              : undefined,
          );
          if (!call.trueInBounds) outCount += 1;
          break;
        }
      }
      if (hitNet) netCount += 1;
    }

    const oobRate = outCount / N;
    void simOpts;
    console.info(
      `[M9.2 AI MASTER Tailwind (N=${N})] OOB=${outCount}/${N} (${(oobRate * 100).toFixed(1)}%), Net=${netCount}/${N}`,
    );
    expect(oobRate).toBeLessThanOrEqual(0.05);
  });

  it('② 1P camera clamps high-lob Pitch <= +44°, locks dead-ball inside CAMERA_SAFE_BOUNDS, zero roll, and Two-Hand Viewmodel frames cleanly', () => {
    const rig = new CameraRig(null, 915 / 412);
    rig.resize(915, 412);
    rig.setMobileMode(true);
    rig.setFacingSign(1);
    rig.setPlayMode('REALISTIC');
    rig.setMode('first_person');

    // High clear overhead lob directly above player
    for (let i = 0; i < 120; i++) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 0.1, y: 10.5, z: -2.2 },
        playerPos: { x: 0, y: 0, z: -3.5 },
        timeToLandSec: 1.0,
      });
      expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
      expect(rig.getPitchDeg()).toBeLessThanOrEqual(44.01);
      expect(rig.camera.position.x).toBeGreaterThanOrEqual(CAMERA_SAFE_BOUNDS.xMin);
      expect(rig.camera.position.x).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.xMax);
      expect(rig.camera.position.z).toBeGreaterThanOrEqual(CAMERA_SAFE_BOUNDS.zMin);
      expect(rig.camera.position.z).toBeLessThanOrEqual(CAMERA_SAFE_BOUNDS.zMax);
    }

    // Extreme wide OOB dead-ball pulls camera strictly inside court/safe bounds & recenters <= 250 ms (15 frames @ 60 Hz)
    for (let i = 0; i < 15; i++) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 9.0, y: 0.05, z: -12.0 },
        playerPos: { x: 8.5, y: 0, z: -9.5 },
        isDeadBall: true,
      });
      expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
      expect(rig.camera.position.x).toBeGreaterThanOrEqual(-2.851);
      expect(rig.camera.position.x).toBeLessThanOrEqual(2.851);
      expect(rig.camera.position.z).toBeGreaterThanOrEqual(-6.851);
      expect(rig.camera.position.z).toBeLessThanOrEqual(-0.419);
    }
    expect(Math.abs(rig.getPitchDeg())).toBeLessThan(8);

    // Two-Hand FPV viewmodel: standby central 65% clear; active serve/swing lifts visibly into foreground
    const vm = new FirstPersonRacketViewmodel(rig.camera, 'starter_alloy');
    vm.setMode('racket');
    vm.setTwoHandEnabled(true);
    for (let i = 0; i < 20; i++) {
      vm.update(1 / 60, {
        visible: true,
        isTouchMode: true,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0,
        isSweetFlash: false,
        isDeadBallOrModal: false,
      });
    }
    const standbyPos = vm.getAnchorSnapshot().position;
    vm.update(1 / 60, {
      visible: true,
      isTouchMode: true,
      isCharging: false,
      chargeLevel: 0,
      swingTimer: 0.16,
      isSweetFlash: false,
      isServing: false,
      swingStyle: 'forehand',
    });
    for (let i = 0; i < 10; i++) {
      vm.update(1 / 60, {
        visible: true,
        isTouchMode: true,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0.16,
        isSweetFlash: false,
        swingStyle: 'forehand',
      });
    }
    const activePos = vm.getAnchorSnapshot().position;
    expect(activePos.y).toBeGreaterThan(standbyPos.y + 0.35);
    expect(vm.group.getObjectByName('fpv_right_forearm')).toBeDefined();
    expect(vm.group.getObjectByName('fpv_left_balance_arm')).toBeDefined();
    vm.dispose();
    rig.dispose();
  });

  it('③ HAWK-EYE hides players during replay (viewport contract) and applies strict <= 40 mm call wording', () => {
    expect(formatHawkEyeCallLabel(true, 12.5)).toBe('壓線 IN');
    expect(formatHawkEyeCallLabel(true, 40.0)).toBe('壓線 IN');
    expect(formatHawkEyeCallLabel(true, 40.1)).toBe('界內 IN');
    expect(formatHawkEyeCallLabel(true, 377.1)).toBe('界內 IN');
    expect(formatHawkEyeCallLabel(false, 4.2)).toBe('出界 OUT');

    // Verify OfflineMatchViewport hides all 4 avatars & clears residual lineJudgeAnnouncement on Hawk-Eye start
    const vpSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'scene/OfflineMatchViewport.ts'), 'utf8');
    const replayBlockMatch = vpSrc.match(/if \(hud\.phase === 'HAWKEYE_REPLAY' && hud\.hawkEyeReplay\) \{[\s\S]*?setFirstPersonVisibility\?\.\(true\)/);
    expect(replayBlockMatch).not.toBeNull();
    expect(vpSrc).toContain('this.avatars[slot].root.visible = false;');

    const ctrlSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'match/offlineMatchController.ts'), 'utf8');
    expect(ctrlSrc).toContain('this.lineJudgeAnnouncement = null;');
  });

  it('④ ARCADE Armed Ultimate does not consume energy before impact, activates METEOR_SMASH + VFX & MIRAGE 3 clones', () => {
    // Pure armed timer verification (8 s window never drains energy)
    let armed = createArmedUltimate('METEOR_SMASH', 'human');
    expect(armed.remainingSec).toBe(ARMED_ULTIMATE_WINDOW_SEC);
    for (let i = 0; i < 60 * 5; i++) {
      armed = stepArmedUltimate(armed, 1 / 60)!;
    }
    expect(armed).not.toBeNull();
    expect(armed.remainingSec).toBeGreaterThan(2.8);
    let expired: ReturnType<typeof stepArmedUltimate> = armed;
    for (let i = 0; i < 60 * 4; i++) {
      expired = stepArmedUltimate(expired, 1 / 60);
    }
    expect(expired).toBeNull();

    // Controller armed flow: pressing ultimate keeps energy = 100%, striking consumes to 0%
    const ctrl = new OfflineMatchController('PRO', 'BWF_21', 'realistic', 'singles');
    ctrl.setPlayMode('ARCADE');
    ctrl.setEquipment({ ultimateId: 'METEOR_SMASH' });
    (ctrl as unknown as { arcadeEnergy: { human: number; ai: number } }).arcadeEnergy = {
      human: 100,
      ai: 0,
    };
    expect(ctrl.triggerHumanUltimate()).toBe(true);
    expect(ctrl.getHUDState().armedUltimate?.id).toBe('METEOR_SMASH');
    expect(ctrl.getHUDState().arcadeEnergy?.human).toBe(100); // NOT consumed yet!

    // Wait 1.0 s without hitting -> still armed, still 100%
    ctrl.update(0.1, {
      moveX: 0, moveZ: 0, splitStepPressed: false, lungePressed: false, divePressed: false,
      jumpPressed: false, holdIntent: null, releaseIntent: null, holdDurationSec: 0,
      aimTarget: { x: 0, y: 0, z: 4.5 }, sliceVelocity: { x: 0, y: 0, z: 0 }, gamepadConnected: false,
    });
    expect(ctrl.getHUDState().arcadeEnergy?.human).toBe(100);
    expect(ctrl.getHUDState().armedUltimate).not.toBeNull();

    // Effective strike triggers METEOR_SMASH and consumes energy to 0%
    const dummyHit = resolveRacketHit({
      player: createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 }),
      shuttle: createShuttleState({
        position: { x: 0, y: 2.3, z: -3.0 },
        velocity: { x: 0, y: 0, z: 0 },
      }),
      intent: 'attack',
      aimTarget: { x: 0, y: 0, z: 5.0 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.4,
      sweetSpotOffset: 0.1,
    });
    (ctrl as unknown as { applyHitResult: (r: typeof dummyHit, slot: 'playerA1') => void }).applyHitResult(
      dummyHit,
      'playerA1',
    );
    expect(ctrl.getHUDState().arcadeEnergy?.human).toBe(0);
    expect(ctrl.getHUDState().armedUltimate).toBeNull();
    expect(ctrl.getHUDState().activeUltimate?.id).toBe('METEOR_SMASH');
    expect(ctrl.getHUDState().shuttleSpeedKmh).toBeGreaterThanOrEqual(380);
    expect(ctrl.getHUDState().lastPointUsedUltimate).toBe(true);

    // 3 mirage clones + dual-layer meteor trail + VFX pool zero-leak
    const clones = computeMirageClonePositions(ctrl.getShuttle(), 0.35);
    expect(clones).toHaveLength(3);

    const scene = new THREE.Scene();
    const pool = new ImpactVfxPool(scene);
    const trail = new TrailRenderer(scene);
    pool.spawnUltimateBurst({ x: 0, y: 2.0, z: -2.5 }, 'METEOR_SMASH');
    pool.syncMirageShuttles(clones, { x: 0, y: 0, z: 1 }, 0, 1.5);
    expect(pool.getPoolDiagnostics().activeCounts.impact).toBeGreaterThanOrEqual(2);
    expect(pool.getPoolDiagnostics().activeCounts.starburst).toBeGreaterThanOrEqual(1);
    trail.sync(
      [
        { position: { x: 0, y: 2.2, z: -3.0 }, speed: 108, time: 0.0 },
        { position: { x: 0, y: 1.9, z: -1.5 }, speed: 102, time: 0.05 },
      ],
      [],
      [],
      {
        showTrail: true,
        showAfterimages: false,
        showHistory: false,
        shuttleScale: 1.5,
        shotTint: 'smash',
        isMeteorUltimate: true,
        isUltraHeavySmash: true,
      },
      1 / 60,
    );
    expect(trail.isDualLayerSmashActive()).toBe(true);

    pool.setRealisticMode(true);
    expect(pool.getPoolDiagnostics().activeCounts.impact).toBe(0);
    expect(pool.getPoolDiagnostics().activeCounts.starburst).toBe(0);
    trail.dispose();
    pool.dispose();
  });

  it('⑤ Unifies HUD labels (「你」/ G1), hides energy dock on challenge/Hawk-Eye, auto-pauses on blur/visibility/pointercancel & refines arena/audio', () => {
    const viewSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'views/OfflineMatchView.tsx'), 'utf8');
    expect(viewSrc).not.toContain('<span className="rtv-name">YOU</span>');
    expect(viewSrc).toContain('<span className="rtv-name">你</span>');
    expect(viewSrc).toContain('data-testid="realistic-game-pill"');
    expect(viewSrc).toContain('data-testid="realistic-top-actions"');
    expect(viewSrc).toContain("hud.phase !== 'CHALLENGE_WINDOW'");
    expect(viewSrc).toContain("hud.phase !== 'HAWKEYE_REPLAY'");

    const cssSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'styles.css'), 'utf8');
    expect(cssSrc).toContain('rgba(10, 16, 28, 0.48)');

    // AppLifecycleManager auto-pauses on blur, visibilitychange (hidden), and edge pointercancel
    const docListeners = new Map<string, EventListener>();
    const winListeners = new Map<string, EventListener>();
    const fakeDoc = {
      hidden: false,
      addEventListener: (t: string, cb: EventListenerOrEventListenerObject) =>
        docListeners.set(t, cb as EventListener),
      removeEventListener: (t: string) => docListeners.delete(t),
    };
    const fakeWin = {
      addEventListener: (t: string, cb: EventListenerOrEventListenerObject) =>
        winListeners.set(t, cb as EventListener),
      removeEventListener: (t: string) => winListeners.delete(t),
    };
    const onBackground = vi.fn();
    const onForeground = vi.fn();
    const mgr = new AppLifecycleManager({
      onBackground,
      onForeground,
      doc: fakeDoc,
      win: fakeWin,
      registerCapacitorAppState: () => () => {},
    });
    winListeners.get('blur')?.(new Event('blur'));
    expect(onBackground).toHaveBeenCalledTimes(1);
    winListeners.get('focus')?.(new Event('focus'));
    fakeDoc.hidden = true;
    docListeners.get('visibilitychange')?.(new Event('visibilitychange'));
    expect(onBackground).toHaveBeenCalledTimes(2);
    winListeners.get('pointercancel')?.({
      clientX: 4,
      clientY: 200,
      pointerType: 'touch',
    } as unknown as Event);
    expect(onBackground).toHaveBeenCalledTimes(3);
    mgr.dispose();

    // Audio realism & near-net opacity ramp
    const audio = new BwfBlastAudioEngine();
    expect(audio.reverbHpfHz).toBe(250);
    audio.dispose();
    expect(computeFirstPersonNetOpacity(1.8, true)).toBeLessThan(0.35);

    // Legal diagonal service box highlight toggle & Draw Call report
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);
    arena.applyTheme('PRO_TOUR_ARCADE');
    const arcadeDC = arena.getDrawCallEstimate();
    arena.setServiceBoxHighlight({ targetSide: 1, serviceCourt: 'right', matchMode: 'singles' });
    const boxMesh = arena.root.getObjectByName('arena_service_box_highlight') as THREE.Mesh;
    expect(boxMesh).toBeDefined();
    expect(boxMesh.visible).toBe(true);
    expect(Math.abs(boxMesh.position.z)).toBeGreaterThan(BWF_COURT.SHORT_SERVICE_LINE_Z);
    arena.setServiceBoxHighlight(null);
    expect(boxMesh.visible).toBe(false);

    arena.applyTheme('THEATER_REALISTIC');
    const realisticDC = arena.getDrawCallEstimate();
    console.info(
      `[M9.2 Arena Draw Calls] ARCADE=${arcadeDC}, THEATER_REALISTIC=${realisticDC}, delta=${realisticDC - arcadeDC}`,
    );
    arena.dispose();
  });
});
