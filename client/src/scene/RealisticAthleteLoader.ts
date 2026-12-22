import type { RacketModelId } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  buildProRacketMesh,
  type ProRacketBuildResult,
} from './ProRacketBuilder.js';

export const DEFAULT_ATHLETE_GLB_URL = '/models/athlete_pro.glb';

export type HumanoidBoneKey =
  | 'hips'
  | 'spine'
  | 'spine1'
  | 'spine2'
  | 'neck'
  | 'head'
  | 'leftShoulder'
  | 'leftArm'
  | 'leftForeArm'
  | 'leftHand'
  | 'rightShoulder'
  | 'rightArm'
  | 'rightForeArm'
  | 'rightHand'
  | 'leftUpLeg'
  | 'leftLeg'
  | 'leftFoot'
  | 'rightUpLeg'
  | 'rightLeg'
  | 'rightFoot';

export type HumanoidBoneMap = Partial<Record<HumanoidBoneKey, THREE.Object3D>>;

export interface GlbAthletePoseInput {
  hipY: number;
  baseHipY: number;
  torsoPitch: number;
  torsoYaw: number;
  pelvisYaw: number;
  torsoRoll: number;
  pronationRoll: number;
  stridePhase: number;
  horizSpeed: number;
  action: string;
  isHoldingSwing: boolean;
  holdChargeRatio: number;
  swingProgress: number | null;
  isAirborne: boolean;
  isSplitStep: boolean;
}

export interface GlbAthleteSkinOptions {
  teamStyle: 'blue' | 'red';
  racketModelId: RacketModelId;
}

export interface GlbAthleteSkinInstance {
  root: THREE.Group;
  getBones: () => HumanoidBoneMap;
  getRacketMount: () => THREE.Group;
  getTeamStyle: () => 'blue' | 'red';
  setRacketModel: (racketId: RacketModelId) => void;
  setVisible: (visible: boolean) => void;
  updatePose: (pose: GlbAthletePoseInput) => void;
  dispose: () => void;
}

const BONE_ALIASES: Record<string, HumanoidBoneKey> = {
  hips: 'hips',
  pelvis: 'hips',
  spine: 'spine',
  spine1: 'spine1',
  spine2: 'spine2',
  chest: 'spine1',
  upperchest: 'spine2',
  neck: 'neck',
  head: 'head',
  leftshoulder: 'leftShoulder',
  leftarm: 'leftArm',
  leftupperarm: 'leftArm',
  leftforearm: 'leftForeArm',
  leftlowerarm: 'leftForeArm',
  lefthand: 'leftHand',
  rightshoulder: 'rightShoulder',
  rightarm: 'rightArm',
  rightupperarm: 'rightArm',
  rightforearm: 'rightForeArm',
  rightlowerarm: 'rightForeArm',
  righthand: 'rightHand',
  leftupleg: 'leftUpLeg',
  leftthigh: 'leftUpLeg',
  leftleg: 'leftLeg',
  leftshin: 'leftLeg',
  leftcalf: 'leftLeg',
  leftfoot: 'leftFoot',
  rightupleg: 'rightUpLeg',
  rightthigh: 'rightUpLeg',
  rightleg: 'rightLeg',
  rightshin: 'rightLeg',
  rightcalf: 'rightLeg',
  rightfoot: 'rightFoot',
};

const templateCache = new Map<string, Promise<THREE.Object3D | null>>();

function clampFinite(value: number, min: number, max: number, fallback = 0): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function normalizeBoneName(raw: string): string {
  return raw
    .replace(/^mixamorig[:_]?/i, '')
    .replace(/^armature[:_./]?/i, '')
    .replace(/[\s_.-]/g, '')
    .toLowerCase();
}

/**
 * Verifies the 4-byte binary glTF 2.0 magic header ("glTF").
 * Rejects Vite/SPA HTML fallback responses without triggering GLTFLoader decode errors.
 */
