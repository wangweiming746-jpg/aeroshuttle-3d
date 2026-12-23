import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CLEAR_MAX_LANDING_ABS_Z,
  FIXED_DT,
  HAWKEYE_MAX_LINE_DISTANCE_MM,
  NET_SHOT_FRONT_MID_MAX_Z,
  PLAYER_NET_CLEARANCE_M,
  SERVER_MIN_SWING_INTERVAL_SEC,
  SWING_ACTIVE_HIT_SEC,
  SWING_RECOVERY_WHIFF_SEC,
  SWING_WHIFF_STAMINA_COST,
  SWING_WINDUP_SEC,
  createActiveUltimate,
  createPlayerState,
  createSeededRng,
  createShuttleState,
  createSwingState,
  getMatchExperienceConfig,
  getRacketPhysicsModifiers,
  isHawkEyeEligibleCall,
  isSwingLocked,
  requestSwing,
  resolveContextualShot,
  resolveRacketHit,
  stepActiveUltimate,
  stepPlayerFootwork,
  stepShuttle,
  stepSwingState,
  type SwingLockContext,
} from '@aeroshuttle/shared';
import { FootworkAssistEngine } from '../assist/footworkAssist.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import type { PlayerFrameInput } from '../input/inputManager.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import { CameraRig } from '../scene/cameraRig.js';
import { computeFirstPersonNetOpacity } from '../scene/courtBuilder.js';

function idleFrame(overrides: Partial<PlayerFrameInput> = {}): PlayerFrameInput {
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
    aimTarget: { x: 0, y: 0, z: -4.2 },
    sliceVelocity: { x: 0, y: 0, z: 0 },
    gamepadConnected: false,
    ...overrides,
  };
}

function simulate240Hz(
  shuttleInit: ReturnType<typeof resolveRacketHit>['shuttle'],
  wind = { x: 0, y: 0, z: 0 },
) {
  let s = shuttleInit;
  let peakY = s.position.y;
  let hitNet = false;
  let landedPos = { ...s.position };
  const opts = { wind, stopOnGround: true };

  for (let i = 0; i < 1600; i++) {
    const res = stepShuttle(s, opts, FIXED_DT);
    s = res.state;
    if (s.position.y > peakY) peakY = s.position.y;
    if (res.netCollision && !res.netCollision.crossedOver) {
      if (res.netCollision.kind === 'mesh' || res.netCollision.kind === 'post') {
        hitNet = true;
        landedPos = { ...res.netCollision.position };
        break;
      }
    }
    if (res.groundImpact) {
      landedPos = { ...res.groundImpact.position };
      break;
    }
  }
  return { landedPos, peakY, hitNet };
}

