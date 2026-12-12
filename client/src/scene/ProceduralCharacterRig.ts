import {
  Vec3Math,
  type PlayerState,
  type ShotCategory,
  type TacticalShotCategory,
  type Vec3,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { solveTwoBoneIK, type TwoBoneIKResult } from './ikSolver.js';

export interface PlayerAvatarPalette {
  jerseyColor: number;
  shortsColor: number;
  accentColor: number;
  roleTag?: string;
}

export interface AvatarUpdateContext {
  shuttlePos?: Vec3;
  roleBadge?: 'server' | 'receiver' | 'none';
  holdShotCategory?: TacticalShotCategory | null;
  lastShotCategory?: ShotCategory;
}

export interface PlayerAvatar {
  root: THREE.Group;
  update: (player: PlayerState, deltaSec: number, context?: AvatarUpdateContext) => void;
  dispose: () => void;
}

export const RIG_CONSTANTS = {
  THIGH_LEN: 0.4,
  SHIN_LEN: 0.4,
  UPPER_ARM_LEN: 0.27,
  FOREARM_LEN: 0.27,
  SHOE_HEIGHT: 0.08,
  SHOE_SOLE_OFFSET_Y: 0.04,
} as const;

export interface FootIKGroundSample {
  hipY: number;
  ikLeft: TwoBoneIKResult;
  ikRight: TwoBoneIKResult;
  leftSoleY: number;
  rightSoleY: number;
  stanceSoleY: number;
}

/**
 * Pure Foot IK evaluation helper shared between ProceduralCharacterRig and unit tests.
 * Verifies sole Y contact at y = 0 for grounded stance/running/split-step/lunge frames.
 */
export function evaluateFootIKGroundContact(
  player: PlayerState,
  stridePhase = 0,
  landingCompress = 0,
): FootIKGroundSample {
  let hipY = 0.84 - landingCompress * 0.14;
  if (player.action === 'dive') {
    hipY = 0.44;
  } else if (player.action === 'lunge') {
    hipY = 0.62;
  } else if (player.splitStepBoostRemaining > 0) {
    hipY = 0.76;
  }

  const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
  const footBaseY = player.isAirborne ? 0.14 : RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y;
  const strideLen = Math.min(0.32, horizSpeed * 0.06);
  const liftWeight = Math.min(1, horizSpeed * 0.3);
  const stepLiftL = player.isAirborne ? 0.06 : Math.max(0, Math.sin(stridePhase)) * 0.12 * liftWeight;
  const stepLiftR = player.isAirborne ? 0.1 : Math.max(0, -Math.sin(stridePhase)) * 0.12 * liftWeight;

  let leftFootTarget: Vec3 = {
    x: 0.13,
    y: footBaseY + stepLiftL,
    z: Math.sin(stridePhase) * strideLen,
  };
  let rightFootTarget: Vec3 = {
    x: -0.13,
    y: footBaseY + stepLiftR,
    z: -Math.sin(stridePhase) * strideLen,
  };

  if (player.action === 'lunge') {
    leftFootTarget = { x: 0.14, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: -0.34 };
    rightFootTarget = { x: -0.15, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: 0.42 };
  } else if (player.action === 'dive') {
    leftFootTarget = { x: 0.14, y: 0.18, z: -0.55 };
    rightFootTarget = { x: -0.14, y: 0.16, z: -0.42 };
  } else if (player.splitStepBoostRemaining > 0) {
    leftFootTarget = { x: 0.21, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: 0.08 };
    rightFootTarget = { x: -0.21, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: -0.06 };
  }

  const leftHipRoot: Vec3 = { x: 0.11, y: hipY - 0.04, z: 0 };
  const rightHipRoot: Vec3 = { x: -0.11, y: hipY - 0.04, z: 0 };
  const kneePole: Vec3 = { x: 0, y: 0.2, z: 1 };

  const ikLeft = solveTwoBoneIK(
    leftHipRoot,
    leftFootTarget,
    RIG_CONSTANTS.THIGH_LEN,
    RIG_CONSTANTS.SHIN_LEN,
    kneePole,
  );
  const ikRight = solveTwoBoneIK(
    rightHipRoot,
    rightFootTarget,
    RIG_CONSTANTS.THIGH_LEN,
    RIG_CONSTANTS.SHIN_LEN,
    kneePole,
  );

  const leftSoleY = player.position.y + ikLeft.endPos.y - RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y;
  const rightSoleY = player.position.y + ikRight.endPos.y - RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y;
  const stanceSoleY = Math.min(leftSoleY, rightSoleY);

  return {
    hipY,
    ikLeft,
    ikRight,
    leftSoleY,
    rightSoleY,
    stanceSoleY,
  };
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);

function placeSegment(
  mesh: THREE.Object3D,
  start: Vec3,
  end: Vec3,
  length: number,
): void {
  _vA.set(start.x, start.y, start.z);
  _vB.set(end.x, end.y, end.z);
  mesh.position.copy(_vA).lerp(_vB, 0.5);
  _dir.subVectors(_vB, _vA);
  const actualLen = _dir.length();
  if (actualLen > 1e-5) {
    _dir.divideScalar(actualLen);
    mesh.quaternion.setFromUnitVectors(_upY, _dir);
    mesh.scale.set(1, actualLen / length, 1);
  }
}

function drawBadgeTexture(
  canvas: HTMLCanvasElement,
  tagText: string,
  teamHex: string,
  roleBadge: 'server' | 'receiver' | 'none',
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const label =
    roleBadge === 'server'
      ? `${tagText} · 發球`
      : roleBadge === 'receiver'
        ? `${tagText} · 接發`
        : tagText;

  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  ctx.beginPath();
  ctx.roundRect(4, 6, canvas.width - 8, canvas.height - 12, 16);
  ctx.fill();

  ctx.lineWidth = roleBadge !== 'none' ? 3.5 : 2;
  ctx.strokeStyle =
    roleBadge === 'server' ? '#facc15' : roleBadge === 'receiver' ? '#38bdf8' : teamHex;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 1);
}

