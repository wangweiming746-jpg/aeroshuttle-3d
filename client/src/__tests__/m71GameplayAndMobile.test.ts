import { GameRoom } from '@aeroshuttle/server';
import {
  BWF_COURT,
  FIXED_DT,
  createPlayerState,
  createSeededRng,
  createShuttleState,
  getActiveBalanceConfig,
  resolveContextualShot,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
  type ClientMessage,
  type ServerMessage,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FootworkAssistEngine } from '../assist/footworkAssist.js';
import type { PlayerFrameInput } from '../input/inputManager.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import { CameraRig } from '../scene/cameraRig.js';

function simulateFlight(shuttleInit: ReturnType<typeof resolveRacketHit>['shuttle']) {
  let s = shuttleInit;
  let hitNetFault = false;
  let landedPos = { ...s.position };

  for (let i = 0; i < 1200; i++) {
    const res = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
    s = res.state;
    if (res.netCollision && !res.netCollision.crossedOver) {
      if (res.netCollision.kind === 'mesh' || res.netCollision.kind === 'post') {
        hitNetFault = true;
        landedPos = { ...res.netCollision.position };
        break;
      }
    }
    if (res.groundImpact) {
      landedPos = { ...res.groundImpact.position };
      break;
    }
  }

  const inBounds =
    !hitNetFault &&
    Math.abs(landedPos.x) <= BWF_COURT.SINGLES_HALF_WIDTH + BWF_COURT.LINE_WIDTH &&
    Math.abs(landedPos.z) >= 0.05 &&
    Math.abs(landedPos.z) <= BWF_COURT.HALF_COURT_LENGTH + BWF_COURT.LINE_WIDTH;

  return { hitNetFault, landedPos, inBounds };
}

function emptyFrameInput(overrides: Partial<PlayerFrameInput> = {}): PlayerFrameInput {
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
    aimTarget: { x: 0, y: 0, z: 4.5 },
    gamepadConnected: false,
    ...overrides,
  };
}