export function isGlbBinaryBuffer(buffer: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 12) return false;
  const view = new Uint8Array(buffer, 0, 4);
  return view[0] === 0x67 && view[1] === 0x6c && view[2] === 0x54 && view[3] === 0x46;
}

export function resetAthleteGlbCacheForTest(): void {
  templateCache.clear();
}

export function probeAndLoadAthleteGlb(
  url: string = DEFAULT_ATHLETE_GLB_URL,
  options?: { fetchImpl?: typeof fetch; bypassCache?: boolean },
): Promise<THREE.Object3D | null> {
  if (!options?.bypassCache && templateCache.has(url)) {
    return templateCache.get(url)!;
  }

  const fetchFn = options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchFn) {
    return Promise.resolve(null);
  }

  const promise = (async (): Promise<THREE.Object3D | null> => {
    try {
      const res = await fetchFn(url, { method: 'GET' });
      if (!res || !res.ok) return null;

      const contentType = res.headers?.get?.('content-type')?.toLowerCase() ?? '';
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        return null;
      }

      const buffer = await res.arrayBuffer();
      if (!isGlbBinaryBuffer(buffer)) {
        return null;
      }

      const loader = new GLTFLoader();
      return await new Promise<THREE.Object3D | null>((resolve) => {
        try {
          loader.parse(
            buffer,
            '',
            (gltf) => resolve(gltf?.scene ?? null),
            () => resolve(null),
          );
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    }
  })();

  if (!options?.bypassCache) {
    templateCache.set(url, promise);
  }
  return promise;
}

export function resolveHumanoidBones(root: THREE.Object3D): HumanoidBoneMap {
  const bones: HumanoidBoneMap = {};
  root.traverse((obj) => {
    const normalized = normalizeBoneName(obj.name || '');
    const key = BONE_ALIASES[normalized];
    if (!key) return;
    if (!bones[key] || (obj as THREE.Bone).isBone) {
      bones[key] = obj;
    }
  });
  return bones;
}

function applyTeamRealisticPbr(
  clonedRoot: THREE.Object3D,
  teamStyle: 'blue' | 'red',
  disposables: Array<{ dispose: () => void }>,
): void {
  const jerseyHex = teamStyle === 'blue' ? 0x1641a6 : 0xb91c1c;
  const shortsHex = 0x0b101b;
  const shoeHex = teamStyle === 'blue' ? 0x1d4ed8 : 0x991b1b;

  let matchedClothing = false;
  const candidateMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }> = [];

  clonedRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const srcMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const clonedMats = srcMats.map((rawMat) => {
      const mat =
        rawMat && typeof rawMat.clone === 'function'
          ? (rawMat.clone() as THREE.MeshStandardMaterial)
          : new THREE.MeshStandardMaterial({ color: jerseyHex, roughness: 0.88, metalness: 0.0 });
      disposables.push(mat);

      const label = `${mesh.name || ''} ${mat.name || ''}`.toLowerCase();
      if ('emissive' in mat && mat.emissive) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
      if (mat.userData?.rimLight) {
        mat.userData.rimLight.enabled = false;
        mat.userData.rimLight.intensity = 0;
      }
      if (mat.userData?.rimIntensityUniform) {
        (mat.userData.rimIntensityUniform as { value: number }).value = 0;
      }

      if (/jersey|shirt|top|torso|cloth/.test(label)) {
        mat.color?.setHex(jerseyHex);
        mat.roughness = 0.88;
        mat.metalness = 0.0;
        matchedClothing = true;
      } else if (/short|pant/.test(label)) {
        mat.color?.setHex(shortsHex);
        mat.roughness = 0.9;
        mat.metalness = 0.0;
        matchedClothing = true;
      } else if (/shoe|sneaker|footwear/.test(label)) {
        mat.color?.setHex(shoeHex);
        mat.roughness = 0.68;
        mat.metalness = 0.04;
      } else if (/skin|head|face|body|arm|leg|hand/.test(label)) {
        mat.roughness = 0.74;
        mat.metalness = 0.0;
      } else if (/hair/.test(label)) {
        mat.color?.setHex(0x16181f);
        mat.roughness = 0.78;
        mat.metalness = 0.02;
      } else if ('roughness' in mat) {
        mat.roughness = Math.max(mat.roughness ?? 0.8, 0.76);
        mat.metalness = 0.0;
        candidateMeshes.push({ mesh, mat });
      }
      mat.needsUpdate = true;
      return mat;
    });

    mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
  });

  if (!matchedClothing && candidateMeshes.length > 0) {
    candidateMeshes[0].mat.color?.setHex(jerseyHex);
    candidateMeshes[0].mat.roughness = 0.88;
    candidateMeshes[0].mat.metalness = 0.0;
  }
}

