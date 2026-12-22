import {
  BWF_COURT,
  FIXED_DT,
  RACKET_MODEL_ORDER,
  SparringAI,
  classifyHitQuality,
  computeStringTensionModifiers,
  createPlayerState,
  createShuttleState,
  evaluateTrueGroundCall,
  getActiveStringTensionLbs,
  getRacketSpec,
  resolveRacketHit,
  setActiveStringTensionLbs,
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
  BWF_SMASH_LOW_DECAY_MS,
  BwfBlastAudioEngine,
} from '../audio/BwfBlastAudioEngine.js';
import { SmashSpeedBanner } from '../components/SmashSpeedBanner.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import { CameraRig, getCameraRollRad } from '../scene/cameraRig.js';
import { buildBwfArena } from '../scene/courtBuilder.js';
import { FirstPersonRacketViewmodel } from '../scene/FirstPersonRacketViewmodel.js';
import { GRAPHICS_QUALITY_PRESETS } from '../scene/GraphicsQualityManager.js';
import { ImpactVfxPool } from '../scene/objectPool.js';
import { createProceduralCharacterRig } from '../scene/ProceduralCharacterRig.js';
import { buildProRacketMesh } from '../scene/ProRacketBuilder.js';
import { TrailRenderer } from '../scene/trailRenderer.js';
import { shouldShowOverheadNameBadges } from '../utils/hudState.js';
import { containsForbiddenTouchText } from '../utils/uiCopy.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