const NET_SHOT_CATEGORIES: ReadonlySet<ShotCategory> = new Set([
  'net_drop',
  'net_tumble',
  'cross_net',
  'net_push',
  'soft_transition',
  'short_serve',
]);

const CLEAR_LIFT_CATEGORIES: ReadonlySet<ShotCategory> = new Set([
  'clear',
  'lift',
  'high_serve',
]);

export function createProceduralCharacterRig(palette: PlayerAvatarPalette): PlayerAvatar {
  const root = new THREE.Group();
  const skeletonGroup = new THREE.Group();
  root.add(skeletonGroup);

  const disposables: Array<{ dispose: () => void }> = [];
  const makeMat = (color: number, roughness = 0.6, metalness = 0.05) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    disposables.push(m);
    return m;
  };

  const skinMat = makeMat(0xf1c27d, 0.7);
  const jerseyMat = makeMat(palette.jerseyColor, 0.52);
  const shortsMat = makeMat(palette.shortsColor, 0.65);
  const shoeMat = makeMat(palette.accentColor, 0.45);
  const racketMat = makeMat(0x0f172a, 0.35, 0.65);
  const gripMat = makeMat(palette.accentColor, 0.8);
  const stringMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
  });
  disposables.push(stringMat);

  // Pelvis -> Spine/Chest (Torso Twist) -> Head
  const pelvisGroup = new THREE.Group();
  const torsoTwistGroup = new THREE.Group();
  skeletonGroup.add(pelvisGroup);
  pelvisGroup.add(torsoTwistGroup);

  const hipGeo = new THREE.BoxGeometry(0.32, 0.16, 0.2);
  const hips = new THREE.Mesh(hipGeo, shortsMat);
  hips.castShadow = true;
  pelvisGroup.add(hips);
  disposables.push(hipGeo);

  const torsoGeo = new THREE.BoxGeometry(0.35, 0.46, 0.21);
  const torso = new THREE.Mesh(torsoGeo, jerseyMat);
  torso.position.y = 0.32;
  torso.castShadow = true;
  torsoTwistGroup.add(torso);
  disposables.push(torsoGeo);

  const accentStripeGeo = new THREE.BoxGeometry(0.36, 0.06, 0.22);
  const accentStripe = new THREE.Mesh(accentStripeGeo, shoeMat);
  accentStripe.position.y = 0.46;
  torsoTwistGroup.add(accentStripe);
  disposables.push(accentStripeGeo);

  const headGeo = new THREE.SphereGeometry(0.115, 16, 14);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 0.69;
  head.castShadow = true;
  torsoTwistGroup.add(head);
  disposables.push(headGeo);

  // Articulated 2-bone legs (Thigh -> Shin -> Shoe) driven by Foot IK
  const thighGeo = new THREE.CapsuleGeometry(0.062, RIG_CONSTANTS.THIGH_LEN - 0.1, 6, 10);
  const shinGeo = new THREE.CapsuleGeometry(0.05, RIG_CONSTANTS.SHIN_LEN - 0.1, 6, 10);
  const shoeGeo = new THREE.BoxGeometry(0.12, RIG_CONSTANTS.SHOE_HEIGHT, 0.24);
  disposables.push(thighGeo, shinGeo, shoeGeo);

  const leftThigh = new THREE.Mesh(thighGeo, shortsMat);
  const leftShin = new THREE.Mesh(shinGeo, skinMat);
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  const rightThigh = new THREE.Mesh(thighGeo, shortsMat);
  const rightShin = new THREE.Mesh(shinGeo, skinMat);
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);

  for (const m of [leftThigh, leftShin, leftShoe, rightThigh, rightShin, rightShoe]) {
    m.castShadow = true;
    skeletonGroup.add(m);
  }

  // Non-racket balance arm
  const armGeo = new THREE.CapsuleGeometry(0.044, 0.44, 6, 10);
  disposables.push(armGeo);
  const offArmPivot = new THREE.Group();
  offArmPivot.position.set(0.24, 0.5, 0);
  const offArm = new THREE.Mesh(armGeo, skinMat);
  offArm.position.y = -0.22;
  offArm.castShadow = true;
  offArmPivot.add(offArm);
  torsoTwistGroup.add(offArmPivot);

  // Articulated 2-bone hitting arm + Wrist + 3D Racket (driven by Arm/Hand IK)
  const upperArmGeo = new THREE.CapsuleGeometry(0.048, RIG_CONSTANTS.UPPER_ARM_LEN - 0.07, 6, 10);
  const forearmGeo = new THREE.CapsuleGeometry(0.04, RIG_CONSTANTS.FOREARM_LEN - 0.07, 6, 10);
  disposables.push(upperArmGeo, forearmGeo);

  const hitUpperArm = new THREE.Mesh(upperArmGeo, skinMat);
  const hitForearm = new THREE.Mesh(forearmGeo, skinMat);
  hitUpperArm.castShadow = true;
  hitForearm.castShadow = true;
  skeletonGroup.add(hitUpperArm, hitForearm);

  const racketWristPivot = new THREE.Group();
  const racketGroup = new THREE.Group();
  racketGroup.rotation.x = Math.PI * 0.42;

  const gripGeo = new THREE.CylinderGeometry(0.015, 0.017, 0.18, 10);
  const grip = new THREE.Mesh(gripGeo, gripMat);
  grip.position.y = 0.06;
  racketGroup.add(grip);

  const shaftGeo = new THREE.CylinderGeometry(0.0045, 0.0055, 0.24, 8);
  const shaft = new THREE.Mesh(shaftGeo, racketMat);
  shaft.position.y = 0.27;
  racketGroup.add(shaft);

  const headRingGeo = new THREE.TorusGeometry(0.115, 0.006, 8, 28);
  headRingGeo.scale(0.88, 1.15, 1);
  const headRing = new THREE.Mesh(headRingGeo, racketMat);
  headRing.position.y = 0.52;
  headRing.castShadow = true;
  racketGroup.add(headRing);

  const stringGeo = new THREE.CircleGeometry(0.11, 20);
  stringGeo.scale(0.88, 1.15, 1);
  const stringMesh = new THREE.Mesh(stringGeo, stringMat);
  stringMesh.position.y = 0.52;
  racketGroup.add(stringMesh);

  disposables.push(gripGeo, shaftGeo, headRingGeo, stringGeo);
  racketWristPivot.add(racketGroup);
  skeletonGroup.add(racketWristPivot);

  // Floor ring (highlights Server = Gold, Receiver = Sky Cyan, normal = team accent)
  const shadowRingGeo = new THREE.RingGeometry(0.26, 0.34, 32);
  const shadowRingMat = new THREE.MeshBasicMaterial({
    color: palette.accentColor,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });
  const shadowRing = new THREE.Mesh(shadowRingGeo, shadowRingMat);
  shadowRing.rotation.x = -Math.PI / 2;
  shadowRing.position.y = 0.005;
  root.add(shadowRing);
  disposables.push(shadowRingGeo, shadowRingMat);

  // Overhead team & server/receiver badge (guarded for headless Vitest/Node compatibility)
  let badgeCanvas: HTMLCanvasElement | null = null;
  let badgeTexture: THREE.CanvasTexture | null = null;
  let lastBadgeKey = '';
  const teamHex = `#${palette.accentColor.toString(16).padStart(6, '0')}`;
  if (typeof document !== 'undefined' && palette.roleTag) {
    badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 256;
    badgeCanvas.height = 56;
    drawBadgeTexture(badgeCanvas, palette.roleTag, teamHex, 'none');
    badgeTexture = new THREE.CanvasTexture(badgeCanvas);
    const spriteMat = new THREE.SpriteMaterial({ map: badgeTexture, transparent: true, depthTest: false });
    const badgeSprite = new THREE.Sprite(spriteMat);
    badgeSprite.position.set(0, 2.02, 0);
    badgeSprite.scale.set(1.15, 0.25, 1);
    root.add(badgeSprite);
    disposables.push(badgeTexture, spriteMat);
  }

  let stridePhase = 0;
  let wasAirborne = false;
  let landingCompress = 0;

  return {
    root,
    update(player: PlayerState, deltaSec: number, context?: AvatarUpdateContext) {
      root.position.set(player.position.x, player.position.y, player.position.z);
      root.rotation.y = player.side === -1 ? 0 : Math.PI;

      const roleBadge = context?.roleBadge ?? 'none';
      if (roleBadge === 'server') {
        shadowRingMat.color.setHex(0xfacc15);
        shadowRingMat.opacity = 0.92;
      } else if (roleBadge === 'receiver') {
        shadowRingMat.color.setHex(0x38bdf8);
        shadowRingMat.opacity = 0.88;
      } else {
        shadowRingMat.color.setHex(palette.accentColor);
        shadowRingMat.opacity = 0.5;
      }
      shadowRing.position.y = 0.005 - player.position.y;

      if (badgeCanvas && badgeTexture && palette.roleTag) {
        const badgeKey = `${palette.roleTag}|${roleBadge}`;
        if (badgeKey !== lastBadgeKey) {
          lastBadgeKey = badgeKey;
          drawBadgeTexture(badgeCanvas, palette.roleTag, teamHex, roleBadge);
          badgeTexture.needsUpdate = true;
        }
      }

      if (wasAirborne && !player.isAirborne) {
        landingCompress = 1.0;
      }
      wasAirborne = player.isAirborne;
      landingCompress = Math.max(0, landingCompress - deltaSec * 4.5);

      const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
      if (horizSpeed > 0.2 && !player.isAirborne) {
        stridePhase += horizSpeed * deltaSec * 2.6;
      } else {
        stridePhase *= 0.85;
      }

      // 1. Foot IK evaluation (sole strictly glued to y = 0 on stance/lunge/split-step)
      const footSample = evaluateFootIKGroundContact(player, stridePhase, landingCompress);
      const hipY = footSample.hipY;

      let torsoPitch = 0.08 + landingCompress * 0.16;
      let torsoYaw = 0;
      if (player.action === 'dive') {
        torsoPitch = 1.08;
      } else if (player.action === 'lunge') {
        torsoPitch = 0.36;
        torsoYaw = 0.28;
      } else if (player.splitStepBoostRemaining > 0) {
        torsoPitch = 0.18;
      }

      if (player.isHoldingSwing) {
        const coil = Math.min(1, player.holdChargeTime / 0.25);
        torsoYaw =
          context?.holdShotCategory === 'TRANSITION_NET' ? -0.24 * coil : -0.56 * coil;
      } else if (player.swingTimer > 0) {
        const swingProg = 1 - player.swingTimer / 0.22;
        const twistSpan =
          context?.lastShotCategory && NET_SHOT_CATEGORIES.has(context.lastShotCategory)
            ? 0.42
            : 0.96;
        torsoYaw = -twistSpan * 0.45 + swingProg * twistSpan;
      }

      pelvisGroup.position.set(0, hipY, 0);
      torsoTwistGroup.rotation.set(torsoPitch, torsoYaw, 0);

      const leftHipRoot: Vec3 = { x: 0.11, y: hipY - 0.04, z: 0 };
      const rightHipRoot: Vec3 = { x: -0.11, y: hipY - 0.04, z: 0 };
      placeSegment(leftThigh, leftHipRoot, footSample.ikLeft.midPos, RIG_CONSTANTS.THIGH_LEN);
      placeSegment(leftShin, footSample.ikLeft.midPos, footSample.ikLeft.endPos, RIG_CONSTANTS.SHIN_LEN);
      leftShoe.position.set(
        footSample.ikLeft.endPos.x,
        footSample.ikLeft.endPos.y,
        footSample.ikLeft.endPos.z + 0.04,
      );

      placeSegment(rightThigh, rightHipRoot, footSample.ikRight.midPos, RIG_CONSTANTS.THIGH_LEN);
      placeSegment(rightShin, footSample.ikRight.midPos, footSample.ikRight.endPos, RIG_CONSTANTS.SHIN_LEN);
      rightShoe.position.set(
        footSample.ikRight.endPos.x,
        footSample.ikRight.endPos.y,
        footSample.ikRight.endPos.z + 0.04,
      );

      // 2. Arm / Hand IK + M4.8 Hold Poses + Contact Tracking & Follow-Through
      const cosY = Math.cos(torsoYaw);
      const sinY = Math.sin(torsoYaw);
      const shoulderLocalX = -0.22;
      const shoulderWorld: Vec3 = {
        x: shoulderLocalX * cosY,
        y: hipY + 0.48,
        z: -shoulderLocalX * sinY,
      };

      let wristTarget: Vec3 = { x: -0.28, y: hipY + 0.42, z: 0.28 };
      let racketPitch = Math.PI * 0.36;
      let racketYaw = 0;

      if (player.swingTimer > 0) {
        const p = 1 - player.swingTimer / 0.22;
        const shotCat = context?.lastShotCategory;
        const isNetShot = shotCat !== undefined && NET_SHOT_CATEGORIES.has(shotCat);
        const isClearLift = shotCat !== undefined && CLEAR_LIFT_CATEGORIES.has(shotCat);

        // Compute contact wrist target in local frame when shuttlePos is provided
        let contactWrist: Vec3 = { x: -0.26, y: hipY + 0.7, z: 0.24 };
        if (context?.shuttlePos) {
          const sSign = player.side === -1 ? 1 : -1;
          const lx = (context.shuttlePos.x - player.position.x) * sSign;
          const ly = context.shuttlePos.y - player.position.y;
          const lz = (context.shuttlePos.z - player.position.z) * sSign;
          contactWrist = {
            x: Math.max(-0.54, Math.min(0.28, lx * 0.65 - 0.12)),
            y: Math.max(hipY - 0.15, Math.min(hipY + 0.88, ly * 0.78 + 0.1)),
            z: Math.max(-0.15, Math.min(0.48, lz * 0.65 + 0.08)),
          };
        }

        if (p <= 0.36) {
          // Explosive cubic whip acceleration from coiled backswing into shuttle contact
          const rawT = p / 0.36;
          const tTrack = 1 - Math.pow(1 - rawT, 3);
          const startPose: Vec3 = { x: -0.36, y: hipY + 0.68, z: -0.22 };
          wristTarget = Vec3Math.lerp(startPose, contactWrist, tTrack);
          racketPitch = isNetShot ? 0.65 : -0.38 + tTrack * 0.88;
          racketYaw = -0.34 + tTrack * 0.4;
        } else {
          // Expansive biomechanical follow-through by shot family
          const tFollow = (p - 0.36) / 0.64;
          if (isNetShot) {
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: -0.14, y: hipY + 0.28, z: 0.36 },
              tFollow,
            );
            racketPitch = 0.65 + tFollow * 0.45;
            racketYaw = 0.15;
          } else if (isClearLift) {
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: 0.16, y: hipY + 0.78, z: 0.22 },
              tFollow,
            );
            racketPitch = 0.45 + tFollow * 0.85;
            racketYaw = tFollow * 0.45;
          } else {
            // Attack / Smash crisp pronation whip across body
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: 0.24, y: hipY + 0.14, z: 0.26 },
              tFollow,
            );
            racketPitch = 0.55 + tFollow * 1.85;
            racketYaw = -0.15 + tFollow * 0.55;
          }
        }
      } else if (player.isHoldingSwing) {
        const coil = Math.min(1, player.holdChargeTime / 0.25);
        if (context?.holdShotCategory === 'TRANSITION_NET') {
          wristTarget = {
            x: -0.2,
            y: hipY + 0.42 + coil * 0.06,
            z: 0.24 + coil * 0.08,
          };
          racketPitch = 0.58;
          racketYaw = 0.12;
        } else if (context?.holdShotCategory === 'CLEAR_LIFT') {
          wristTarget = {
            x: -0.36,
            y: hipY + 0.58 + coil * 0.12,
            z: -0.22 - coil * 0.08,
          };
          racketPitch = -0.52;
        } else {
          // ATTACK cocked elbow hold
          wristTarget = {
            x: -0.34,
            y: hipY + 0.7 + coil * 0.16,
            z: -0.2 - coil * 0.12,
          };
          racketPitch = -0.38;
        }
      } else if (context?.shuttlePos) {
        const sSign = player.side === -1 ? 1 : -1;
        const localSx = (context.shuttlePos.x - player.position.x) * sSign;
        const localSy = context.shuttlePos.y - player.position.y;
        const localSz = (context.shuttlePos.z - player.position.z) * sSign;
        const distToShuttle = Math.hypot(localSx, localSz);

        if (distToShuttle < 3.4) {
          wristTarget = {
            x: Math.max(-0.55, Math.min(0.25, localSx * 0.45 - 0.15)),
            y: Math.max(hipY - 0.1, Math.min(hipY + 0.85, localSy * 0.65 + 0.15)),
            z: Math.max(-0.15, Math.min(0.45, localSz * 0.45 + 0.12)),
          };
          racketPitch = localSy > 1.75 ? 0.35 : 0.95;
        }
      }

      const elbowPole: Vec3 = { x: -0.6, y: -0.35, z: -0.45 };
      const ikArm = solveTwoBoneIK(
        shoulderWorld,
        wristTarget,
        RIG_CONSTANTS.UPPER_ARM_LEN,
        RIG_CONSTANTS.FOREARM_LEN,
        elbowPole,
      );

      placeSegment(hitUpperArm, shoulderWorld, ikArm.midPos, RIG_CONSTANTS.UPPER_ARM_LEN);
      placeSegment(hitForearm, ikArm.midPos, ikArm.endPos, RIG_CONSTANTS.FOREARM_LEN);

      racketWristPivot.position.set(ikArm.endPos.x, ikArm.endPos.y, ikArm.endPos.z);
      if (context?.shuttlePos && player.swingTimer <= 0 && !player.isHoldingSwing) {
        const sSign = player.side === -1 ? 1 : -1;
        const lx = (context.shuttlePos.x - player.position.x) * sSign;
        const lz = (context.shuttlePos.z - player.position.z) * sSign;
        if (Math.hypot(lx, lz) < 3.4) {
          racketYaw = Math.max(
            -0.5,
            Math.min(0.5, Math.atan2(lx - ikArm.endPos.x, Math.max(0.2, lz)) * 0.45),
          );
        }
      }
      racketWristPivot.rotation.set(racketPitch, racketYaw, -0.15);

      offArmPivot.rotation.x =
        player.swingTimer > 0
          ? -0.3 + (1 - player.swingTimer / 0.22) * 0.7
          : -0.55 - Math.sin(stridePhase) * 0.18;
    },
    dispose() {
      root.parent?.remove(root);
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

export const createPlayerAvatar = createProceduralCharacterRig;