export function createGlbAthleteSkin(
  templateRoot: THREE.Object3D,
  options: GlbAthleteSkinOptions,
): GlbAthleteSkinInstance {
  const disposables: Array<{ dispose: () => void }> = [];
  const root = new THREE.Group();
  root.name = 'athlete_glb_skin';

  const clonedModel = SkeletonUtils.clone(templateRoot);
  clonedModel.name = 'athlete_glb_model';
  root.add(clonedModel);

  applyTeamRealisticPbr(clonedModel, options.teamStyle, disposables);

  const bones = resolveHumanoidBones(clonedModel);
  const restHipsY = bones.hips ? bones.hips.position.y : 0.9;

  const restRot = new Map<HumanoidBoneKey, THREE.Euler>();
  for (const [key, bone] of Object.entries(bones) as Array<[HumanoidBoneKey, THREE.Object3D]>) {
    restRot.set(key, bone.rotation.clone());
  }

  const racketMount = new THREE.Group();
  racketMount.name = 'glb_racket_mount';
  racketMount.rotation.x = Math.PI * 0.42;
  racketMount.position.set(0, -0.02, 0.02);

  let activeRacketId: RacketModelId = options.racketModelId;
  let activeRacketBuild: ProRacketBuildResult = buildProRacketMesh(activeRacketId, {
    detail: 'full',
    castShadow: true,
  });
  racketMount.add(activeRacketBuild.group);

  const attachParent = bones.rightHand ?? clonedModel;
  attachParent.add(racketMount);

  const applyRot = (
    key: HumanoidBoneKey,
    rx: number,
    ry: number,
    rz: number,
  ): void => {
    const bone = bones[key];
    const base = restRot.get(key);
    if (!bone || !base) return;
    bone.rotation.set(
      base.x + clampFinite(rx, -2.4, 2.4),
      base.y + clampFinite(ry, -2.4, 2.4),
      base.z + clampFinite(rz, -2.4, 2.4),
    );
  };

  let lastVisible = true;

  const setVisible = (visible: boolean): void => {
    lastVisible = visible;
    root.visible = visible;
    root.traverse((obj) => {
      if (obj !== root) {
        obj.visible = visible;
      }
    });
  };

  return {
    root,
    getBones: () => ({ ...bones }),
    getRacketMount: () => racketMount,
    getTeamStyle: () => options.teamStyle,
    setRacketModel(racketId: RacketModelId) {
      if (racketId === activeRacketId) return;
      activeRacketId = racketId;
      racketMount.remove(activeRacketBuild.group);
      activeRacketBuild.dispose();
      activeRacketBuild = buildProRacketMesh(activeRacketId, {
        detail: 'full',
        castShadow: true,
      });
      racketMount.add(activeRacketBuild.group);
      if (!lastVisible) {
        setVisible(false);
      }
    },
    setVisible,
    updatePose(pose: GlbAthletePoseInput) {
      const hipDelta = clampFinite(pose.hipY - pose.baseHipY, -0.5, 0.25);
      if (bones.hips) {
        bones.hips.position.y = restHipsY + hipDelta;
      }
      applyRot('hips', 0, pose.pelvisYaw, 0);

      const spineYaw = clampFinite(pose.torsoYaw - pose.pelvisYaw, -1.2, 1.2);
      const spinePitch = clampFinite(pose.torsoPitch, -0.65, 1.2);
      applyRot('spine', spinePitch * 0.55, spineYaw * 0.5, pose.torsoRoll * 0.5);
      applyRot('spine1', spinePitch * 0.45, spineYaw * 0.5, pose.torsoRoll * 0.5);

      // Right hitting arm + left balance arm
      if (pose.swingProgress !== null) {
        const p = clampFinite(pose.swingProgress, 0, 1);
        const swingX = p <= 0.34 ? -1.1 + (p / 0.34) * 1.45 : 0.35 + ((p - 0.34) / 0.66) * 0.65;
        applyRot('rightArm', swingX, -0.25 + p * 0.6, -0.35 + pose.pronationRoll * 0.4);
        applyRot('rightForeArm', -0.45 + p * 0.3, 0, pose.pronationRoll * 0.6);
        applyRot('leftArm', 0.2 - p * 0.55, 0.2 + p * 0.25, 0.42);
        applyRot('leftForeArm', -0.35, 0, 0);
      } else if (pose.isHoldingSwing) {
        const c = clampFinite(pose.holdChargeRatio, 0, 1);
        applyRot('rightArm', -1.25 * c - 0.2, -0.35 * c, -0.55 * c);
        applyRot('rightForeArm', -0.85 * c - 0.2, 0, pose.pronationRoll * 0.5);
        applyRot('leftArm', -0.75 * c, 0.22 * c, 0.32 * c);
        applyRot('leftForeArm', -0.35, 0, 0);
      } else if (pose.action === 'lunge') {
        applyRot('rightArm', -0.62, 0.14, -0.2);
        applyRot('rightForeArm', -0.25, 0, 0);
        // Non-racket balance arm extended rearward
        applyRot('leftArm', 0.85, -0.35, 0.55);
        applyRot('leftForeArm', -0.18, 0, 0);
      } else if (pose.isSplitStep) {
        // Two-hand chest-front ready guard
        applyRot('rightArm', -0.42, 0.26, -0.18);
        applyRot('rightForeArm', -0.92, 0, 0);
        applyRot('leftArm', -0.4, -0.24, 0.18);
        applyRot('leftForeArm', -0.88, 0, 0);
      } else {
        applyRot('rightArm', -0.32, 0.12, -0.14);
        applyRot('rightForeArm', -0.62, 0, 0);
        applyRot('leftArm', -0.24, -0.1, 0.16);
        applyRot('leftForeArm', -0.42, 0, 0);
      }

      // Legs: lunge, split-step, or velocity-matched stride
      if (pose.action === 'lunge') {
        applyRot('rightUpLeg', -0.92, -0.12, -0.12);
        applyRot('rightLeg', 1.12, 0, 0);
        applyRot('leftUpLeg', 0.72, 0.1, 0.12);
        applyRot('leftLeg', 0.18, 0, 0);
      } else if (pose.isSplitStep) {
        applyRot('rightUpLeg', -0.46, -0.14, -0.24);
        applyRot('rightLeg', 0.78, 0, 0);
        applyRot('leftUpLeg', -0.46, 0.14, 0.24);
        applyRot('leftLeg', 0.78, 0, 0);
      } else {
        const amp = clampFinite(pose.horizSpeed * 0.11, 0, 0.52);
        const s = Math.sin(Number.isFinite(pose.stridePhase) ? pose.stridePhase : 0);
        const baseBend = pose.isAirborne ? 0.34 : 0.14;
        applyRot('leftUpLeg', s * amp - baseBend * 0.4, 0, 0.08);
        applyRot('leftLeg', Math.max(0.05, -s * amp * 1.1 + baseBend), 0, 0);
        applyRot('rightUpLeg', -s * amp - baseBend * 0.4, 0, -0.08);
        applyRot('rightLeg', Math.max(0.05, s * amp * 1.1 + baseBend), 0, 0);
      }
    },
    dispose() {
      root.parent?.remove(root);
      racketMount.parent?.remove(racketMount);
      activeRacketBuild.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