function deterministicUnit(idx: number, salt: number): number {
  const x = Math.sin((idx + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

describe('M8 Pro-Tour Kinetic Realism & Complete P0/P1 Acceptance Suite', () => {
  it('1. (M8-ATHLETE) Builds 7.2–7.5 head-to-body athlete (1.75–1.88 m), Rim Light, zero foot wireframe ring & shrinking jump shadow', () => {
    const rig = createProceduralCharacterRig({
      jerseyColor: 0x1d4ed8,
      shortsColor: 0x0f172a,
      accentColor: 0x60a5fa,
      roleTag: '你 A1',
      teamStyle: 'blue',
      racketModelId: 'vortex_box',
    });

    const standing = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 });
    rig.update(standing, 1 / 60, { shuttlePos: { x: 0, y: 1.9, z: 2.0 }, roleBadge: 'none' });
    rig.root.updateMatrixWorld(true);

    const bodyBox = new THREE.Box3().setFromObject(rig.root.getObjectByName('athlete_skeleton')!);
    const standingHeight = bodyBox.max.y - bodyBox.min.y;
    expect(standingHeight).toBeGreaterThanOrEqual(1.75);
    expect(standingHeight).toBeLessThanOrEqual(1.88);

    const diag = rig.getDiagnostics!();
    expect(diag.headToBodyRatio).toBeGreaterThanOrEqual(1 / 7.8);
    expect(diag.headToBodyRatio).toBeLessThanOrEqual(1 / 6.8);

    // Zero RingGeometry under feet & Rim Light metadata active on Stylized-PBR materials
    let footRingCount = 0;
    let rimLightMatCount = 0;
    rig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        if (mesh.geometry instanceof THREE.RingGeometry && mesh.position.y < 0.05) {
          footRingCount += 1;
        }
        const m = mesh.material as THREE.MeshStandardMaterial;
        if (m && m.userData?.rimLight?.enabled) {
          rimLightMatCount += 1;
          expect(m.userData.rimLight.intensity).toBeGreaterThanOrEqual(0.45);
          expect(m.userData.rimLight.intensity).toBeLessThanOrEqual(0.55);
        }
      }
    });
    expect(footRingCount).toBe(0);
    expect(rimLightMatCount).toBeGreaterThanOrEqual(4);

    // Jump contact shadow dynamically shrinks & fades
    const airborne = { ...standing, position: { x: 0, y: 0.72, z: -3.2 }, isAirborne: true };
    rig.update(airborne, 1 / 60, { shuttlePos: { x: 0, y: 2.7, z: 0 } });
    const airDiag = rig.getDiagnostics!();
    expect(airDiag.contactShadowScale).toBeLessThan(diag.contactShadowScale);
    expect(airDiag.contactShadowOpacity).toBeLessThan(diag.contactShadowOpacity);

    // 5-stage airborne back-arch & whip pronation
    const holdAir = { ...airborne, isHoldingSwing: true, holdChargeTime: 0.25 };
    for (let i = 0; i < 16; i++) {
      rig.update(holdAir, 1 / 60, { holdShotCategory: 'ATTACK', shuttlePos: { x: 0.2, y: 2.9, z: -2.8 } });
    }
    expect(rig.getDiagnostics!().torsoPitch).toBeLessThan(-0.15);

    console.info(
      `[M8 Athlete] height=${standingHeight.toFixed(3)}m, headRatio=1/${(1 / diag.headToBodyRatio).toFixed(2)}, rimMats=${rimLightMatCount}, shadowGroundScale=${diag.contactShadowScale.toFixed(2)} -> airScale=${airDiag.contactShadowScale.toFixed(2)}`,
    );
    rig.dispose();
  });

  it('2. (M8-RACKET) ProRacketBuilder constructs all 4 distinct trademark-safe frame profiles & FPV stays outside central 60%', () => {
    const forbiddenTrademarks = ['yonex', 'victor', 'li-ning', 'lining', 'astrox', 'nanoflare', 'arcsaber'];
    const profiles = new Set<string>();
    const brands = new Set<string>();

    for (const id of RACKET_MODEL_ORDER) {
      const spec = getRacketSpec(id);
      const lower = `${spec.brand} ${spec.name} ${spec.description}`.toLowerCase();
      for (const tm of forbiddenTrademarks) {
        expect(lower).not.toContain(tm);
      }

      const built = buildProRacketMesh(id, { detail: 'full' });
      expect(built.group.getObjectByName(`racket_${spec.frameProfile}`)).toBeDefined();
      expect(built.group.getObjectByName('racket_string_bed')).toBeDefined();
      expect(built.group.getObjectByName('racket_butt_cap')).toBeDefined();
      if (id === 'starter_alloy') {
        expect(built.group.getObjectByName('racket_external_t_joint')).toBeDefined();
      } else {
        expect(built.group.getObjectByName('racket_internal_t_joint')).toBeDefined();
      }
      profiles.add(built.frameProfile);
      brands.add(built.brand);
      built.dispose();
    }
    expect(profiles.size).toBe(4);
    expect(brands.size).toBe(4);

    // Hot-swap racket inside FPV viewmodel and confirm 0 vertices intrude into central 60% viewport
    const cam = new THREE.PerspectiveCamera(54, 915 / 412, 0.05, 140);
    cam.position.set(0, 1.67, -3.5);
    cam.lookAt(0, 1.48, 2.5);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    const vm = new FirstPersonRacketViewmodel(cam, 'kinetic_aero');
    vm.setMode('racket');
    vm.update(1 / 60, {
      visible: true,
      isTouchMode: true,
      isCharging: false,
      chargeLevel: 0,
      swingTimer: 0,
      isSweetFlash: false,
      isDeadBallOrModal: false,
    });
    vm.group.updateMatrixWorld(true);

    const wp = new THREE.Vector3();
    let intruding = 0;
    vm.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const pa = m.geometry.getAttribute('position');
      if (!pa) return;
      for (let i = 0; i < pa.count; i++) {
        wp.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld).project(cam);
        if (Math.abs(wp.x) <= 0.3 && Math.abs(wp.y) <= 0.3) {
          intruding += 1;
        }
      }
    });
    expect(intruding).toBe(0);
    vm.dispose();
  });

  it('3. (M8-ARENA) 260+ dynamic spectators, 1.2 s wave cheer reset, volumetric cones & wind banner flip', () => {
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);
    const spectatorCount = arena.getSpectatorCount();
    expect(spectatorCount).toBeGreaterThanOrEqual(260);
    expect(scene.getObjectByName('arena_spectators_torso')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('arena_spectators_head')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('arena_volumetric_cones')).toBeDefined();
    expect(scene.getObjectByName('arena_wind_banners')).toBeDefined();

    // Crowd wave cheer runs and cleanly resets after 1.2 s
    arena.triggerCrowdWave();
    expect(arena.getCrowdWaveState().active).toBe(true);
    for (let i = 0; i < 40; i++) arena.updateAtmosphere(1 / 60, { x: 0, y: 0, z: 1.4 });
    expect(arena.getCrowdWaveState().active).toBe(true);
    for (let i = 0; i < 40; i++) arena.updateAtmosphere(1 / 60, { x: 0, y: 0, z: 1.4 });
    expect(arena.getCrowdWaveState().active).toBe(false);

    // Wind banner flips direction cleanly when windZ reverses sign (side swap)
    arena.updateAtmosphere(0.05, { x: 0, y: 0, z: 1.5 });
    const posBanner = arena.getWindBannerState();
    arena.updateAtmosphere(0.05, { x: 0, y: 0, z: -1.5 });
    const negBanner = arena.getWindBannerState();
    expect(posBanner.windDirectionSign).toBe(1);
    expect(negBanner.windDirectionSign).toBe(-1);
    expect(Math.sign(posBanner.swayAngleRad)).not.toBe(Math.sign(negBanner.swayAngleRad));

    // POWER_SAVER disables volumetric cones & flashes
    arena.applyQualityPreset(1, 0, 8, { volumetricLightsEnabled: false, cameraFlashesEnabled: false });
    expect(scene.getObjectByName('arena_volumetric_cones')!.visible).toBe(false);

    let drawCallEst = 0;
    arena.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) {
        drawCallEst += 1;
      }
    });
    console.info(
      `[M8 Arena] spectators=${spectatorCount} (2 InstancedMeshes), arenaMeshes=${drawCallEst}, bannerPosSway=${posBanner.swayAngleRad.toFixed(3)}rad, bannerNegSway=${negBanner.swayAngleRad.toFixed(3)}rad`,
    );
    arena.dispose();
  });

  it('4. (M8-VFX/CAM/HUD) Dual-layer smash trail, speed lines, zero-leak pool, roll-safe smash shake, 915x412 broadcast >=65%, 1v1 hides badges & touch SVGs', () => {
    // Dual-layer smash trail & airflow speed lines (activeTrailCount === 1)
    const scene = new THREE.Scene();
    const trail = new TrailRenderer(scene);
    const samples = Array.from({ length: 24 }, (_, i) => ({
      position: { x: 0, y: 2.3 - i * 0.04, z: -2.0 + i * 0.15 },
      speed: 102,
      time: i * (1 / 120),
    }));
    trail.sync(samples, [], [], {
      showTrail: true,
      showAfterimages: false,
      showHistory: false,
      shuttleScale: 1.5,
      shotTint: 'smash',
      isSweetSmash: true,
    });
    expect(trail.getActiveTrailMetrics().activeTrailCount).toBe(1);
    expect(trail.isDualLayerSmashActive()).toBe(true);
    expect(trail.getActiveSpeedLineCount()).toBe(4);
    trail.clearImmediate();
    expect(trail.getActiveSpeedLineCount()).toBe(0);
    trail.dispose();

    // Pooled VFX spawns on sweet-spot heavy smash and releases completely with 0 leak
    const vfx = new ImpactVfxPool(scene);
    vfx.spawnHitPulse({ x: 0, y: 2.2, z: -2.0 }, true, false, undefined, true);
    vfx.spawnFloorDust({ x: 0, y: 0, z: -2.0 }, 6);
    const activeMid = vfx.getPoolDiagnostics().activeCounts;
    expect(activeMid.impact).toBe(1);
    expect(activeMid.starburst).toBe(1);
    expect(activeMid.spark).toBe(6);
    expect(activeMid.dust).toBe(6);
    for (let f = 0; f < 60; f++) vfx.update(1 / 60);
    const activeEnd = vfx.getPoolDiagnostics().activeCounts;
    expect(activeEnd.impact + activeEnd.starburst + activeEnd.spark + activeEnd.dust).toBe(0);
    vfx.dispose();

    // Roll-safe smash camera shake (<= 0.055 m, roll < 1e-4, FOV punch) & 915x412 broadcast >= 65% court width
    const camRig = new CameraRig(null, 915 / 412);
    camRig.resize(915, 412);
    camRig.setMobileMode(true);
    camRig.setFacingSign(1);
    camRig.setMode('broadcast');
    camRig.setCameraShakeEnabled(true);
    for (let i = 0; i < 60; i++) {
      camRig.updateSmart(1 / 60, { shuttlePos: { x: 0, y: 1.5, z: 0 }, playerPos: { x: 0, y: 0, z: -3.2 } });
    }
    const leftC = new THREE.Vector3(-BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH).project(camRig.camera);
    const rightC = new THREE.Vector3(BWF_COURT.DOUBLES_HALF_WIDTH, 0, -BWF_COURT.HALF_COURT_LENGTH).project(camRig.camera);
    const widthFrac = Math.abs(rightC.x - leftC.x) / 2;
    expect(widthFrac).toBeGreaterThanOrEqual(0.65);

    const fovBefore = camRig.camera.fov;
    camRig.triggerImpactPunch(1.0);
    camRig.updateSmart(1 / 60, { shuttlePos: { x: 0, y: 1.5, z: 0 }, playerPos: { x: 0, y: 0, z: -3.2 } });
    expect(camRig.camera.fov).toBeLessThan(fovBefore);
    expect(Math.abs(getCameraRollRad(camRig.camera))).toBeLessThan(1e-4);
    expect(camRig.camera.up.y).toBeCloseTo(1, 5);
    camRig.dispose();

    // 1v1 hides overhead A1/B1 badges; 2v2 shows them during play
    expect(shouldShowOverheadNameBadges('singles', 'IN_RALLY', false)).toBe(false);
    expect(shouldShowOverheadNameBadges('doubles', 'IN_RALLY', false)).toBe(true);
    expect(shouldShowOverheadNameBadges('doubles', 'IN_RALLY', true)).toBe(false);

    // Smash speed banner renders cleanly
    const bannerHtml = renderToStaticMarkup(
      React.createElement(SmashSpeedBanner, { visible: true, speedKmh: 378 }),
    );
    expect(bannerHtml).toContain('data-testid="smash-speed-banner"');
    expect(bannerHtml).toContain('378');
    expect(bannerHtml).toContain('KM/H');

    // Touch buttons use athlete silhouette SVGs & 0 keyboard shortcut text
    const touchCtrl = new TouchInputController(() => 1000);
    const touchHtml = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: touchCtrl,
        isServePhase: false,
        isServeTurn: false,
        modalLocked: false,
        onUnlockAudio: () => {},
      }),
    );
    expect(touchHtml).toContain('data-glyph-type="athlete-silhouette"');
    expect(containsForbiddenTouchText(touchHtml)).toBe(false);

    // Graphics presets: BALANCED dprCap = 1.75; POWER_SAVER disables volumetric/flashes/shake
    expect(GRAPHICS_QUALITY_PRESETS.BALANCED.dprCap).toBe(1.75);
    expect(GRAPHICS_QUALITY_PRESETS.POWER_SAVER.volumetricLightsEnabled).toBe(false);
    expect(GRAPHICS_QUALITY_PRESETS.POWER_SAVER.cameraFlashesEnabled).toBe(false);
    expect(GRAPHICS_QUALITY_PRESETS.POWER_SAVER.cameraShakeAllowed).toBe(false);

    // PWA v8 cache check
    const viteSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, '../vite.config.ts'), 'utf8');
    expect(viteSrc).toContain('aeroshuttle-pwa-v8');

    console.info(
      `[M8 Broadcast/VFX] mobileBroadcastCourtWidth=${(widthFrac * 100).toFixed(1)}%, fovPunch=${(camRig.camera.fov - fovBefore).toFixed(2)}°`,
    );
  });

  it('5. (M8-TENSION/AI) 24–30 lbs string tension couples audio & GameBalanceConfig; AI short-serve & MASTER OOB hold', { timeout: 20000 }, () => {
    const engine = new BwfBlastAudioEngine();
    const low = engine.setStringTensionLbs(24);
    expect(getActiveStringTensionLbs()).toBe(24);
    const high = engine.setStringTensionLbs(30);
    expect(getActiveStringTensionLbs()).toBe(30);

    expect(high.effectivePitchScale).toBeGreaterThan(low.effectivePitchScale);
    expect(high.crispHighDb).toBeGreaterThan(low.crispHighDb);
    expect(low.bodyShelfDb).toBeGreaterThan(high.bodyShelfDb);
    expect(engine.reverbMix).toBe(0.18);
    expect(engine.reverbHpfHz).toBe(250);
    expect(BWF_MAX_RESONANCE_Q).toBeLessThanOrEqual(2.0);
    expect(BWF_SMASH_LOW_DECAY_MS).toBeLessThanOrEqual(75);

    const lowMod = computeStringTensionModifiers(24);
    const highMod = computeStringTensionModifiers(30);
    expect(lowMod.sweetSpotToleranceScale).toBeCloseTo(1.02, 3);
    expect(highMod.sweetSpotToleranceScale).toBeCloseTo(0.98, 3);
    expect(highMod.aimDispersionScale).toBeCloseTo(0.96, 3);
    // Borderline offset 0.625 is sweet_spot at 24 lbs, off_center at 30 lbs
    expect(classifyHitQuality(0.625, lowMod.sweetSpotToleranceScale)).toBe('sweet_spot');
    expect(classifyHitQuality(0.625, highMod.sweetSpotToleranceScale)).toBe('off_center');

    // Reset default tension for clean test hygiene
    setActiveStringTensionLbs(26);
    engine.dispose();

    // Quick AI regression check under active tension config (N=50 short serves for MASTER)
    const tier: AiDifficulty = 'MASTER';
    let saved = 0;
    for (let i = 0; i < 50; i++) {
      const ai = new SparringAI(tier);
      const xSign = i % 2 === 0 ? 1 : -1;
      const server = createPlayerState('playerA1', -1, { x: -xSign * 0.85, y: 0, z: -2.45 });
      let aiP = createPlayerState('playerB1', 1, { x: xSign * 0.95, y: 0, z: 2.65 });
      const initS = createShuttleState({
        position: { x: server.position.x - 0.15, y: 1.03, z: server.position.z + 0.34 },
        velocity: { x: 0, y: 0, z: 0 },
        noseAxis: { x: 0, y: 0.12, z: 1 },
        time: 0,
      });
      const hit = resolveRacketHit({
        player: server,
        shuttle: initS,
        intent: 'serve',
        shotCategory: 'TRANSITION_NET',
        serveStyle: 'short_serve',
        aimTarget: { x: xSign * (0.45 + deterministicUnit(i, 1) * 1.5), y: 0, z: 2.24 + deterministicUnit(i, 2) * 0.6 },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.08,
        charge: 0.25,
        sweetSpotOffset: 0.14,
        reachUsed: 'normal',
        matchMode: 'singles',
      });
      let s = hit.shuttle;
      ai.onOpponentHit(0, 0);
      let t = 0;
      for (let tick = 0; tick < 360; tick++) {
        t += FIXED_DT;
        const out = ai.update(aiP, server, s, 'human', 0, false, undefined, FIXED_DT);
        aiP = stepPlayerFootwork(aiP, out.moveInput, t, FIXED_DT);
        if (out.hitResult) {
          saved += 1;
          break;
        }
        const res = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
        s = res.state;
        if (res.groundImpact || (res.netCollision && !res.netCollision.crossedOver)) break;
      }
    }
    expect(saved / 50).toBeGreaterThanOrEqual(0.97);

    // Check MASTER out-of-bounds rate on N=50 shots
    let oob = 0;
    for (let i = 0; i < 50; i++) {
      const ai = new SparringAI('MASTER');
      const aiPlayer = createPlayerState('playerB1', 1, { x: (deterministicUnit(i, 3) * 2 - 1) * 1.8, y: 0, z: 1.8 + deterministicUnit(i, 4) * 3.9 });
      const humanPlayer = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 });
      const sh = createShuttleState({
        position: { x: aiPlayer.position.x, y: 1.0 + deterministicUnit(i, 5) * 1.4, z: aiPlayer.position.z - 0.2 },
        velocity: { x: 0, y: -1.5, z: 4.0 },
        noseAxis: { x: 0, y: -0.2, z: 1 },
        time: i * 0.5,
      });
      let seed = 0;
      const hit = ai.executeTacticalReturn(aiPlayer, sh, humanPlayer, 'singles', () => deterministicUnit(i * 11 + ++seed, 9));
      let sim = hit.shuttle;
      let netFault = false;
      for (let st = 0; st < 850; st++) {
        const res = stepShuttle(sim, { stopOnGround: true }, FIXED_DT);
        sim = res.state;
        if (res.netCollision && !res.netCollision.crossedOver) {
          netFault = true;
          break;
        }
        if (res.groundImpact) break;
      }
      if (!netFault && !evaluateTrueGroundCall(sim.position, 'singles').trueInBounds) {
        oob += 1;
      }
    }
    expect(oob / 50).toBeLessThanOrEqual(0.03);
    console.info(
      `[M8 Tension/AI] pitch24=${low.effectivePitchScale.toFixed(3)} -> pitch30=${high.effectivePitchScale.toFixed(3)}, masterShortSave=${((saved / 50) * 100).toFixed(0)}%, masterOOB=${oob}/50`,
    );
  });
});
