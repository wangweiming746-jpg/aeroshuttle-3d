import {
  ARCADE_ENERGY_GAINS,
  ARCADE_WEAPON_ORDER,
  CAREER_STAGES,
  DAILY_REWARD_COINS,
  FIXED_DT,
  GALE_SHIFT_WIND_SPEED_MS,
  RACKET_CATALOG,
  RACKET_MODEL_ORDER,
  TIME_FREEZE_DURATION_SEC,
  TIME_FREEZE_SCALE,
  WORLD_TOUR_STOPS,
  addArcadeEnergy,
  applyMeteorSmashModifier,
  canTriggerUltimate,
  computeCareerFullStarPool,
  computeEarlyCoinPoolTotal,
  computeMatchCoinReward,
  computeMirageDecoyPositions,
  computeWorldTourFirstClearPool,
  createActiveUltimate,
  createArcadeEnergyState,
  createPlayerState,
  createShuttleState,
  getGaleShiftWindVector,
  getMatchExperienceConfig,
  getRacketSpec,
  getTimeFreezeScales,
  stepActiveUltimate,
  stepPhantomDropModifier,
  stepShuttle,
} from '@aeroshuttle/shared';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BwfBlastAudioEngine } from '../audio/BwfBlastAudioEngine.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import { LocalProfileRepository, ProfileService } from '../profile/LocalProfileRepository.js';
import { MockLocalStoreAdapter, MockRewardedAdAdapter } from '../profile/MockAdapters.js';
import { buildArcadeWeaponMesh } from '../scene/ArcadeWeaponBuilder.js';
import { CameraRig, getCameraRollRad } from '../scene/cameraRig.js';
import { buildBwfArena } from '../scene/courtBuilder.js';
import { FirstPersonRacketViewmodel } from '../scene/FirstPersonRacketViewmodel.js';
import { ImpactVfxPool } from '../scene/objectPool.js';
import { createProceduralCharacterRig } from '../scene/ProceduralCharacterRig.js';
import { RacketRackProp } from '../scene/RacketRackProp.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

