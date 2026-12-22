import {
  getArcadeWeaponSpec,
  type ArcadeWeaponId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import type { ProRacketBuildResult } from './ProRacketBuilder.js';

export interface ArcadeWeaponBuildOptions {
  detail?: 'full' | 'viewmodel';
  castShadow?: boolean;
}

function createClockFaceTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 114);
  grad.addColorStop(0, '#0ea5e9');
  grad.addColorStop(0.55, '#0c4a6e');
  grad.addColorStop(1, '#082f49');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 5;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const r0 = i % 3 === 0 ? 74 : 84;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
    ctx.lineTo(128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98);
    ctx.stroke();
  }

  // Clock hands
  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128, 66);
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(176, 148);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds one of the 5 original 3D Arcade Special Weapons aligned to the exact
 * grip/shaft/head coordinate frame used by ProRacketBuilder (y ∈ [0..0.70]).
 */
export function buildArcadeWeaponMesh(
  weaponId: ArcadeWeaponId,
  options: ArcadeWeaponBuildOptions = {},
): ProRacketBuildResult {
  const spec = getArcadeWeaponSpec(weaponId);
  const castShadow = options.castShadow ?? (options.detail ?? 'full') === 'full';
  const disposables: Array<{ dispose: () => void }> = [];

  const group = new THREE.Group();
  group.name = `arcade_weapon_${weaponId}`;
  group.userData = {
    weaponId,
    isArcadeWeapon: true,
    ultimateId: spec?.ultimateId ?? null,
  };

  let flashMat: THREE.MeshBasicMaterial | null = null;

  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  switch (weaponId) {
    case 'WOK_IRON': {
      // Riveted wooden handle + cast-iron concave wok pan
      const handleGeo = track(new THREE.CylinderGeometry(0.017, 0.02, 0.28, 12));
      const handleMat = track(new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.72, metalness: 0.05 }));
      const handle = new THREE.Mesh(handleGeo, handleMat);
      handle.position.y = 0.14;
      handle.castShadow = castShadow;
      group.add(handle);

      const bracketGeo = track(new THREE.BoxGeometry(0.045, 0.08, 0.022));
      const ironMat = track(new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.42, metalness: 0.85 }));
      const bracket = new THREE.Mesh(bracketGeo, ironMat);
      bracket.position.y = 0.31;
      group.add(bracket);

      const panGeo = track(new THREE.SphereGeometry(0.148, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42));
      const panMat = track(new THREE.MeshStandardMaterial({
        color: 0x111827,
        roughness: 0.34,
        metalness: 0.88,
        side: THREE.DoubleSide,
      }));
      const pan = new THREE.Mesh(panGeo, panMat);
      pan.rotation.x = Math.PI / 2;
      pan.position.set(0, 0.48, -0.045);
      pan.castShadow = castShadow;
      group.add(pan);

      const rimGeo = track(new THREE.TorusGeometry(0.142, 0.009, 10, 28));
      const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.32, metalness: 0.7 }));
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.position.set(0, 0.48, 0.0);
      group.add(rim);

      flashMat = track(new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const glow = new THREE.Mesh(track(new THREE.CircleGeometry(0.132, 20)), flashMat);
      glow.position.set(0, 0.48, 0.006);
      group.add(glow);
      break;
    }

    case 'BANANA_FAN': {
      // Gold-bound bamboo handle + layered sculpted emerald palm-leaf fan
      const stemGeo = track(new THREE.CylinderGeometry(0.011, 0.015, 0.36, 10));
      const stemMat = track(new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.58, metalness: 0.1 }));
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.y = 0.18;
      stem.castShadow = castShadow;
      group.add(stem);

      const bandGeo = track(new THREE.CylinderGeometry(0.016, 0.016, 0.032, 12));
      const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.3, metalness: 0.8 }));
      for (const by of [0.06, 0.22, 0.34]) {
        const band = new THREE.Mesh(bandGeo, goldMat);
        band.position.y = by;
        group.add(band);
      }

      const leafMat = track(new THREE.MeshStandardMaterial({
        color: 0x16a34a,
        roughness: 0.52,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }));
      const leafAngles = [-0.42, -0.21, 0, 0.21, 0.42];
      const bladeGeo = track(new THREE.ConeGeometry(0.075, 0.28, 6));
      bladeGeo.scale(1.0, 1.0, 0.14);
      for (const ang of leafAngles) {
        const leaf = new THREE.Mesh(bladeGeo, leafMat);
        leaf.position.set(Math.sin(ang) * 0.085, 0.49 - Math.abs(ang) * 0.06, 0);
        leaf.rotation.z = -ang;
        leaf.castShadow = castShadow;
        group.add(leaf);
      }

      flashMat = track(new THREE.MeshBasicMaterial({
        color: 0x4ade80,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const aura = new THREE.Mesh(track(new THREE.CircleGeometry(0.14, 18)), flashMat);
      aura.position.set(0, 0.5, 0.012);
      group.add(aura);
      break;
    }

    case 'PLASMA_SABER': {
      // Knurled chrome hilt + emitter crossguard + cyan core & violet plasma sheath
      const hiltGeo = track(new THREE.CylinderGeometry(0.017, 0.019, 0.22, 14));
      const hiltMat = track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.24, metalness: 0.9 }));
      const hilt = new THREE.Mesh(hiltGeo, hiltMat);
      hilt.position.y = 0.11;
      hilt.castShadow = castShadow;
      group.add(hilt);

      const guardGeo = track(new THREE.BoxGeometry(0.14, 0.022, 0.032));
      const guardMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.85 }));
      const guard = new THREE.Mesh(guardGeo, guardMat);
      guard.position.y = 0.23;
      group.add(guard);

      const coreGeo = track(new THREE.CapsuleGeometry(0.014, 0.42, 6, 12));
      const coreMat = track(new THREE.MeshBasicMaterial({ color: 0xe0f2fe }));
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 0.46;
      group.add(core);

      const sheathGeo = track(new THREE.CapsuleGeometry(0.026, 0.43, 6, 12));
      const sheathMat = track(new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const sheath = new THREE.Mesh(sheathGeo, sheathMat);
      sheath.position.y = 0.46;
      group.add(sheath);

      const ringGeo = track(new THREE.TorusGeometry(0.095, 0.008, 8, 24));
      const ringMat = track(new THREE.MeshBasicMaterial({
        color: 0xa855f7,
        transparent: true,
        opacity: 0.55,
      }));
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.49;
      group.add(ring);

      flashMat = track(new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const flash = new THREE.Mesh(track(new THREE.CircleGeometry(0.11, 18)), flashMat);
      flash.position.set(0, 0.49, 0.015);
      group.add(flash);
      break;
    }

    case 'FLAME_DRAGON': {
      // Forged obsidian-crimson dragon-wing frame + ember core
      const gripGeo = track(new THREE.CylinderGeometry(0.013, 0.015, 0.2, 12));
      const gripMat = track(new THREE.MeshStandardMaterial({ color: 0x450a0a, roughness: 0.65, metalness: 0.15 }));
      const grip = new THREE.Mesh(gripGeo, gripMat);
      grip.position.y = 0.1;
      group.add(grip);

      const shaftGeo = track(new THREE.CylinderGeometry(0.006, 0.008, 0.24, 10));
      const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.25, metalness: 0.85 }));
      const shaft = new THREE.Mesh(shaftGeo, goldMat);
      shaft.position.y = 0.32;
      group.add(shaft);

      const frameGeo = track(new THREE.TorusGeometry(0.125, 0.012, 10, 28));
      frameGeo.scale(0.86, 1.12, 1.0);
      const frameMat = track(new THREE.MeshStandardMaterial({
        color: 0x991b1b,
        emissive: 0x7c2d12,
        emissiveIntensity: 0.6,
        roughness: 0.3,
        metalness: 0.72,
      }));
      const frame = new THREE.Mesh(frameGeo, frameMat);
      frame.position.y = 0.56;
      frame.castShadow = castShadow;
      group.add(frame);

      const wingGeo = track(new THREE.ConeGeometry(0.042, 0.14, 4));
      for (const s of [-1, 1] as const) {
        const wing = new THREE.Mesh(wingGeo, frameMat);
        wing.position.set(s * 0.128, 0.57, 0);
        wing.rotation.z = -s * 0.78;
        group.add(wing);
      }

      const emberGeo = track(new THREE.CircleGeometry(0.112, 20));
      emberGeo.scale(0.84, 1.08, 1.0);
      const emberMat = track(new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const ember = new THREE.Mesh(emberGeo, emberMat);
      ember.position.y = 0.56;
      group.add(ember);

      flashMat = track(new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const burst = new THREE.Mesh(emberGeo, flashMat);
      burst.position.set(0, 0.56, 0.008);
      group.add(burst);
      break;
    }

    case 'CHRONO_SCEPTER': {
      // Brass scepter rod + ornate pocket-watch dial + crown finial
      const rodGeo = track(new THREE.CylinderGeometry(0.011, 0.013, 0.42, 12));
      const brassMat = track(new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.28, metalness: 0.88 }));
      const rod = new THREE.Mesh(rodGeo, brassMat);
      rod.position.y = 0.21;
      rod.castShadow = castShadow;
      group.add(rod);

      const bezelGeo = track(new THREE.TorusGeometry(0.118, 0.015, 12, 28));
      const bezel = new THREE.Mesh(bezelGeo, brassMat);
      bezel.position.y = 0.53;
      bezel.castShadow = castShadow;
      group.add(bezel);

      const clockTex = createClockFaceTexture();
      if (clockTex) track(clockTex);
      const dialGeo = track(new THREE.CylinderGeometry(0.112, 0.112, 0.018, 24));
      dialGeo.rotateX(Math.PI / 2);
      const dialMat = track(new THREE.MeshStandardMaterial({
        color: clockTex ? 0xffffff : 0x0ea5e9,
        ...(clockTex ? { map: clockTex } : {}),
        roughness: 0.2,
        metalness: 0.35,
      }));
      const dial = new THREE.Mesh(dialGeo, dialMat);
      dial.position.y = 0.53;
      group.add(dial);

      const crownGeo = track(new THREE.CylinderGeometry(0.022, 0.014, 0.042, 10));
      const crown = new THREE.Mesh(crownGeo, brassMat);
      crown.position.y = 0.672;
      group.add(crown);

      flashMat = track(new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const pulse = new THREE.Mesh(track(new THREE.CircleGeometry(0.12, 22)), flashMat);
      pulse.position.set(0, 0.53, 0.014);
      group.add(pulse);
      break;
    }
  }

  return {
    group,
    racketId: 'vortex_box',
    frameProfile: 'box_frame',
    brand: 'VORTEX',
    hasExternalTJoint: false,
    setStringFlash(alpha: number) {
      if (flashMat) {
        flashMat.opacity = Math.max(0, Math.min(0.85, alpha));
      }
    },
    dispose() {
      group.parent?.remove(group);
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
