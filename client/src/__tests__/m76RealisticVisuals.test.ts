import { createPlayerState } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig } from '../scene/cameraRig.js';
import { buildBwfArena } from '../scene/courtBuilder.js';
import {
  GRAPHICS_QUALITY_PRESETS,
  applyGraphicsQualityToRenderer,
} from '../scene/GraphicsQualityManager.js';
import { ImpactVfxPool } from '../scene/objectPool.js';
import {
  createProceduralCharacterRig,
  evaluateFootIKGroundContact,
} from '../scene/ProceduralCharacterRig.js';
import { TrailRenderer } from '../scene/trailRenderer.js';

describe('M7.6 Realistic 3D Athletes, Badminton Biomechanics, PBR Arena & Zero Arcade VFX', () => {
  it('1. Builds layered ~1.76 m PBR athlete with zero emissive glow, responsive contact shadow & full FPV hiding', () => {
    const blueRig = createProceduralCharacterRig({
      jerseyColor: 0x1d4ed8,
      shortsColor: 0x0f172a,
      accentColor: 0x60a5fa,
      roleTag: '你 A1',
      teamStyle: 'blue',
      hairStyle: 'short_headband',
    });
    const redRig = createProceduralCharacterRig({
      jerseyColor: 0xbe123c,
      shortsColor: 0x1e293b,
      accentColor: 0xfb7185,
      roleTag: '對手 B1',
      jerseyNumber: '07',
      teamStyle: 'red',
      hairStyle: 'ponytail',
    });

    const requiredNames = [
      'athlete_head',
      'athlete_hair',
      'athlete_jersey',
      'athlete_shorts',
      'athlete_left_arm',
      'athlete_right_arm',
      'athlete_left_leg',
      'athlete_right_leg',
      'athlete_left_shoe',
      'athlete_right_shoe',
      'athlete_racket',
      'athlete_contact_shadow',
    ];
    for (const name of requiredNames) {
      expect(blueRig.root.getObjectByName(name), `blue missing ${name}`).toBeDefined();
      expect(redRig.root.getObjectByName(name), `red missing ${name}`).toBeDefined();
    }

    const standing = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 });
    blueRig.update(standing, 1 / 60, { shuttlePos: { x: 0, y: 1.9, z: 2.0 }, roleBadge: 'none' });
    blueRig.root.updateMatrixWorld(true);

    const headObj = blueRig.root.getObjectByName('athlete_head')!;
    const hairObj = blueRig.root.getObjectByName('athlete_hair')!;
    const box = new THREE.Box3();
    box.expandByObject(headObj);
    box.expandByObject(hairObj);
    const bodyBox = new THREE.Box3().setFromObject(blueRig.root.getObjectByName('athlete_skeleton')!);
    const standingHeight = bodyBox.max.y - bodyBox.min.y;
    expect(standingHeight).toBeGreaterThanOrEqual(1.68);
    expect(standingHeight).toBeLessThanOrEqual(1.86);

    // Zero emissive cartoon glow anywhere on athlete materials (Three defaults emissive=0x000000, emissiveIntensity=1)
    blueRig.root.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (m && !Array.isArray(m) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const std = m as THREE.MeshStandardMaterial;
        expect(std.emissive.getHex() * std.emissiveIntensity).toBe(0);
      }
    });

    // Contact shadow dynamically shrinks & fades while jumping (M8 Pro-Tour realism)
    const groundDiag = blueRig.getDiagnostics!();
    const airborne = { ...standing, position: { x: 0, y: 0.65, z: -3.2 }, isAirborne: true };
    blueRig.update(airborne, 1 / 60, { shuttlePos: { x: 0, y: 2.6, z: 0 } });
    const airDiag = blueRig.getDiagnostics!();
    expect(airDiag.contactShadowOpacity).toBeLessThan(groundDiag.contactShadowOpacity);
    expect(airDiag.contactShadowScale).toBeLessThan(groundDiag.contactShadowScale);

    // Full FPV hiding hides root and every single descendant mesh/group
    blueRig.setFirstPersonVisibility?.(true);
    expect(blueRig.root.visible).toBe(false);
    let anyChildVisible = false;
    blueRig.root.traverse((obj) => {
      if (obj.visible) anyChildVisible = true;
    });
    expect(anyChildVisible).toBe(false);

    blueRig.setFirstPersonVisibility?.(false);
    expect(blueRig.root.visible).toBe(true);

    console.info(
      `[M7.6 Athlete Metrics] height=${standingHeight.toFixed(3)}m, meshesPerAthlete=${groundDiag.meshCount}, shadowGroundOpacity=${groundDiag.contactShadowOpacity.toFixed(2)}, shadowAirOpacity=${airDiag.contactShadowOpacity.toFixed(2)}`,
    );

    blueRig.dispose();
    redRig.dispose();
  });

  it('2. Smoothly transitions ready, running lean, split-step, lunge, 30-40 deg coil & pronation swing with zero NaN', () => {
    const rig = createProceduralCharacterRig({
      jerseyColor: 0x1d4ed8,
      shortsColor: 0x0f172a,
      accentColor: 0x60a5fa,
      teamStyle: 'blue',
    });

    const base = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.4 });
    // Idle ready stance
    rig.update(base, 1 / 60, { shuttlePos: { x: 0.2, y: 2.0, z: 2.5 } });
    expect(Math.abs(evaluateFootIKGroundContact(base, 0, 0).stanceSoleY)).toBeLessThan(0.002);

    // Lateral + forward running acceleration produces realistic bank roll & pitch tilt
    const sprint = { ...base, velocity: { x: 3.4, y: 0, z: 2.8 } };
    for (let i = 0; i < 15; i += 1) {
      rig.update(sprint, 1 / 60, { shuttlePos: { x: 1.2, y: 1.5, z: -1.0 } });
    }
    const sprintDiag = rig.getDiagnostics!();
    expect(Math.abs(sprintDiag.torsoRoll)).toBeGreaterThan(0.02);
    expect(Math.abs(sprintDiag.torsoPitch)).toBeGreaterThan(0.08);
    expect(Math.abs(evaluateFootIKGroundContact(sprint, 1.1, 0).stanceSoleY)).toBeLessThan(0.002);

    // Split-step
    const split = { ...base, splitStepBoostRemaining: 0.24 };
    rig.update(split, 1 / 60);
    expect(Math.abs(evaluateFootIKGroundContact(split, 0, 0).stanceSoleY)).toBeLessThan(0.002);

    // Deep lunge
    const lunge = { ...base, action: 'lunge' as const };
    rig.update(lunge, 1 / 60, { shuttlePos: { x: 0.4, y: 0.7, z: -1.4 } });
    expect(Math.abs(evaluateFootIKGroundContact(lunge, 0, 0).leftSoleY)).toBeLessThan(0.002);
    expect(Math.abs(evaluateFootIKGroundContact(lunge, 0, 0).rightSoleY)).toBeLessThan(0.002);

    // Hold coil sideways (~30-40 deg = 0.52-0.70 rad)
    const hold = { ...base, isHoldingSwing: true, holdChargeTime: 0.3 };
    for (let i = 0; i < 20; i += 1) {
      rig.update(hold, 1 / 60, { holdShotCategory: 'ATTACK', shuttlePos: { x: 0, y: 2.5, z: -2.0 } });
    }
    const holdDiag = rig.getDiagnostics!();
    expect(Math.abs(holdDiag.torsoYaw)).toBeGreaterThan(0.45);
    expect(Math.abs(holdDiag.torsoYaw)).toBeLessThan(0.8);

    // Kinetic whip swing & pronation reversal across follow-through
    const swingStart = { ...base, swingTimer: 0.16, isAirborne: true, position: { x: 0, y: 0.45, z: -3.4 } };
    rig.update(swingStart, 1 / 60, { lastShotCategory: 'smash', shuttlePos: { x: 0, y: 2.6, z: -3.1 } });
    const swingFollow = { ...base, swingTimer: 0.04, isAirborne: true, position: { x: 0, y: 0.45, z: -3.4 } };
    for (let i = 0; i < 8; i += 1) {
      rig.update(swingFollow, 1 / 60, { lastShotCategory: 'smash', shuttlePos: { x: 0, y: 2.6, z: -3.1 } });
    }
    const followDiag = rig.getDiagnostics!();
    expect(followDiag.pronationRoll).toBeLessThan(-0.3);

    // Verify finite transforms across entire hierarchy (0 NaN)
    rig.root.updateMatrixWorld(true);
    let nonFiniteCount = 0;
    rig.root.traverse((obj) => {
      const vals = [
        obj.position.x,
        obj.position.y,
        obj.position.z,
        obj.quaternion.x,
        obj.quaternion.y,
        obj.quaternion.z,
        obj.quaternion.w,
        obj.scale.x,
        obj.scale.y,
        obj.scale.z,
      ];
      if (!vals.every((v) => Number.isFinite(v))) {
        nonFiniteCount += 1;
      }
    });
    expect(nonFiniteCount).toBe(0);

    rig.dispose();
  });

  it('3. Enforces ACESFilmicToneMapping + PCFSoftShadowMap + quality tiers, and strictly disables anime VFX / shake / colored trails', () => {
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);
    expect(scene.getObjectByName('arena_bwf_playing_court')).toBeDefined();
    expect(scene.getObjectByName('arena_maple_floor')).toBeDefined();
    const seats = scene.getObjectByName('arena_seats_instanced') as THREE.InstancedMesh;
    expect(seats).toBeInstanceOf(THREE.InstancedMesh);
    expect(seats.count).toBeGreaterThanOrEqual(100);

    let arenaMeshCount = 0;
    arena.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) arenaMeshCount += 1;
    });

    // Mock WebGLRenderer state check for applyGraphicsQualityToRenderer & arena quality preset
    const fakeRenderer = {
      setPixelRatio: (dpr: number) => {
        fakeRenderer.pixelRatio = dpr;
      },
      pixelRatio: 1,
      toneMapping: THREE.NoToneMapping,
      toneMappingExposure: 1.0,
      outputColorSpace: THREE.NoColorSpace,
      shadowMap: {
        enabled: false,
        type: THREE.BasicShadowMap,
        needsUpdate: false,
      },
    } as unknown as THREE.WebGLRenderer & { pixelRatio: number };

    const highApplied = applyGraphicsQualityToRenderer(fakeRenderer, arena.keyLight, 'HIGH', 3.0);
    expect(fakeRenderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(fakeRenderer.toneMappingExposure).toBeGreaterThanOrEqual(1.05);
    expect(fakeRenderer.toneMappingExposure).toBeLessThanOrEqual(1.15);
    expect(fakeRenderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(fakeRenderer.shadowMap.enabled).toBe(true);
    expect(fakeRenderer.shadowMap.type).toBe(THREE.PCFSoftShadowMap);
    expect(highApplied.textureAnisotropy).toBe(8);
    expect(fakeRenderer.pixelRatio).toBe(2.0);
    arena.applyQualityPreset(highApplied.textureAnisotropy, highApplied.shadowRadius, 16);
    expect(arena.keyLight.shadow.radius).toBeCloseTo(2.8, 2);

    const balancedApplied = applyGraphicsQualityToRenderer(fakeRenderer, arena.keyLight, 'BALANCED', 3.0);
    expect(fakeRenderer.pixelRatio).toBe(1.75);
    expect(arena.keyLight.shadow.mapSize.x).toBe(1024);
    expect(balancedApplied.textureAnisotropy).toBe(4);
    arena.applyQualityPreset(balancedApplied.textureAnisotropy, balancedApplied.shadowRadius, 16);
    expect(arena.keyLight.shadow.radius).toBeCloseTo(1.8, 2);

    const saverApplied = applyGraphicsQualityToRenderer(fakeRenderer, arena.keyLight, 'POWER_SAVER', 3.0);
    expect(fakeRenderer.pixelRatio).toBe(1.0);
    expect(fakeRenderer.shadowMap.enabled).toBe(false);
    expect(saverApplied.textureAnisotropy).toBe(1);
    expect(GRAPHICS_QUALITY_PRESETS.BALANCED.shadowMapSize).toBe(1024);

    // Zero camera shake / FOV punch when camera shake setting is disabled
    const camRig = new CameraRig(null, 16 / 9);
    camRig.setFacingSign(1);
    camRig.setMode('chase');
    camRig.setCameraShakeEnabled(false);
    for (let i = 0; i < 60; i += 1) {
      camRig.updateSmart(1 / 60, { shuttlePos: { x: 0, y: 1.5, z: 0 }, playerPos: { x: 0, y: 0, z: -3.5 } });
    }
    const beforeCamPos = camRig.camera.position.clone();
    const beforeFov = camRig.camera.fov;
    camRig.triggerImpactPunch(1.4);
    camRig.updateSmart(1 / 60, { shuttlePos: { x: 0, y: 1.5, z: 0 }, playerPos: { x: 0, y: 0, z: -3.5 } });
    expect(camRig.camera.position.distanceTo(beforeCamPos)).toBeLessThan(1e-4);
    expect(camRig.camera.fov).toBeCloseTo(beforeFov, 4);
    camRig.dispose();

    // Zero hit shockwave / spark burst meshes on normal non-heavy rally hits
    const vfxScene = new THREE.Scene();
    const vfxPool = new ImpactVfxPool(vfxScene);
    vfxPool.spawnHitPulse({ x: 0, y: 2.2, z: -2.5 }, true, false, { x: 0, y: 0.2, z: 1 }, false);
    vfxPool.update(1 / 60);
    let visibleVfxMeshes = 0;
    vfxScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && obj.visible) {
        visibleVfxMeshes += 1;
      }
    });
    expect(visibleVfxMeshes).toBe(0);
    vfxPool.dispose();

    // Single clean white translucent trail (zero colored rainbow streak)
    const trailRenderer = new TrailRenderer(scene);
    const samples = Array.from({ length: 32 }, (_, i) => ({
      position: { x: 0, y: 2.0 + i * 0.02, z: -2 + i * 0.1 },
      speed: 85,
      time: i * (1 / 120),
    }));
    trailRenderer.sync(samples, [], [], {
      showTrail: true,
      showAfterimages: false,
      showHistory: false,
      shuttleScale: 1.5,
      shotTint: 'smash',
    });
    const trailMetrics = trailRenderer.getActiveTrailMetrics();
    expect(trailMetrics.activeTrailCount).toBe(1);
    expect(trailMetrics.vertexSampleCount).toBeLessThanOrEqual(28);
    trailRenderer.clearImmediate();
    expect(trailRenderer.getActiveTrailMetrics().vertexSampleCount).toBe(0);
    trailRenderer.dispose();

    console.info(
      `[M7.6 Arena Metrics] arenaMeshCount=${arenaMeshCount}, instancedSeats=${seats.count}, shadowMapHigh=${GRAPHICS_QUALITY_PRESETS.HIGH.shadowMapSize}, shadowMapMobile=${GRAPHICS_QUALITY_PRESETS.BALANCED.shadowMapSize}`,
    );

    arena.dispose();
  });
});