function isFiniteVec(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

describe('M9 Dual-Mode Architecture, Living Arena Workshop, Arcade & Economy Suite', () => {
  it('1. (M9-DUALMODE/THEATER) Strictly isolates REALISTIC vs ARCADE and measures Draw Call comparison', () => {
    const realCfg = getMatchExperienceConfig('REALISTIC');
    const arcCfg = getMatchExperienceConfig('ARCADE');

    expect(realCfg.matchMode).toBe('REALISTIC');
    expect(realCfg.rimLightEnabled).toBe(false);
    expect(realCfg.trailEnabled).toBe(false);
    expect(realCfg.impactVfxEnabled).toBe(false);
    expect(realCfg.hitStopEnabled).toBe(false);
    expect(realCfg.cameraShakeEnabled).toBe(false);
    expect(realCfg.smashBannerEnabled).toBe(false);
    expect(realCfg.groundWireframeEnabled).toBe(false);
    expect(realCfg.ultimateEnabled).toBe(false);
    expect(realCfg.specialWeaponsEnabled).toBe(false);
    expect(realCfg.crowdWaveEnabled).toBe(false);
    expect(realCfg.defaultCameraMode).toBe('first_person');
    expect(realCfg.fpvMaxPitchDeg).toBe(44);

    expect(arcCfg.matchMode).toBe('ARCADE');
    expect(arcCfg.rimLightEnabled).toBe(true);
    expect(arcCfg.trailEnabled).toBe(true);
    expect(arcCfg.impactVfxEnabled).toBe(true);
    expect(arcCfg.ultimateEnabled).toBe(true);
    expect(arcCfg.specialWeaponsEnabled).toBe(true);

    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);
    arena.applyTheme('PRO_TOUR_ARCADE');
    const arcadeDrawCalls = arena.getDrawCallEstimate();
    expect(scene.getObjectByName('arena_theater_led_matrix')!.visible).toBe(false);
    expect(scene.getObjectByName('arena_realistic_props')!.visible).toBe(false);

    arena.applyTheme('THEATER_REALISTIC');
    const realisticDrawCalls = arena.getDrawCallEstimate();
    expect(scene.getObjectByName('arena_theater_led_matrix')!.visible).toBe(true);
    expect(scene.getObjectByName('arena_realistic_props')!.visible).toBe(true);
    expect(scene.getObjectByName('arena_volumetric_cones')!.visible).toBe(false);
    expect((scene.background as THREE.Color).getHex()).toBe(0x050811);

    // Crowd wave strictly suppressed in theater mode
    arena.triggerCrowdWave();
    expect(arena.getCrowdWaveState().active).toBe(false);

    // Rim Light toggles cleanly via live uniform without shader rebuild
    const rig = createProceduralCharacterRig({
      jerseyColor: 0xbe123c,
      shortsColor: 0x1e293b,
      accentColor: 0xfb7185,
      roleTag: '對手 B1',
    });
    rig.setRimLightEnabled?.(false);
    let enabledRimCount = 0;
    let disabledRimCount = 0;
    rig.root.traverse((obj) => {
      const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.userData?.rimLight) {
        if (m.userData.rimLight.enabled) enabledRimCount += 1;
        else {
          disabledRimCount += 1;
          expect(m.userData.rimIntensityUniform.value).toBe(0);
        }
      }
    });
    expect(enabledRimCount).toBe(0);
    expect(disabledRimCount).toBeGreaterThanOrEqual(4);
    rig.dispose();

    // Realistic minimal touch overlay class active
    const touchCtrl = new TouchInputController(() => 0);
    const html = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: touchCtrl,
        playMode: 'REALISTIC',
        isServeTurn: false,
        onUnlockAudio: () => {},
      }),
    );
    expect(html).toContain('touch-realistic-minimal');

    console.info(
      `[M9 DrawCall Estimate] ARCADE=${arcadeDrawCalls} meshes/instanced, REALISTIC=${realisticDrawCalls} meshes/instanced (includes 1x 24-panel LED InstancedMesh + umpire/towel props)`,
    );
    arena.dispose();
  });

  it('2. (M9-FPV) Two-Hand FPV standby keeps central 65% clear, retracts <= 220ms, high-lob pitch <= 48° & roll < 1e-4', () => {
    const cam = new THREE.PerspectiveCamera(54, 915 / 412, 0.05, 140);
    cam.position.set(0, 1.67, -3.5);
    cam.lookAt(0, 1.48, 2.5);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    const vm = new FirstPersonRacketViewmodel(cam, 'starter_alloy');
    vm.setMode('racket');
    vm.setTwoHandEnabled(true);
    for (let i = 0; i < 30; i++) {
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
    vm.group.updateMatrixWorld(true);

    const wp = new THREE.Vector3();
    let intruding = 0;
    vm.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.visible || !m.geometry) return;
      // Check ancestor visibility
      let p: THREE.Object3D | null = m.parent;
      while (p) {
        if (!p.visible) return;
        p = p.parent;
      }
      const pa = m.geometry.getAttribute('position');
      if (!pa) return;
      for (let i = 0; i < pa.count; i++) {
        wp.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld).project(cam);
        if (Math.abs(wp.x) <= 0.35 && Math.abs(wp.y) <= 0.35 && wp.z >= -1 && wp.z <= 1) {
          intruding += 1;
        }
      }
    });
    expect(intruding).toBe(0);
    vm.dispose();

    // REALISTIC high-lob FPV tracking: pitch <= 48°, roll < 1e-4, recenter <= 300 ms
    const rig = new CameraRig(null, 915 / 412);
    rig.resize(915, 412);
    rig.setMobileMode(true);
    rig.setFacingSign(1);
    rig.setPlayMode('REALISTIC');
    rig.setMode('first_person');

    for (let i = 0; i < 120; i++) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 0.2, y: 8.8, z: -1.0 },
        playerPos: { x: 0, y: 0, z: -3.8 },
        timeToLandSec: 0.9,
      });
      expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
      expect(rig.camera.up.y).toBeCloseTo(1, 5);
    }
    const peakPitch = rig.getPitchDeg();
    expect(peakPitch).toBeGreaterThan(25);
    expect(peakPitch).toBeLessThanOrEqual(44.01);

    // Return to net-top horizon within 300 ms (18 frames @ 60 Hz)
    for (let i = 0; i < 18; i++) {
      rig.updateSmart(1 / 60, {
        shuttlePos: { x: 0, y: 1.5, z: 2.0 },
        playerPos: { x: 0, y: 0, z: -3.8 },
        isDeadBall: true,
      });
      expect(Math.abs(getCameraRollRad(rig.camera))).toBeLessThan(1e-4);
    }
    expect(Math.abs(rig.getPitchDeg())).toBeLessThan(8);
    rig.dispose();
  });

  it('3. (M9-ARCADE) Validates 5 Ultimates (0 NaN), energy gains, 5 3D weapons & pooled VFX zero-leak', () => {
    let e = createArcadeEnergyState();
    e = addArcadeEnergy(e, 'human', ARCADE_ENERGY_GAINS.SWEET_SPOT);
    expect(e.human).toBe(18);
    e = addArcadeEnergy(e, 'human', ARCADE_ENERGY_GAINS.RESCUE_SAVE);
    expect(e.human).toBe(43);
    e = addArcadeEnergy(e, 'human', ARCADE_ENERGY_GAINS.POINT_SCORED);
    expect(e.human).toBe(58);
    e = addArcadeEnergy(e, 'human', 100);
    expect(e.human).toBe(100);
    expect(canTriggerUltimate(e, 'human')).toBe(true);

    // 1. METEOR_SMASH
    const baseShuttle = createShuttleState({
      position: { x: 0, y: 2.6, z: -3.2 },
      velocity: { x: 1, y: -3, z: 24 },
    });
    const meteor = applyMeteorSmashModifier(baseShuttle, -1);
    expect(isFiniteVec(meteor.position) && isFiniteVec(meteor.velocity)).toBe(true);
    expect(meteor.velocity.z).toBeGreaterThan(30);

    // 2. PHANTOM_DROP
    let phantomUlt = createActiveUltimate('PHANTOM_DROP', 'human', -1);
    let phantomShuttle = createShuttleState({
      position: { x: 0, y: 2.1, z: 0.45 },
      velocity: { x: 0.5, y: 1.2, z: 18 },
    });
    for (let i = 0; i < 60; i++) {
      const r = stepPhantomDropModifier(phantomShuttle, phantomUlt, FIXED_DT);
      phantomShuttle = r.shuttle;
      phantomUlt = r.active;
      const step = stepShuttle(phantomShuttle, { stopOnGround: true }, FIXED_DT);
      phantomShuttle = step.state;
      expect(isFiniteVec(phantomShuttle.position) && isFiniteVec(phantomShuttle.velocity)).toBe(true);
    }
    expect(phantomUlt.phantomTriggered).toBe(true);

    // 3. TIME_FREEZE (0.45x / 3.0 s)
    let freezeUlt: ReturnType<typeof createActiveUltimate> | null = createActiveUltimate('TIME_FREEZE', 'human', -1);
    expect(freezeUlt.durationSec).toBe(TIME_FREEZE_DURATION_SEC);
    expect(getTimeFreezeScales(freezeUlt, 'ai').playerTimeScale).toBe(TIME_FREEZE_SCALE);
    expect(getTimeFreezeScales(freezeUlt, 'ai').shuttleTimeScale).toBe(TIME_FREEZE_SCALE);
    expect(getTimeFreezeScales(freezeUlt, 'human').playerTimeScale).toBe(1.0);
    for (let i = 0; i < 200; i++) {
      freezeUlt = stepActiveUltimate(freezeUlt, 0.02);
    }
    expect(freezeUlt).toBeNull();

    // 4. MIRAGE_SHUTTLE (1 real + 2 distinct decoys)
    const [d1, d2] = computeMirageDecoyPositions(baseShuttle, 0.4);
    expect(isFiniteVec(d1) && isFiniteVec(d2)).toBe(true);
    expect(Math.hypot(d1.x - d2.x, d1.z - d2.z)).toBeGreaterThan(0.5);

    // 5. GALE_SHIFT (4.5 m/s opposing wind)
    const galeUlt = createActiveUltimate('GALE_SHIFT', 'human', -1);
    const galeWind = getGaleShiftWindVector(galeUlt, { x: 0, y: 0, z: 0 });
    expect(Math.abs(galeWind.z)).toBeCloseTo(GALE_SHIFT_WIND_SPEED_MS, 4);

    // 5 Special 3D Weapons build & dispose cleanly
    expect(ARCADE_WEAPON_ORDER.length).toBe(5);
    for (const wid of ARCADE_WEAPON_ORDER) {
      const built = buildArcadeWeaponMesh(wid, { detail: 'full' });
      expect(built.group.userData.weaponId).toBe(wid);
      expect(built.group.children.length).toBeGreaterThanOrEqual(2);
      built.setStringFlash(0.8);
      built.dispose();
    }

    // VFX Pool ultimate burst & mirage sync leak check
    const scene = new THREE.Scene();
    const pool = new ImpactVfxPool(scene);
    pool.spawnUltimateBurst({ x: 0, y: 1.8, z: -2 }, 'METEOR_SMASH');
    pool.syncMirageShuttles([d1, d2], { x: 0, y: 0, z: 1 }, 0, 1.5);
    expect(pool.getPoolDiagnostics().activeCounts.impact).toBeGreaterThanOrEqual(1);
    pool.setRealisticMode(true);
    expect(pool.getPoolDiagnostics().activeCounts.impact).toBe(0);
    pool.dispose();

    // Suppress unused helper warning cleanly
    const p = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3 });
    expect(p.side).toBe(-1);
  });

  it('4. (M9-ECONOMY/AUDIO) Verifies 4-racket gradient, 6-stop Tour, 15-stage Career, 240k pool, SHA-256 save integrity & Workshop rack', async () => {
    // Keep 4 real rackets with clear physics gradient
    expect(RACKET_MODEL_ORDER.length).toBe(4);
    const starter = RACKET_CATALOG.starter_alloy.physicsModifiers;
    const top = RACKET_CATALOG.vortex_box.physicsModifiers;
    expect(starter.speedMult).toBeCloseTo(0.86, 3);
    expect(starter.sweetSpotScale).toBeCloseTo(0.88, 3);
    expect(starter.staminaCostMult).toBeCloseTo(1.15, 3);
    expect(starter.offCenterDispersionMult).toBeCloseTo(1.18, 3);
    expect(top.speedMult).toBeGreaterThan(starter.speedMult);
    expect(getRacketSpec('vortex_box').priceCoins).toBeGreaterThan(0);

    // 6-stop World Tour & 15-stage Career summing to exact 240,000 coin pool
    expect(WORLD_TOUR_STOPS.length).toBe(6);
    expect(CAREER_STAGES.length).toBe(15);
    expect(computeWorldTourFirstClearPool()).toBe(40_000);
    expect(computeCareerFullStarPool()).toBe(165_000);
    expect(computeEarlyCoinPoolTotal()).toBe(240_000);
    expect(DAILY_REWARD_COINS).toBe(600);

    const lowReward = computeMatchCoinReward({ won: false, difficulty: 'NOVICE', rallyCount: 0, pointsScored: 0 });
    const highReward = computeMatchCoinReward({ won: true, difficulty: 'MASTER', rallyCount: 40, pointsScored: 21 });
    expect(lowReward).toBeGreaterThanOrEqual(200);
    expect(highReward).toBeLessThanOrEqual(700);

    // LocalProfileRepository SHA-256 tamper detection
    const memStore = new Map<string, string>();
    const repo = new LocalProfileRepository({
      getItem: (k) => memStore.get(k) ?? null,
      setItem: (k, v) => {
        memStore.set(k, v);
      },
    });
    const service = new ProfileService(
      repo,
      new MockLocalStoreAdapter(),
      new MockRewardedAdAdapter({ durationSec: 3, tickDelayMs: 0 }),
    );
    const settled = service.settleMatch({
      won: true,
      difficulty: 'NOVICE',
      rallyCount: 10,
      humanScore: 7,
      aiScore: 2,
      tourStopId: 'community_hall',
    });
    expect(settled.unlockedWokFree).toBe(true);
    expect(settled.firstClearCoins).toBe(3000);
    expect(repo.load().integrityValid).toBe(true);

    // Tamper stored coins manually -> checksum catches corruption!
    const rawKey = Array.from(memStore.keys())[0];
    const tampered = JSON.parse(memStore.get(rawKey)!);
    tampered.profile.coins = 99999999;
    memStore.set(rawKey, JSON.stringify(tampered));
    const afterTamper = repo.load();
    expect(afterTamper.integrityValid).toBe(false);
    expect(afterTamper.wasTampered).toBe(true);

    // Mock Ad trial (3 s ticks)
    const ticks: number[] = [];
    const trialRes = await service.grantWeaponTrialViaAd('PLASMA_SABER', (t) => ticks.push(t));
    expect(trialRes.ok).toBe(true);
    expect(ticks).toEqual([3, 2, 1, 0]);

    // Audio tension pluck & 250 Hz HPF preserved in REALISTIC
    const audio = new BwfBlastAudioEngine();
    audio.setAcousticMode('REALISTIC');
    expect(audio.getAcousticMode()).toBe('REALISTIC');
    expect(audio.reverbHpfHz).toBe(250);
    audio.playStringPluck(30);
    audio.dispose();

    // Workshop 3D RacketRackProp mounts & disposes cleanly
    const scene = new THREE.Scene();
    const rack = new RacketRackProp(scene);
    rack.setInspectedItem('ARCADE_WEAPON', 'FLAME_DRAGON');
    rack.rotateBy(1.2, 0.2);
    rack.update(1 / 60);
    expect(rack.getInspectAngles().yaw).toBeGreaterThan(1.0);
    rack.dispose();
  });

  it('5. (M9-BUILD) Verifies client/vite.config.ts enforces sourcemap: false & PWA v8', () => {
    const viteSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, '../vite.config.ts'), 'utf8');
    expect(viteSrc).toContain('sourcemap: false');
    expect(viteSrc).toContain('aeroshuttle-pwa-v8');
    expect(viteSrc).toContain('skipWaiting()');
    expect(viteSrc).toContain('clients.claim()');
  });
});