describe('M8.1 Physics Locks, Anti-Spam Swing FSM, True Net Shot & 4 Real-Device Fixes', () => {
  it('1. Locks CLEAR & ATTACKING_CLEAR strictly <= 6.693 m (N=100, 100% charge, ±1.5 m/s wind, 0% OOB)', () => {
    const N = 100;
    const rng = createSeededRng(81001);
    const racketIds = ['starter_alloy', 'aero_isometric', 'kinetic_aero', 'vortex_box'] as const;
    let maxAbsLandZ = 0;
    let oobCount = 0;

    for (let i = 0; i < N; i++) {
      const isJump = i % 3 === 0;
      const z0 = 3.2 + rng() * 2.8;
      const y0 = isJump ? 2.45 + rng() * 0.45 : 1.75 + rng() * 0.75;
      const charge = i % 2 === 0 ? 1.0 : 0.85 + rng() * 0.15;
      const windZ = (rng() * 2 - 1) * 1.5;
      const windX = (rng() * 2 - 1) * 1.0;
      const targetX = (rng() * 2 - 1) * 2.1;
      const targetZ = -(5.5 + rng() * 1.3);
      const racketMod = getRacketPhysicsModifiers(racketIds[i % racketIds.length]);

      const player = createPlayerState('p_clr', 1, { x: targetX * 0.2, y: isJump ? 0.55 : 0, z: z0 });
      if (isJump) {
        player.isAirborne = true;
        player.action = 'jump';
      }
      const shuttle = createShuttleState({
        position: { x: player.position.x, y: y0, z: z0 - 0.1 },
        velocity: { x: 0, y: -0.8, z: 5 },
      });
      const hit = resolveRacketHit({
        player,
        shuttle,
        intent: 'defense',
        shotCategory: 'CLEAR_LIFT',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: charge * 0.65,
        charge,
        sweetSpotOffset: 0.12,
        wind: { x: windX, y: 0, z: windZ },
        racketModifiers: racketMod,
      });

      const sim = simulate240Hz(hit.shuttle, { x: windX, y: 0, z: windZ });
      const absZ = Math.abs(sim.landedPos.z);
      if (absZ > maxAbsLandZ) maxAbsLandZ = absZ;
      if (absZ > 6.693 || sim.hitNet) oobCount += 1;
    }

    console.info(
      `[M8.1 CLEAR Lock N=${N}] CLEAR_MAX_LANDING_ABS_Z=${CLEAR_MAX_LANDING_ABS_Z.toFixed(3)}m maxActualAbsZ=${maxAbsLandZ.toFixed(3)}m OOB/Net=${oobCount}/${N}`,
    );
    expect(CLEAR_MAX_LANDING_ABS_Z).toBeCloseTo(6.69, 3);
    expect(oobCount).toBe(0);
    expect(maxAbsLandZ).toBeLessThanOrEqual(6.693);
  });

  it('2. Enforces anti-spam swing state machine: <=2 triggers in 1.0s (>=540ms whiff), -5% stamina, 0 when shuttle flying away', () => {
    // 2a. State machine direct test: 10 rapid swing requests in 1.0 s
    let fsm = createSwingState();
    const activeCtx: SwingLockContext = {
      phase: 'IN_RALLY',
      isHumanServer: false,
      myTeamHitLast: false,
      isShuttleGrounded: false,
    };
    const triggerTimes: number[] = [];
    let whiffs = 0;
    const totalSteps = Math.round(1.0 / FIXED_DT);
    const clickEverySteps = Math.floor(totalSteps / 10);

    for (let s = 0; s < totalSteps; s++) {
      const t = s * FIXED_DT;
      if (s % clickEverySteps === 0) {
        const res = requestSwing(
          fsm,
          {
            intent: 'attack',
            category: 'ATTACK',
            chargeLevel: 0.2,
            isHoldRelease: false,
            holdDurationSec: 0,
            sliceVelocity: { x: 0, y: 0, z: 0 },
            inputDeviceMode: 'DESKTOP',
          },
          activeCtx,
        );
        fsm = res.state;
        if (res.accepted) triggerTimes.push(t);
      }
      const step = stepSwingState(fsm, FIXED_DT, activeCtx);
      fsm = step.state;
      if (step.whiffed) whiffs += 1;
      if (step.consumedBufferedSwing) triggerTimes.push(t);
    }

    expect(triggerTimes.length).toBeLessThanOrEqual(2);
    expect(whiffs).toBeGreaterThanOrEqual(1);
    if (triggerTimes.length === 2) {
      const minExpectedInterval = SWING_WINDUP_SEC + SWING_ACTIVE_HIT_SEC + SWING_RECOVERY_WHIFF_SEC - 0.02;
      expect(triggerTimes[1] - triggerTimes[0]).toBeGreaterThanOrEqual(minExpectedInterval);
    }

    // 2b. Away-flight lock: 5 clicks while our team just hit -> 0 triggers
    const awayCtx: SwingLockContext = {
      phase: 'IN_RALLY',
      isHumanServer: false,
      myTeamHitLast: true,
      isShuttleGrounded: false,
    };
    expect(isSwingLocked(awayCtx)).toBe(true);
    let awayFsm = createSwingState();
    let awayTriggers = 0;
    for (let i = 0; i < 5; i++) {
      const r = requestSwing(
        awayFsm,
        {
          intent: 'attack',
          category: 'ATTACK',
          chargeLevel: 0.5,
          isHoldRelease: true,
          holdDurationSec: 0.3,
          sliceVelocity: { x: 0, y: 0, z: 0 },
          inputDeviceMode: 'TOUCH',
        },
        awayCtx,
      );
      awayFsm = r.state;
      if (r.accepted || r.buffered) awayTriggers += 1;
    }
    expect(awayTriggers).toBe(0);

    // 2c. OfflineMatchController whiff deducts -5% burst stamina & emits whiff whoosh audio
    const match = new OfflineMatchController('INTERMEDIATE', 'BWF_21', 'exact', 'singles');
    match.update(1 / 60, idleFrame({ releaseIntent: 'defense', releaseCategory: 'CLEAR_LIFT' }));
    expect(match.getPhase()).toBe('IN_RALLY');
    match.consumeAudioEvents();

    // Advance until AI hits back (lastHitterTeam === 'playerB')
    let aiStruck = false;
    for (let f = 0; f < 300; f++) {
      match.update(1 / 60, idleFrame());
      if (match.getHUDState().lastHitFeedback?.hitter === 'ai') {
        aiStruck = true;
        break;
      }
    }
    expect(aiStruck).toBe(true);
    const staminaBefore = match.getHumanPlayer().burstStamina;
    // Swing while shuttle is still far away on our own far corner so ACTIVE_HIT ends in a whiff
    const humanSide = match.getHumanPlayer().side;
    (match as unknown as { players: { playerA1: { position: { x: number; y: number; z: number } } } }).players.playerA1.position.x = 3.2;
    (match as unknown as { players: { playerA1: { position: { x: number; y: number; z: number } } } }).players.playerA1.position.z = humanSide * 6.5;
    (match as unknown as { shuttle: { position: { x: number; y: number; z: number } } }).shuttle.position.x = -2.2;
    (match as unknown as { shuttle: { position: { x: number; y: number; z: number } } }).shuttle.position.y = 4.2;
    (match as unknown as { shuttle: { position: { x: number; y: number; z: number } } }).shuttle.position.z = -humanSide * 4.0;
    match.update(1 / 60, idleFrame({ releaseIntent: 'attack', releaseCategory: 'ATTACK' }));
    let sawWhiffAudio = false;
    for (let f = 0; f < 25; f++) {
      match.update(1 / 60, idleFrame());
      if (match.consumeAudioEvents().some((e) => e.type === 'whiff')) {
        sawWhiffAudio = true;
        break;
      }
    }
    expect(sawWhiffAudio).toBe(true);
    expect(match.getHumanPlayer().burstStamina).toBeLessThanOrEqual(staminaBefore - SWING_WHIFF_STAMINA_COST + 0.8);
    expect(SERVER_MIN_SWING_INTERVAL_SEC).toBeGreaterThanOrEqual(0.35);

    console.info(
      `[M8.1 Anti-Spam FSM] triggersIn1s=${triggerTimes.length}, whiffs=${whiffs}, awayTriggers=${awayTriggers}, sawWhiffAudio=${sawWhiffAudio}, serverMinInterval=${SERVER_MIN_SWING_INTERVAL_SEC}s`,
    );
  });

  it('3. Dedicated 小球 button (N=80): 0% LIFT/CLEAR, front/mid 100% NET_SHOT (apex<=1.95m, |Z| in [0.30,1.90]m, 0% net fault), backcourt DROP/JUMP_DROP', () => {
    const N = 80;
    const rng = createSeededRng(81003);
    const charges = [0.1, 0.5, 1.0];
    let liftOrClear = 0;
    let frontMidCount = 0;
    let frontMidNetShot = 0;
    let netFaults = 0;
    let maxFrontApex = 0;
    let minFrontZ = 99;
    let maxFrontZ = 0;
    let minFrontSpin = 999;
    let maxFrontSpin = 0;
    let backCount = 0;
    let backValidDrop = 0;
    let maxBackApex = 0;

    for (let i = 0; i < N; i++) {
      const isMandatoryLowCase = i < 6;
      const isFrontMid = isMandatoryLowCase || i < 56;
      const isJumpBack = !isFrontMid && i % 2 === 0;
      const charge = isMandatoryLowCase ? charges[i % 3] : charges[Math.floor(rng() * 3)];

      const absZ = isMandatoryLowCase
        ? 1.2
        : isFrontMid
          ? 0.65 + rng() * (NET_SHOT_FRONT_MID_MAX_Z - 0.65)
          : 3.45 + rng() * 2.2;
      const y0 = isMandatoryLowCase
        ? 0.55
        : isFrontMid
          ? 0.45 + rng() * 0.8
          : isJumpBack
            ? 1.95 + rng() * 0.55
            : 1.85 + rng() * 0.55;
      const targetX = (rng() * 2 - 1) * 1.9;
      const targetZ = -(0.4 + rng() * 1.4);

      const player = createPlayerState('p_net', 1, {
        x: targetX * 0.35,
        y: isJumpBack ? 0.55 : 0,
        z: absZ,
      });
      if (isJumpBack) {
        player.isAirborne = true;
        player.action = 'jump';
      }
      const contactPos = { x: player.position.x, y: y0, z: Math.max(0.55, absZ - 0.1) };
      const decision = resolveContextualShot(
        'TRANSITION_NET',
        player.position,
        contactPos,
        { x: targetX, y: 0, z: targetZ },
        charge,
        { x: (rng() - 0.5) * 1.8, y: 0, z: 0 },
        isJumpBack,
      );
      if (decision.shotType === 'LIFT' || decision.shotType === 'CLEAR') {
        liftOrClear += 1;
      }

      const shuttle = createShuttleState({
        position: contactPos,
        velocity: { x: 0, y: -1.0, z: 3.5 },
      });
      const hit = resolveRacketHit({
        player,
        shuttle,
        intent: 'control',
        shotCategory: 'TRANSITION_NET',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: (rng() - 0.5) * 1.8, y: 0, z: 0 },
        holdDurationSec: charge * 0.65,
        charge,
        sweetSpotOffset: 0.12,
      });

      const sim = simulate240Hz(hit.shuttle);
      const landAbsZ = Math.abs(sim.landedPos.z);

      if (isFrontMid) {
        frontMidCount += 1;
        if (decision.shotType === 'NET_SHOT') frontMidNetShot += 1;
        if (sim.hitNet) netFaults += 1;
        if (sim.peakY > maxFrontApex) maxFrontApex = sim.peakY;
        if (landAbsZ < minFrontZ) minFrontZ = landAbsZ;
        if (landAbsZ > maxFrontZ) maxFrontZ = landAbsZ;
        const absSpin = Math.abs(hit.spinRadPerSec);
        if (absSpin < minFrontSpin) minFrontSpin = absSpin;
        if (absSpin > maxFrontSpin) maxFrontSpin = absSpin;
      } else {
        backCount += 1;
        if (decision.shotType === 'DROP' || decision.shotType === 'JUMP_DROP') {
          backValidDrop += 1;
        }
        if (sim.peakY > maxBackApex) maxBackApex = sim.peakY;
      }
    }

    console.info(
      `[M8.1 小球鍵 N=${N}] liftOrClear=${liftOrClear}, frontMid=${frontMidNetShot}/${frontMidCount}, netFaults=${netFaults}, frontApexMax=${maxFrontApex.toFixed(2)}m, frontZ=[${minFrontZ.toFixed(2)}, ${maxFrontZ.toFixed(2)}]m, spin=[${minFrontSpin.toFixed(1)}, ${maxFrontSpin.toFixed(1)}]rad/s, backDrop=${backValidDrop}/${backCount}, backApexMax=${maxBackApex.toFixed(2)}m`,
    );

    expect(liftOrClear).toBe(0);
    expect(frontMidNetShot).toBe(frontMidCount);
    expect(netFaults).toBe(0);
    expect(maxFrontApex).toBeLessThanOrEqual(1.95);
    expect(minFrontZ).toBeGreaterThanOrEqual(0.3);
    expect(maxFrontZ).toBeLessThanOrEqual(1.9);
    expect(minFrontSpin).toBeGreaterThanOrEqual(40);
    expect(maxFrontSpin).toBeLessThanOrEqual(80);
    expect(backValidDrop).toBe(backCount);
    expect(maxBackApex).toBeLessThanOrEqual(2.6);
  });

  it('4. Verifies 4 real-device bug fixes: FPV pitch<=20°, net opacity 0.16, net clamp 0.48m, Hawk-Eye <=100mm, ult <=0.05s, cooldown sweep & cursor:none', () => {
    // 4a. FPV pitch hard clamp <= 20° at y=9.0 m in BOTH REALISTIC & ARCADE
    for (const playMode of ['REALISTIC', 'ARCADE'] as const) {
      const rig = new CameraRig(null, 16 / 9);
      rig.setPlayMode(playMode);
      rig.setMode('first_person');
      for (let i = 0; i < 60; i++) {
        rig.updateSmart(1 / 60, {
          shuttlePos: { x: 0, y: 9.0, z: -2.0 },
          playerPos: { x: 0, y: 0, z: 3.5 },
          aimTarget: { x: 0, y: 0, z: -4.5 },
          isDeadBall: false,
        });
      }
      const dir = new THREE.Vector3();
      rig.camera.getWorldDirection(dir);
      const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, dir.y))));
      expect(pitchDeg).toBeLessThanOrEqual(20.05);
      expect(pitchDeg).toBeGreaterThanOrEqual(-14.05);
    }
    expect(getMatchExperienceConfig('REALISTIC').fpvMaxPitchDeg).toBe(20);

    // 4b. Near-net white mesh opacity smoothly drops to 0.16 (< 2.3 m)
    expect(computeFirstPersonNetOpacity(1.1, true)).toBeCloseTo(0.16, 2);
    expect(computeFirstPersonNetOpacity(1.8, true)).toBeLessThan(0.34);
    expect(computeFirstPersonNetOpacity(2.7, true)).toBeCloseTo(0.78, 2);

    // 4c. Hard net clearance boundary 0.48 m in physics & FootworkAssistEngine
    expect(PLAYER_NET_CLEARANCE_M).toBe(0.48);
    let p = createPlayerState('p_wall', 1, { x: 0, y: 0, z: 0.7 });
    for (let i = 0; i < 120; i++) {
      p = stepPlayerFootwork(
        p,
        { moveX: 0, moveZ: -1, splitStepPressed: false, lungePressed: false, divePressed: false, jumpPressed: false },
        i * FIXED_DT,
        FIXED_DT,
      );
    }
    expect(p.position.z).toBeGreaterThanOrEqual(0.48);

    const assist = new FootworkAssistEngine('assisted');
    const assistOut = assist.evaluate({
      player: p,
      shuttle: createShuttleState({ position: { x: 0, y: 1.0, z: 0.1 }, velocity: { x: 0, y: -1, z: 2 } }),
      simTime: 0.1,
      dtSec: 1 / 60,
      isRallyActive: true,
      myTeamHitLast: false,
      lastOurShotTarget: null,
      matchMode: 'singles',
      simOptions: { stopOnGround: true },
      rawMoveX: 0,
      rawMoveZ: 0,
      rawSplitStepPressed: false,
    });
    expect(assistOut.baseRecoveryPos.z).toBeGreaterThanOrEqual(0.48);

    // 4d. Hawk-Eye threshold <= 100 mm (reject 298.7 mm!)
    expect(HAWKEYE_MAX_LINE_DISTANCE_MM).toBe(100);
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_OUT',
        winnerSide: 'playerB',
        isGroundLineCall: true,
        absDistanceToLineMm: 298.7,
      }),
    ).toBe(false);
    expect(
      isHawkEyeEligibleCall({
        reason: 'LINE_IN',
        winnerSide: 'playerA',
        isGroundLineCall: true,
        absDistanceToLineMm: 85,
      }),
    ).toBe(true);

    // 4e. Active ultimate unmounts when remainingSec <= 0.05 s
    const ult = { ...createActiveUltimate('METEOR_SMASH', 'human', 1), remainingSec: 0.06 };
    expect(stepActiveUltimate(ult, 0.02)).toBeNull();

    // 4f. Radial Cooldown Sweep renders on Stage 3 right-hand shot buttons without breaking layout
    const tc = new TouchInputController(() => 1000);
    const html = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: tc,
        isServeTurn: false,
        isServePhase: false,
        modalLocked: false,
        canRenderChargeBar: true,
        swingCooldownRatio: 0.65,
        swingIsWhiff: true,
        onUnlockAudio: () => {},
      }),
    );
    expect(html).toContain('data-testid="touch-cooldown-sweep"');
    expect(html).toContain('touch-fan-attack');
    expect(html).toContain('touch-fan-clear');
    expect(html).toContain('touch-fan-net');

    // 4g. Active match canvas hides OS cursor via match-cursor-hidden
    const offlineViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/views/OfflineMatchView.tsx'),
      'utf8',
    );
    const onlineViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/views/OnlineMatchView.tsx'),
      'utf8',
    );
    expect(offlineViewSrc).toContain('match-cursor-hidden');
    expect(onlineViewSrc).toContain('match-cursor-hidden');
  });
});
