import { createPlayerState } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildBwfArena } from '../scene/courtBuilder.js';
import {
  createProceduralCharacterRig,
  evaluateFootIKGroundContact,
} from '../scene/ProceduralCharacterRig.js';
import {
  DEFAULT_ATHLETE_GLB_URL,
  isGlbBinaryBuffer,
  probeAndLoadAthleteGlb,
  resetAthleteGlbCacheForTest,
  resolveHumanoidBones,
} from '../scene/RealisticAthleteLoader.js';

function buildSyntheticHumanoidGlbTemplate(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SyntheticHumanoidRoot';

  const hips = new THREE.Bone();
  hips.name = 'mixamorig:Hips';
  hips.position.set(0, 0.9, 0);

  const spine = new THREE.Bone();
  spine.name = 'mixamorig:Spine';
  spine.position.set(0, 0.14, 0);
  hips.add(spine);

  const spine1 = new THREE.Bone();
  spine1.name = 'mixamorig:Spine1';
  spine1.position.set(0, 0.2, 0);
  spine.add(spine1);

  const head = new THREE.Bone();
  head.name = 'mixamorig:Head';
  head.position.set(0, 0.34, 0);
  spine1.add(head);

  const rightArm = new THREE.Bone();
  rightArm.name = 'mixamorig:RightArm';
  rightArm.position.set(-0.22, 0.18, 0);
  spine1.add(rightArm);

  const rightForeArm = new THREE.Bone();
  rightForeArm.name = 'mixamorig:RightForeArm';
  rightForeArm.position.set(0, -0.28, 0);
  rightArm.add(rightForeArm);

  const rightHand = new THREE.Bone();
  rightHand.name = 'mixamorig:RightHand';
  rightHand.position.set(0, -0.26, 0);
  rightForeArm.add(rightHand);

  const leftArm = new THREE.Bone();
  leftArm.name = 'mixamorig:LeftArm';
  leftArm.position.set(0.22, 0.18, 0);
  spine1.add(leftArm);

  const leftForeArm = new THREE.Bone();
  leftForeArm.name = 'mixamorig:LeftForeArm';
  leftForeArm.position.set(0, -0.28, 0);
  leftArm.add(leftForeArm);

  const leftUpLeg = new THREE.Bone();
  leftUpLeg.name = 'mixamorig:LeftUpLeg';
  leftUpLeg.position.set(0.11, -0.04, 0);
  hips.add(leftUpLeg);

  const leftLeg = new THREE.Bone();
  leftLeg.name = 'mixamorig:LeftLeg';
  leftLeg.position.set(0, -0.44, 0);
  leftUpLeg.add(leftLeg);

  const rightUpLeg = new THREE.Bone();
  rightUpLeg.name = 'mixamorig:RightUpLeg';
  rightUpLeg.position.set(-0.11, -0.04, 0);
  hips.add(rightUpLeg);

  const rightLeg = new THREE.Bone();
  rightLeg.name = 'mixamorig:RightLeg';
  rightLeg.position.set(0, -0.44, 0);
  rightUpLeg.add(rightLeg);

  const bones = [
    hips,
    spine,
    spine1,
    head,
    rightArm,
    rightForeArm,
    rightHand,
    leftArm,
    leftForeArm,
    leftUpLeg,
    leftLeg,
    rightUpLeg,
    rightLeg,
  ];
  const skeleton = new THREE.Skeleton(bones);

  const createRiggedPart = (name: string, geo: THREE.BufferGeometry, color: number) => {
    const pos = geo.attributes.position;
    const skinIndices: number[] = [];
    const skinWeights: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      skinIndices.push(0, 0, 0, 0);
      skinWeights.push(1, 0, 0, 0);
    }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2 });
    mat.name = `${name}_Mat`;
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = name;
    mesh.bind(skeleton);
    return mesh;
  };

  root.add(hips);
  root.add(createRiggedPart('Jersey_Mesh', new THREE.BoxGeometry(0.4, 0.55, 0.24), 0xffffff));
  root.add(createRiggedPart('Shorts_Mesh', new THREE.BoxGeometry(0.32, 0.28, 0.22), 0xffffff));
  root.add(createRiggedPart('Skin_Head_Mesh', new THREE.SphereGeometry(0.11, 8, 8), 0xe0ac82));

  return root;
}