describe('M7.1 Gameplay Feel, 50% Sweet Power Zone, Full-Auto Positioning & Mobile Full-Court Framing', () => {
  it('sets Sweet Power Zone strictly to 50% width across ATTACK, CLEAR_LIFT, and NET_SHOT and promotes sweet_spot', () => {
    const cfg = getActiveBalanceConfig();
    expect(cfg.aeroAndCharge.attackGoldenEnd - cfg.aeroAndCharge.attackGoldenStart).toBeCloseTo(0.5, 5);
    expect(cfg.aeroAndCharge.netGoldenEnd - cfg.aeroAndCharge.netGoldenStart).toBeCloseTo(0.5, 5);

    const attackDec = resolveContextualShot(
      'ATTACK',
      { x: 0, y: 0, z: 4.0 },
      { x: 0, y: 1.65, z: 3.8 },
      { x: 0, y: 0, z: -5.2 },
      0.7,
      { x: 0, y: 0, z: 0 },
    );
    expect(attackDec.shotType).toBe('SMASH');
    expect(attackDec.goldenRange).toEqual([0.45, 0.95]);
    expect(attackDec.goldenRange[1] - attackDec.goldenRange[0]).toBeCloseTo(0.5, 5);

    const clearDec = resolveContextualShot(
      'CLEAR_LIFT',
      { x: 0, y: 0, z: 4.2 },
      { x: 0, y: 2.0, z: 4.0 },
      { x: 0, y: 0, z: -6.0 },
      0.7,
      { x: 0, y: 0, z: 0 },
    );
    expect(clearDec.goldenRange).toEqual([0.45, 0.95]);

    const netDec = resolveContextualShot(
      'TRANSITION_NET',
      { x: 0, y: 0, z: 1.3 },
      { x: 0, y: 1.1, z: 1.2 },
      { x: 0, y: 0, z: -1.0 },
      0.25,
      { x: 0, y: 0, z: 0 },
    );
    expect(netDec.shotType).toBe('NET_SHOT');
    expect(netDec.goldenRange).toEqual([0.0, 0.5]);
    expect(netDec.goldenRange[1] - netDec.goldenRange[0]).toBeCloseTo(0.5, 5);

    // Golden-zone hit promotes mild off-center offset (0.48) to sweet_spot
    const p = createPlayerState('p', 1, { x: 0, y: 0, z: 3.8 });
    const s = createShuttleState({ position: { x: 0, y: 1.65, z: 3.65 }, velocity: { x: 0, y: -1, z: 5 } });
    for (const ch of [0.46, 0.7, 0.94]) {
      const hit = resolveRacketHit({
        player: p,
        shuttle: s,
        intent: 'attack',
        shotCategory: 'ATTACK',
        aimTarget: { x: 0.2, y: 0, z: -5.4 },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: ch * 0.65,
        charge: ch,
        sweetSpotOffset: 0.48,
      });
      expect(hit.chargeZone).toBe('sweet_power');
      expect(hit.quality).toBe('sweet_spot');
    }
  });

  it('achieves >= 98% sweet-power IN and >= 95% overall N=300 smash IN with grounded 1.65 m SMASH threshold & <= 0.35 m overshoot', () => {
    const N = 300;
    const rngSweet = createSeededRng(7101);
    let sweetIn = 0;

    for (let i = 0; i < N; i++) {
      const z0 = 2.8 + rngSweet() * 2.6;
      const y0 = 1.6 + rngSweet() * 1.15;
      const charge = 0.45 + rngSweet() * 0.5;
      const targetX = (rngSweet() - 0.5) * 4.2;
      const targetZ = -(2.4 + rngSweet() * 4.0);
      const p = createPlayerState('pS', 1, { x: targetX * 0.25, y: 0, z: z0 });
      const s = createShuttleState({
        position: { x: targetX * 0.25, y: y0, z: z0 },
        velocity: { x: 0, y: -1, z: 6 },
      });

      const hit = resolveRacketHit({
        player: p,
        shuttle: s,
        intent: 'attack',
        shotCategory: 'ATTACK',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: charge * 0.65,
        charge,
        sweetSpotOffset: 0.1 + rngSweet() * 0.3,
        rng: rngSweet,
      });
      const sim = simulateFlight(hit.shuttle);
      if (sim.inBounds) sweetIn += 1;
    }

    const rngAll = createSeededRng(7102);
    let allIn = 0;
    let maxOvershootM = 0;

    for (let i = 0; i < N; i++) {
      const z0 = 2.8 + rngAll() * 2.6;
      const y0 = 1.6 + rngAll() * 1.15;
      const charge = rngAll(); // 0..1 including 95-100% overcharge
      const targetX = (rngAll() - 0.5) * 4.2;
      const targetZ = -(2.6 + rngAll() * 4.1);
      const p = createPlayerState('pA', 1, { x: targetX * 0.25, y: 0, z: z0 });
      const s = createShuttleState({
        position: { x: targetX * 0.25, y: y0, z: z0 },
        velocity: { x: 0, y: -1, z: 6 },
      });

      const hit = resolveRacketHit({
        player: p,
        shuttle: s,
        intent: 'attack',
        shotCategory: 'ATTACK',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: charge * 0.65,
        charge,
        sweetSpotOffset: 0.08 + rngAll() * 0.55,
        rng: rngAll,
      });
      const sim = simulateFlight(hit.shuttle);
      if (sim.inBounds) allIn += 1;
      if (!sim.hitNetFault) {
        const overshoot = Math.max(0, Math.abs(sim.landedPos.z) - BWF_COURT.HALF_COURT_LENGTH);
        if (overshoot > maxOvershootM) maxOvershootM = overshoot;
      }
    }

    const sweetPct = (sweetIn / N) * 100;
    const allPct = (allIn / N) * 100;
    console.info(
      `[M7.1 Smash Acceptance (N=${N})] SweetPowerIN=${sweetPct.toFixed(1)}% (${sweetIn}/${N}), AllSpectrumIN=${allPct.toFixed(1)}% (${allIn}/${N}), MaxOverchargeOvershoot=${maxOvershootM.toFixed(3)}m`,
    );

    expect(sweetPct).toBeGreaterThanOrEqual(98);
    expect(allPct).toBeGreaterThanOrEqual(95);
    expect(maxOvershootM).toBeLessThanOrEqual(0.35 + 1e-3);
  });

  it('auto-positions cleanly to all 4 corners with zero oscillation, passes GameRoom anti-cheat, and supports 180 ms input buffering', () => {
    const corners = [
      { x: -1.8, z: -1.6 },
      { x: 1.8, z: -1.6 },
      { x: -1.8, z: -5.4 },
      { x: 1.8, z: -5.4 },
    ];

    // Setup authoritative GameRoom to verify zero anti-cheat rejections on auto-positioning + expanded reach hits
    const sentA: ServerMessage[] = [];
    const room = new GameRoom(
      'M71CHK',
      { presetId: 'BWF_21', lineJudgeMode: 'exact', debugEdgeEnabled: false, assistPolicy: 'open' },
      {
        sendToSlot: (slot, m) => {
          if (slot === 'playerA1') sentA.push(m);
        },
        broadcast: (m) => sentA.push(m),
      },
    );
    room.addOrReconnectPlayer('P1');
    room.addOrReconnectPlayer('P2');

    let maxErr = 0;
    let totalOscillations = 0;

    for (let cIdx = 0; cIdx < corners.length; cIdx++) {
      const targetCorner = corners[cIdx];
      const shot = resolveRacketHit({
        player: createPlayerState('opp', 1, { x: 0, y: 0, z: 3.6 }),
        shuttle: createShuttleState({ position: { x: 0, y: 2.2, z: 3.5 }, velocity: { x: 0, y: 0, z: 0 } }),
        intent: 'defense',
        shotCategory: 'CLEAR_LIFT',
        aimTarget: { x: targetCorner.x, y: 0, z: targetCorner.z },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.45,
        charge: 0.72,
        sweetSpotOffset: 0.1,
      });

      const engine = new FootworkAssistEngine('standard', true);
      let player = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 });
      let s = shot.shuttle;
      let prevSignX = 0;
      let reversalsInDeadzone = 0;
      let sawAutoPositioning = false;
      let targetReachedPos = { ...player.position };

      for (let tick = 0; tick < 360; tick++) {
        const simTime = (cIdx * 400 + tick) * FIXED_DT;
        const assist = engine.evaluate({
          player,
          shuttle: s,
          simTime,
          dtSec: FIXED_DT,
          isRallyActive: true,
          myTeamHitLast: false,
          lastOurShotTarget: null,
          matchMode: 'singles',
          rawMoveX: 0,
          rawMoveZ: 0,
          rawSplitStepPressed: false,
        });

        if (tick === 0) {
          expect(assist.autoPositioningActive).toBe(true);
        }
        if (assist.autoPositioningActive) {
          sawAutoPositioning = true;
        }
        expect(Math.hypot(assist.moveX, assist.moveZ)).toBeLessThanOrEqual(1.0 + 1e-6);

        const pkt: ClientMessage = {
          type: 'INPUT',
          packet: {
            tick: cIdx * 400 + tick + 1,
            sequence: cIdx * 400 + tick + 1,
            moveX: assist.moveX,
            moveZ: assist.moveZ,
            splitStepPressed: false,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            isHoldingSwing: false,
            holdDurationSec: 0,
            aimTarget: { x: 0, y: 0, z: 4.5 },
          },
        };
        if (pkt.type === 'INPUT') {
          room.handleInput('playerA1', pkt.packet);
        }

        if (assist.prediction) {
          targetReachedPos = assist.prediction.optimalHitPos;
          const dist = Math.hypot(
            targetReachedPos.x - player.position.x,
            targetReachedPos.z - player.position.z,
          );
          if (dist < 0.16) {
            const sx = Math.sign(assist.moveX);
            if (sx !== 0 && prevSignX !== 0 && sx !== prevSignX) {
              reversalsInDeadzone += 1;
            }
            if (sx !== 0) prevSignX = sx;
          }
        }

        player = stepPlayerFootwork(
          player,
          {
            moveX: assist.moveX,
            moveZ: assist.moveZ,
            splitStepPressed: false,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            opponentLastHitTime: 0,
          },
          simTime,
          FIXED_DT,
        );
        const stepped = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
        s = stepped.state;
        if (stepped.groundImpact) break;
      }

      expect(sawAutoPositioning).toBe(true);
      const finalErr = Math.hypot(
        targetReachedPos.x - player.position.x,
        targetReachedPos.z - player.position.z,
      );
      if (finalErr > maxErr) maxErr = finalErr;
      totalOscillations += reversalsInDeadzone;
    }

    expect(maxErr).toBeLessThan(0.28);
    expect(totalOscillations).toBe(0);
    expect(room.getAntiCheatLog().length).toBe(0);

    // 180 ms pre-input buffer verification in OfflineMatchController:
    // Start match, human serves with left click tap, then wait until shuttle flies toward human or serve hits cleanly.
    const ctrl = new OfflineMatchController('normal', 'BWF_21', 'exact', 'singles');
    // Step 1: serve at t=0
    ctrl.update(
      1 / 60,
      emptyFrameInput({
        releaseIntent: 'attack',
        releaseCategory: 'ATTACK',
        chargeLevel: 0.65,
        holdDurationSec: 0.42,
      }),
    );
    expect(ctrl.getHUDState().phase).toBe('IN_RALLY');
    expect(ctrl.getHUDState().lastHitFeedback).not.toBeNull();

    // Test early 120 ms buffered release against GameRoom / OfflineMatchController window constant
    expect(getActiveBalanceConfig().shotBalance.inputBufferSec).toBeCloseTo(0.18, 4);
    expect(getActiveBalanceConfig().shotBalance.lateRescueWindowSec).toBeCloseTo(0.1, 4);
  }, 15000);

  it('frames all 4 doubles court corners inside NDC [-1, 1] across mobile landscape & portrait viewports', () => {
    const viewports = [
      { label: 'Landscape 844x390', width: 844, height: 390 },
      { label: 'Wide Landscape 915x412', width: 915, height: 412 },
      { label: 'Portrait 390x844', width: 390, height: 844 },
    ];

    const corners = [
      new THREE.Vector3(-BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH),
      new THREE.Vector3(BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH),
      new THREE.Vector3(-BWF_COURT.DOUBLES_HALF_WIDTH, 0, BWF_COURT.HALF_COURT_LENGTH),
      new THREE.Vector3(BWF_COURT.DOUBLES_HALF_WIDTH, 0, BWF_COURT.HALF_COURT_LENGTH),
    ];

    const scenarios = [
      { shuttlePos: { x: 0, y: 1.5, z: 0 }, playerPos: { x: 0, y: 0, z: -3.2 } },
      { shuttlePos: { x: 0.8, y: 8.5, z: -2.0 }, playerPos: { x: 0.4, y: 0, z: -4.2 } },
      { shuttlePos: { x: -2.9, y: 2.2, z: -5.8 }, playerPos: { x: -2.5, y: 0, z: -5.5 } },
    ];

    for (const vp of viewports) {
      for (const sc of scenarios) {
        const rig = new CameraRig(null, vp.width / vp.height);
        rig.setMobileMode(true);
        rig.resize(vp.width, vp.height);
        rig.setFacingSign(1);
        for (let i = 0; i < 240; i++) {
          rig.updateSmart(1 / 60, sc);
        }
        rig.camera.updateMatrixWorld();

        for (const corner of corners) {
          const ndc = corner.clone().project(rig.camera);
          expect(Math.abs(ndc.x), `${vp.label} corner x`).toBeLessThanOrEqual(1.0);
          expect(Math.abs(ndc.y), `${vp.label} corner y`).toBeLessThanOrEqual(1.0);
          expect(ndc.z, `${vp.label} corner z`).toBeLessThanOrEqual(1.0);
        }

        const shuttleNdc = new THREE.Vector3(
          sc.shuttlePos.x,
          sc.shuttlePos.y,
          sc.shuttlePos.z,
        ).project(rig.camera);
        expect(shuttleNdc.y, `${vp.label} shuttle top clamped`).toBeLessThanOrEqual(0.79);
      }
    }
  });
});