describe('M9.1 Realistic Athlete Upgrade, Humanoid GLB Hot-Swap & Theater Arena Alignment', () => {
  it('1. Builds 7.5-head realistic athlete (1.78-1.84m), left knee brace on opponent, matte PBR & Rim Light OFF in REALISTIC mode', () => {
    const playerRig = createProceduralCharacterRig({
      jerseyColor: 0x1641a6,
      shortsColor: 0x0b101b,
      accentColor: 0x1e293b,
      roleTag: '你 A1',
      teamStyle: 'blue',
      hairStyle: 'short_natural',
      hairColor: 0x16181f,
      hasLeftKneeBrace: false,
    });
    const opponentRig = createProceduralCharacterRig({
      jerseyColor: 0xb91c1c,
      shortsColor: 0x0b101b,
      accentColor: 0x1e293b,
      roleTag: '對手 B1',
      jerseyNumber: '07',
      teamStyle: 'red',
      hairStyle: 'short_natural',
      hairColor: 0x16181f,
      hasLeftKneeBrace: true,
    });

    const standing = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3.2 });
    playerRig.update(standing, 1 / 60, { shuttlePos: { x: 0, y: 1.9, z: 2.0 }, roleBadge: 'none' });
    opponentRig.update(createPlayerState('playerB1', 1, { x: 0, y: 0, z: 3.2 }), 1 / 60);
    playerRig.root.updateMatrixWorld(true);

    const bodyBox = new THREE.Box3().setFromObject(
      playerRig.root.getObjectByName('athlete_skeleton')!,
    );
    const standingHeight = bodyBox.max.y - bodyBox.min.y;
    expect(standingHeight).toBeGreaterThanOrEqual(1.78);
    expect(standingHeight).toBeLessThanOrEqual(1.84);

    const diag = playerRig.getDiagnostics!();
    expect(diag.headToBodyRatio).toBeGreaterThanOrEqual(1 / 7.8);
    expect(diag.headToBodyRatio).toBeLessThanOrEqual(1 / 7.0);

    // Opponent has visible dark-gray left knee brace; player does not
    const oppBrace = opponentRig.root.getObjectByName('athlete_left_knee_brace') as THREE.Mesh;
    const plyBrace = playerRig.root.getObjectByName('athlete_left_knee_brace') as THREE.Mesh;
    expect(oppBrace).toBeDefined();
    expect(oppBrace.visible).toBe(true);
    expect(plyBrace.visible).toBe(false);

    // Switch to REALISTIC mode: Rim Light completely OFF & low-specular PBR
    playerRig.setRimLightEnabled?.(false);
    let rimEnabledCount = 0;
    let foundMatteJerseyOrSkin = false;
    playerRig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const raw of mats) {
        const std = raw as THREE.MeshStandardMaterial;
        if (!std || !std.isMeshStandardMaterial) continue;
        expect(std.emissive.getHex() * std.emissiveIntensity).toBe(0);
        if (std.userData?.rimLight) {
          if (std.userData.rimLight.enabled || std.userData.rimLight.intensity > 0) {
            rimEnabledCount += 1;
          }
          expect(std.userData.rimIntensityUniform.value).toBe(0);
          if (std.roughness >= 0.72) {
            foundMatteJerseyOrSkin = true;
          }
        }
      }
    });
    expect(rimEnabledCount).toBe(0);
    expect(foundMatteJerseyOrSkin).toBe(true);

    // Split-step ready & extreme deep lunge keep grounded contact (< 0.002 m error)
    const splitSample = evaluateFootIKGroundContact(
      { ...standing, splitStepBoostRemaining: 0.2 },
      0,
      0,
    );
    expect(splitSample.hipY).toBeCloseTo(0.76, 3);
    expect(Math.abs(splitSample.stanceSoleY)).toBeLessThan(0.002);

    const lungeSample = evaluateFootIKGroundContact({ ...standing, action: 'lunge' }, 0, 0);
    expect(lungeSample.hipY).toBeCloseTo(0.56, 3);
    expect(Math.abs(lungeSample.stanceSoleY)).toBeLessThan(0.002);

    // 1v1 hides overhead badge & FPV hides root + every descendant
    playerRig.setBadgeVisible?.(false);
    let anyBadgeVisible = false;
    playerRig.root.traverse((obj) => {
      if ((obj as THREE.Sprite).isSprite && obj.visible) anyBadgeVisible = true;
    });
    expect(anyBadgeVisible).toBe(false);

    playerRig.setFirstPersonVisibility?.(true);
    let anyVisibleInFpv = false;
    playerRig.root.traverse((obj) => {
      if (obj.visible) anyVisibleInFpv = true;
    });
    expect(anyVisibleInFpv).toBe(false);

    playerRig.dispose();
    opponentRig.dispose();
  });

  it('2. RealisticAthleteLoader falls back silently on 404 / HTML SPA fallback / network error with zero console errors', async () => {
    resetAthleteGlbCacheForTest();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      expect(isGlbBinaryBuffer(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]).buffer)).toBe(true);
      expect(isGlbBinaryBuffer(new TextEncoder().encode('<!doctype html><html></html>').buffer)).toBe(false);

      const res404 = await probeAndLoadAthleteGlb(DEFAULT_ATHLETE_GLB_URL, {
        bypassCache: true,
        fetchImpl: async () => new Response('Not found', { status: 404 }),
      });
      expect(res404).toBeNull();

      const resHtml = await probeAndLoadAthleteGlb(DEFAULT_ATHLETE_GLB_URL, {
        bypassCache: true,
        fetchImpl: async () =>
          new Response('<!doctype html><html><body>SPA</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      });
      expect(resHtml).toBeNull();

      const resNetErr = await probeAndLoadAthleteGlb(DEFAULT_ATHLETE_GLB_URL, {
        bypassCache: true,
        fetchImpl: async () => {
          throw new Error('Offline network');
        },
      });
      expect(resNetErr).toBeNull();

      expect(errSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('3. Hot-swaps standard Humanoid/Mixamo skeleton, binds racket to RightHand, applies team PBR, drives poses & hides cleanly in FPV', () => {
    const template = buildSyntheticHumanoidGlbTemplate();
    const rig = createProceduralCharacterRig({
      jerseyColor: 0xb91c1c,
      shortsColor: 0x0b101b,
      accentColor: 0x1e293b,
      roleTag: '對手 B1',
      teamStyle: 'red',
      hairStyle: 'short_natural',
      hasLeftKneeBrace: true,
    });

    expect(rig.attachGlbTemplate?.(template)).toBe(true);
    rig.setUseGlbSkin?.(true);
    expect(rig.isUsingGlbSkin?.()).toBe(true);

    // Procedural skeleton hidden while GLB skin visible
    expect(rig.root.getObjectByName('athlete_skeleton')!.visible).toBe(false);
    const glbSkin = rig.getGlbSkin!()!;
    expect(glbSkin).not.toBeNull();
    expect(glbSkin.root.visible).toBe(true);

    // Bones mapped & racket mounted directly on RightHand bone
    const bones = glbSkin.getBones();
    expect(bones.rightHand).toBeDefined();
    expect(bones.hips).toBeDefined();
    expect(resolveHumanoidBones(glbSkin.root).rightHand).toBe(bones.rightHand);
    expect(glbSkin.getRacketMount().parent).toBe(bones.rightHand);

    // Red-black low-specular realistic PBR applied to Jersey_Mesh & Shorts_Mesh (zero emissive)
    const jerseyMesh = glbSkin.root.getObjectByName('Jersey_Mesh') as THREE.Mesh;
    const jerseyMat = jerseyMesh.material as THREE.MeshStandardMaterial;
    expect(jerseyMat.color.getHex()).toBe(0xb91c1c);
    expect(jerseyMat.roughness).toBeGreaterThanOrEqual(0.8);
    expect(jerseyMat.emissive.getHex() * jerseyMat.emissiveIntensity).toBe(0);

    // Drive idle, split-step, lunge, and jump-smash states — zero NaN
    const basePlayer = createPlayerState('playerB1', 1, { x: 0, y: 0, z: 3.0 });
    for (const p of [
      basePlayer,
      { ...basePlayer, splitStepBoostRemaining: 0.25 },
      { ...basePlayer, action: 'lunge' as const },
      { ...basePlayer, isAirborne: true, isHoldingSwing: true, holdChargeTime: 0.22 },
      { ...basePlayer, swingTimer: 0.12 },
    ]) {
      rig.update(p, 1 / 60, { shuttlePos: { x: 0, y: 2.1, z: 1.5 }, holdShotCategory: 'ATTACK' });
      for (const bone of Object.values(bones)) {
        if (!bone) continue;
        expect(Number.isFinite(bone.rotation.x)).toBe(true);
        expect(Number.isFinite(bone.rotation.y)).toBe(true);
        expect(Number.isFinite(bone.rotation.z)).toBe(true);
        expect(Number.isFinite(bone.position.y)).toBe(true);
      }
    }

    // Strict FPV hiding hides root, GLB skin, procedural rig, and mounted racket
    rig.setFirstPersonVisibility?.(true);
    let anyVisible = false;
    rig.root.traverse((obj) => {
      if (obj.visible) anyVisible = true;
    });
    expect(anyVisible).toBe(false);

    // Switching back to ARCADE disables GLB skin and restores procedural rig
    rig.setFirstPersonVisibility?.(false);
    rig.setUseGlbSkin?.(false);
    expect(rig.isUsingGlbSkin?.()).toBe(false);
    expect(glbSkin.root.visible).toBe(false);
    expect(rig.root.getObjectByName('athlete_skeleton')!.visible).toBe(true);

    rig.dispose();
  });

  it('4. Aligns REALISTIC theater arena: darkened spectators, dark-blue A-boards, blue weighted net post bases with AERO mark & matte court sheen', () => {
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);

    arena.applyTheme('PRO_TOUR_ARCADE');
    const arcadeDrawCalls = arena.getDrawCallEstimate();
    const specTorso = arena.root.getObjectByName('arena_spectators_torso') as THREE.InstancedMesh;
    expect(specTorso.userData.theaterDarkened).toBe(false);

    arena.applyTheme('THEATER_REALISTIC');
    const realisticDrawCalls = arena.getDrawCallEstimate();
    expect(specTorso.userData.theaterDarkened).toBe(true);

    // Verify darkened spectator instance colors have low average luminance
    const sampleColor = new THREE.Color();
    let lumSum = 0;
    const sampleCount = Math.min(40, specTorso.count);
    for (let i = 0; i < sampleCount; i++) {
      specTorso.getColorAt(i, sampleColor);
      lumSum += sampleColor.r * 0.2126 + sampleColor.g * 0.7152 + sampleColor.b * 0.0722;
    }
    expect(lumSum / sampleCount).toBeLessThan(0.12);

    // A-boards carry exact M9.1 copy with zero commercial trademarks
    const messages = arena.root.userData.adBoardMessages as string[];
    expect(messages).toEqual(['AEROSHUTTLE OPEN', 'PRO TOUR - 240Hz', 'KINETIC - VORTEX']);
    expect(arena.root.userData.adBoardStyle).toBe('dark_blue_theater');
    const joinedMsgs = messages.join(' ').toLowerCase();
    expect(joinedMsgs).not.toMatch(/yonex|victor|li-ning|lining/);

    // Dual-side blue weighted net post bases with original geometric AERO mark
    const bases: THREE.Mesh[] = [];
    const badges: THREE.Mesh[] = [];
    arena.root.traverse((obj) => {
      if (obj.name === 'arena_net_post_weight_base') bases.push(obj as THREE.Mesh);
      if (obj.name === 'arena_net_post_aero_badge') badges.push(obj as THREE.Mesh);
    });
    expect(bases.length).toBe(2);
    expect(badges.length).toBe(2);
    expect((bases[0].material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x1d4ed8);
    expect(badges[0].userData.brandMark).toBe('AERO');
    expect(badges[1].userData.brandMark).toBe('AERO');

    // Matte green PVC court subtle overhead reflection
    let courtMat: THREE.MeshStandardMaterial | null = null;
    arena.root.traverse((obj) => {
      if (obj.name === 'bwf_court_playing_mat') {
        courtMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
      }
    });
    if (courtMat) {
      expect((courtMat as THREE.MeshStandardMaterial).roughness).toBeLessThanOrEqual(0.5);
      expect((courtMat as THREE.MeshStandardMaterial).metalness).toBeGreaterThanOrEqual(0.06);
    }

    // Switching back to ARCADE restores vivid spectators
    arena.applyTheme('PRO_TOUR_ARCADE');
    expect(specTorso.userData.theaterDarkened).toBe(false);

    console.info(
      `[M9.1 Arena Draw Calls] ARCADE=${arcadeDrawCalls}, THEATER_REALISTIC=${realisticDrawCalls}, delta=${realisticDrawCalls - arcadeDrawCalls}`,
    );

    arena.dispose();
  });
});
