import {
  Vec3Math,
  type ArcadeWeaponId,
  type PlayerState,
  type RacketModelId,
  type ShotCategory,
  type TacticalShotCategory,
  type Vec3,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { buildArcadeWeaponMesh } from './ArcadeWeaponBuilder.js';
import { solveTwoBoneIK, type TwoBoneIKResult } from './ikSolver.js';
import {
  buildProRacketMesh,
  loadEquippedRacketId,
  type ProRacketBuildResult,
} from './ProRacketBuilder.js';
import {
  createGlbAthleteSkin,
  type GlbAthleteSkinInstance,
} from './RealisticAthleteLoader.js';

export type AthleteHairStyle =
  | 'short_headband'
  | 'short_crop'
  | 'short_natural'
  | 'ponytail'
  | 'swept_back';

export interface PlayerAvatarPalette {
  jerseyColor: number;
  shortsColor: number;
  accentColor: number;
  roleTag?: string;
  jerseyNumber?: string;
  skinTone?: number;
  hairColor?: number;
  hairStyle?: AthleteHairStyle;
  teamStyle?: 'blue' | 'red';
  racketModelId?: RacketModelId;
  hasLeftKneeBrace?: boolean;
}

export interface AvatarUpdateContext {
  shuttlePos?: Vec3;
  roleBadge?: 'server' | 'receiver' | 'none';
  holdShotCategory?: TacticalShotCategory | null;
  lastShotCategory?: ShotCategory;
}

export interface AvatarDiagnostics {
  heightM: number;
  headHeightM: number;
  headToBodyRatio: number;
  contactShadowOpacity: number;
  contactShadowScale: number;
  torsoPitch: number;
  torsoYaw: number;
  torsoRoll: number;
  pronationRoll: number;
  meshCount: number;
}

export interface PlayerAvatar {
  root: THREE.Group;
  update: (player: PlayerState, deltaSec: number, context?: AvatarUpdateContext) => void;
  setFirstPersonVisibility?: (enabled: boolean) => void;
  setBadgeVisible?: (visible: boolean) => void;
  setRacketModel?: (racketId: RacketModelId) => void;
  setArcadeWeapon?: (weaponId: ArcadeWeaponId | null) => void;
  setRimLightEnabled?: (enabled: boolean) => void;
  attachGlbTemplate?: (templateRoot: THREE.Object3D | null) => boolean;
  setUseGlbSkin?: (enabled: boolean) => void;
  isUsingGlbSkin?: () => boolean;
  getGlbSkin?: () => GlbAthleteSkinInstance | null;
  isHeadAndTorsoVisible?: () => boolean;
  triggerStringFlash?: (isSweetSpot?: boolean) => void;
  getDiagnostics?: () => AvatarDiagnostics;
  dispose: () => void;
}

export const RIG_CONSTANTS = {
  THIGH_LEN: 0.455,
  SHIN_LEN: 0.455,
  UPPER_ARM_LEN: 0.3,
  FOREARM_LEN: 0.28,
  SHOE_HEIGHT: 0.08,
  SHOE_SOLE_OFFSET_Y: 0.04,
} as const;

export function applyProTourRimLight(
  mat: THREE.MeshStandardMaterial,
  colorHex = 0xfff8ee,
  intensity = 0.5,
  power = 2.6,
): THREE.MeshStandardMaterial {
  const safeIntensity = Math.max(0.45, Math.min(0.55, intensity));
  const rimIntensityUniform = { value: safeIntensity };
  mat.userData.rimLight = {
    enabled: true,
    color: colorHex,
    intensity: safeIntensity,
    baseIntensity: safeIntensity,
    power,
  };
  mat.userData.rimIntensityUniform = rimIntensityUniform;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(colorHex) };
    shader.uniforms.uRimIntensity = rimIntensityUniform;
    shader.uniforms.uRimPower = { value: power };
    shader.fragmentShader =
      `uniform vec3 uRimColor;\nuniform float uRimIntensity;\nuniform float uRimPower;\n` +
      shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `{
          vec3 rimNormal = normalize(vNormal);
          vec3 rimViewDir = normalize(vViewPosition);
          float rimDot = 1.0 - max(dot(rimNormal, rimViewDir), 0.0);
          float rimTerm = pow(clamp(rimDot, 0.0, 1.0), uRimPower) * uRimIntensity;
          gl_FragColor.rgb += uRimColor * rimTerm;
        }
        #include <dithering_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `protour_rim_${colorHex}_${safeIntensity.toFixed(2)}`;
  return mat;
}

export interface FootIKGroundSample {
  hipY: number;
  ikLeft: TwoBoneIKResult;
  ikRight: TwoBoneIKResult;
  leftSoleY: number;
  rightSoleY: number;
  stanceSoleY: number;
  leftPitchRad: number;
  rightPitchRad: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure Foot IK evaluation helper shared between ProceduralCharacterRig and unit tests.
 * Verifies sole Y contact at y = 0 (< 0.002 m error) for grounded stance/running/split-step/lunge frames.
 */
export function evaluateFootIKGroundContact(
  player: PlayerState,
  stridePhase = 0,
  landingCompress = 0,
): FootIKGroundSample {
  let hipY = 0.9 - landingCompress * 0.14;
  if (player.action === 'dive') {
    hipY = 0.44;
  } else if (player.action === 'lunge') {
    hipY = 0.56;
  } else if (player.splitStepBoostRemaining > 0) {
    hipY = 0.76;
  }

  const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
  const footBaseY = player.isAirborne ? 0.15 : RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y;
  const strideLen = Math.min(0.36, horizSpeed * 0.068);
  const liftWeight = Math.min(1, horizSpeed * 0.34);
  const sSin = Math.sin(stridePhase);
  const scissorSwap = player.isAirborne ? Math.sin(Math.min(1, player.position.y * 0.9) * Math.PI * 0.5) * 0.16 : 0;

  const stepLiftL = player.isAirborne ? 0.07 : Math.max(0, sSin) * 0.135 * liftWeight;
  const stepLiftR = player.isAirborne ? 0.11 : Math.max(0, -sSin) * 0.135 * liftWeight;

  // Athletic staggered ready stance
  let leftFootTarget: Vec3 = {
    x: 0.15,
    y: footBaseY + stepLiftL,
    z: sSin * strideLen - 0.04 - scissorSwap,
  };
  let rightFootTarget: Vec3 = {
    x: -0.15,
    y: footBaseY + stepLiftR,
    z: -sSin * strideLen + 0.05 + scissorSwap,
  };

  let leftPitchRad = player.isAirborne ? 0.22 : clamp(-sSin * 0.24 * liftWeight, -0.22, 0.24);
  let rightPitchRad = player.isAirborne ? 0.26 : clamp(sSin * 0.24 * liftWeight, -0.22, 0.24);

  if (player.action === 'lunge') {
    // Extreme deep Pro-Tour forward lunge: deep front squat + straight trailing rear leg
    leftFootTarget = { x: 0.2, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: -0.62 };
    rightFootTarget = { x: -0.2, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y, z: 0.55 };
    leftPitchRad = 0.34;
    rightPitchRad = -0.06;
  } else if (player.action === 'dive') {
    leftFootTarget = { x: 0.16, y: 0.18, z: -0.58 };
    rightFootTarget = { x: -0.16, y: 0.16, z: -0.44 };
    leftPitchRad = 0.35;
    rightPitchRad = 0.3;
  } else if (player.splitStepBoostRemaining > 0) {
    // Low wide split-step ready stance (wide bent-knee base)
    const splitDrop = Math.min(1, player.splitStepBoostRemaining / 0.28);
    const bounceY = Math.sin(splitDrop * Math.PI) * 0.01;
    leftFootTarget = { x: 0.285, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y + bounceY * 0.1, z: -0.07 };
    rightFootTarget = { x: -0.285, y: RIG_CONSTANTS.SHOE_SOLE_OFFSET_Y + bounceY * 0.1, z: 0.08 };
    leftPitchRad = 0.08;
    rightPitchRad = 0.08;
  }

  const leftHipRoot: Vec3 = { x: 0.11, y: hipY - 0.04, z: 0 };
  const rightHipRoot: Vec3 = { x: -0.11, y: hipY - 0.04, z: 0 };
  const kneePole: Vec3 = { x: 0, y: 0.22, z: 1 };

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
    leftPitchRad,
    rightPitchRad,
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

function resolveColorHex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}

function createJerseyFabricTexture(
  jerseyColor: number,
  accentColor: number,
  jerseyNumber: string,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const baseHex = resolveColorHex(jerseyColor);
  const accentHex = resolveColorHex(accentColor);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle athletic micro-mesh knit weave
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  for (let y = 0; y < 512; y += 6) {
    ctx.fillRect(0, y, 512, 2);
  }
  ctx.fillStyle = 'rgba(15, 23, 42, 0.05)';
  for (let x = 0; x < 512; x += 6) {
    ctx.fillRect(x, 0, 2, 512);
  }

  // Authentic blue-black / red-black tournament side gussets & shoulder raglan paneling
  ctx.fillStyle = '#0f172a';
  ctx.globalAlpha = 0.72;
  ctx.fillRect(88, 0, 44, 512);
  ctx.fillRect(380, 0, 44, 512);
  ctx.fillStyle = accentHex;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(102, 0, 14, 410);
  ctx.fillRect(396, 0, 14, 410);
  // Subtle diagonal tournament chest sash (original geometric motif)
  ctx.beginPath();
  ctx.moveTo(190, 95);
  ctx.lineTo(322, 165);
  ctx.lineTo(322, 198);
  ctx.lineTo(190, 128);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1.0;

  // Fine piping along side panels
  ctx.fillStyle = 'rgba(248, 250, 252, 0.58)';
  ctx.fillRect(86, 0, 2.5, 420);
  ctx.fillRect(423, 0, 2.5, 420);

  // Crisp back jersey number (Lathe u=0.5 faces back -Z or +Z depending on orientation; keep clean badge below)
  void jerseyNumber;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGripWrapTexture(baseColor: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = resolveColorHex(baseColor);
  ctx.fillRect(0, 0, 128, 256);

  // Diagonal overgrip spiral seams
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = 3;
  for (let y = -128; y < 384; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y + 64);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(6, 10, 18, 0.85)');
  grad.addColorStop(0.5, 'rgba(8, 12, 22, 0.48)');
  grad.addColorStop(0.82, 'rgba(10, 15, 26, 0.14)');
  grad.addColorStop(1, 'rgba(10, 15, 26, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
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

  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.beginPath();
  ctx.roundRect(4, 6, canvas.width - 8, canvas.height - 12, 16);
  ctx.fill();

  ctx.lineWidth = roleBadge !== 'none' ? 3 : 1.75;
  ctx.strokeStyle =
    roleBadge === 'server' ? '#facc15' : roleBadge === 'receiver' ? '#38bdf8' : teamHex;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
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
  'attacking_clear',
]);

function createIsometricStringTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(236, 240, 245, 0.68)';
  ctx.lineWidth = 1.6;
  for (let p = 8; p <= 120; p += 10) {
    ctx.beginPath();
    ctx.moveTo(p, 4);
    ctx.lineTo(p, 124);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(4, p);
    ctx.lineTo(124, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function buildIsometricRacketHeadGeometry(): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  const segs = 36;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const xRaw = Math.cos(a) * 0.104;
    const yRaw = Math.sin(a) * 0.132;
    const isoFlatten = yRaw > 0.08 ? 1 - (yRaw - 0.08) * 1.4 : 1;
    points.push(new THREE.Vector3(xRaw * (0.94 + 0.06 * isoFlatten), yRaw, 0));
  }
  const curve = new THREE.CatmullRomCurve3(points, true);
  return new THREE.TubeGeometry(curve, 40, 0.0062, 10, true);
}

type LimbContour = 'default' | 'upper_arm' | 'forearm' | 'thigh' | 'calf';

function buildAnatomicalLimbGeometry(
  topRadius: number,
  midRadius: number,
  bottomRadius: number,
  length: number,
  radialSegs = 18,
  contour: LimbContour = 'default',
): THREE.BufferGeometry {
  const half = length * 0.5;
  let profile: THREE.Vector2[];

  if (contour === 'upper_arm') {
    // Deltoid shoulder cap -> bicep/tricep swell -> smooth elbow taper
    profile = [
      new THREE.Vector2(0.001, -half),
      new THREE.Vector2(bottomRadius * 0.9, -half + length * 0.05),
      new THREE.Vector2(bottomRadius * 1.03, -half + length * 0.18),
      new THREE.Vector2(midRadius * 1.06, -half + length * 0.44),
      new THREE.Vector2(midRadius * 1.12, -half + length * 0.62),
      new THREE.Vector2(topRadius * 1.04, half - length * 0.2),
      new THREE.Vector2(topRadius * 1.14, half - length * 0.09),
      new THREE.Vector2(topRadius * 0.92, half - length * 0.02),
      new THREE.Vector2(0.001, half),
    ];
  } else if (contour === 'forearm') {
    // Elbow insertion -> brachioradialis flexor bulge -> slim athletic wrist
    profile = [
      new THREE.Vector2(0.001, -half),
      new THREE.Vector2(bottomRadius * 0.9, -half + length * 0.04),
      new THREE.Vector2(bottomRadius * 1.02, -half + length * 0.16),
      new THREE.Vector2(bottomRadius * 1.15, -half + length * 0.36),
      new THREE.Vector2(midRadius * 1.1, -half + length * 0.62),
      new THREE.Vector2(topRadius * 1.08, half - length * 0.18),
      new THREE.Vector2(topRadius * 0.98, half - length * 0.06),
      new THREE.Vector2(topRadius * 0.88, half - length * 0.015),
      new THREE.Vector2(0.001, half),
    ];
  } else if (contour === 'thigh') {
    // Suprapatellar taper -> full quadricep/hamstring curve -> hip joint
    profile = [
      new THREE.Vector2(0.001, -half),
      new THREE.Vector2(bottomRadius * 0.9, -half + length * 0.04),
      new THREE.Vector2(bottomRadius * 1.05, -half + length * 0.16),
      new THREE.Vector2(midRadius * 1.04, -half + length * 0.38),
      new THREE.Vector2(midRadius * 1.16, -half + length * 0.62),
      new THREE.Vector2(topRadius * 1.1, half - length * 0.18),
      new THREE.Vector2(topRadius * 1.04, half - length * 0.06),
      new THREE.Vector2(topRadius * 0.88, half - length * 0.015),
      new THREE.Vector2(0.001, half),
    ];
  } else if (contour === 'calf') {
    // Slim Achilles ankle -> gastrocnemius calf belly -> knee insertion
    profile = [
      new THREE.Vector2(0.001, -half),
      new THREE.Vector2(bottomRadius * 0.9, -half + length * 0.04),
      new THREE.Vector2(bottomRadius * 1.0, -half + length * 0.16),
      new THREE.Vector2(bottomRadius * 1.14, -half + length * 0.32),
      new THREE.Vector2(midRadius * 1.14, -half + length * 0.56),
      new THREE.Vector2(midRadius * 1.08, -half + length * 0.72),
      new THREE.Vector2(topRadius * 1.04, half - length * 0.14),
      new THREE.Vector2(topRadius * 0.92, half - length * 0.03),
      new THREE.Vector2(0.001, half),
    ];
  } else {
    profile = [
      new THREE.Vector2(0.001, -half),
      new THREE.Vector2(bottomRadius * 0.88, -half + length * 0.04),
      new THREE.Vector2(bottomRadius, -half + length * 0.18),
      new THREE.Vector2(midRadius * 1.04, -half + length * 0.48),
      new THREE.Vector2(midRadius, -half + length * 0.68),
      new THREE.Vector2(topRadius, half - length * 0.14),
      new THREE.Vector2(topRadius * 0.88, half - length * 0.03),
      new THREE.Vector2(0.001, half),
    ];
  }
  return new THREE.LatheGeometry(profile, radialSegs);
}

function resolveTeamDefaults(palette: PlayerAvatarPalette): {
  teamStyle: 'blue' | 'red';
  hairStyle: AthleteHairStyle;
  hairColor: number;
  skinTone: number;
} {
  const teamStyle: 'blue' | 'red' =
    palette.teamStyle ?? ((palette.jerseyColor & 0xff) > ((palette.jerseyColor >> 16) & 0xff) ? 'blue' : 'red');

  const hairStyle: AthleteHairStyle =
    palette.hairStyle ?? (teamStyle === 'blue' ? 'short_headband' : 'ponytail');
  const hairColor = palette.hairColor ?? (teamStyle === 'blue' ? 0x1b2230 : 0x3b261d);
  const skinTone = palette.skinTone ?? (teamStyle === 'blue' ? 0xe5b288 : 0xdba479);

  return { teamStyle, hairStyle, hairColor, skinTone };
}

export function createProceduralCharacterRig(palette: PlayerAvatarPalette): PlayerAvatar {
  const root = new THREE.Group();
  root.name = 'athlete_root';
  const skeletonGroup = new THREE.Group();
  skeletonGroup.name = 'athlete_skeleton';
  root.add(skeletonGroup);

  const disposables: Array<{ dispose: () => void }> = [];
  const makeMat = (color: number, roughness: number, metalness: number) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    disposables.push(m);
    return m;
  };

  const defaults = resolveTeamDefaults(palette);
  const jerseyNumText =
    palette.jerseyNumber ??
    (palette.roleTag?.includes('A2')
      ? '02'
      : palette.roleTag?.includes('B1')
        ? '07'
        : palette.roleTag?.includes('B2')
          ? '09'
          : '01');

  const jerseyTex = createJerseyFabricTexture(palette.jerseyColor, palette.accentColor, jerseyNumText);
  if (jerseyTex) disposables.push(jerseyTex);
  // Remove legacy grip/string texture helpers now owned by ProRacketBuilder
  void createGripWrapTexture;
  void createIsometricStringTexture;
  void buildIsometricRacketHeadGeometry;

  // Calibrated Stylized-PBR materials + Pro-Tour Fresnel Rim Light (0.45–0.55, zero cartoon emissive)
  const rimTint = defaults.teamStyle === 'blue' ? 0xe0f2fe : 0xfff5eb;
  const skinMat = applyProTourRimLight(makeMat(defaults.skinTone, 0.56, 0.0), 0xfff7ed, 0.48, 2.7);
  const hairMat = applyProTourRimLight(makeMat(defaults.hairColor, 0.68, 0.04), rimTint, 0.46, 2.5);
  const headbandMat = makeMat(palette.accentColor, 0.82, 0.0);
  const jerseyMat = applyProTourRimLight(
    new THREE.MeshStandardMaterial({
      color: jerseyTex ? 0xffffff : palette.jerseyColor,
      roughness: 0.82,
      metalness: 0.0,
      ...(jerseyTex ? { map: jerseyTex } : {}),
    }),
    rimTint,
    0.52,
    2.5,
  );
  disposables.push(jerseyMat);
  const collarTrimMat = makeMat(palette.accentColor, 0.82, 0.0);
  const shortsMat = applyProTourRimLight(makeMat(palette.shortsColor, 0.84, 0.0), rimTint, 0.46, 2.6);
  const sockMat = makeMat(0xf1f5f9, 0.86, 0.0);
  const kneeBraceMat = makeMat(0x222730, 0.88, 0.0);
  const shoeUpperMat = applyProTourRimLight(makeMat(palette.accentColor, 0.52, 0.06), rimTint, 0.48, 2.6);
  const shoeCounterMat = makeMat(0xf8fafc, 0.56, 0.04);
  const shoeMidsoleMat = makeMat(0xf8fafc, 0.72, 0.0);
  const shoeOutsoleMat = makeMat(0xc89b63, 0.82, 0.0);
  const wristBandMat = makeMat(0xf1f5f9, 0.86, 0.0);

  // Pelvis -> Spine/Chest (Torso Twist) -> Neck & Head
  const pelvisGroup = new THREE.Group();
  pelvisGroup.name = 'athlete_pelvis';
  const torsoTwistGroup = new THREE.Group();
  torsoTwistGroup.name = 'athlete_torso_twist';
  const jerseyGroup = new THREE.Group();
  jerseyGroup.name = 'athlete_jersey';
  const shortsGroup = new THREE.Group();
  shortsGroup.name = 'athlete_shorts';
  const headGroup = new THREE.Group();
  headGroup.name = 'athlete_head';
  skeletonGroup.add(pelvisGroup);
  pelvisGroup.add(shortsGroup, torsoTwistGroup);
  torsoTwistGroup.add(jerseyGroup, headGroup);

  // Sculpted athletic hips & shorts pelvis contour
  const pelvisProfile = [
    new THREE.Vector2(0.01, -0.05),
    new THREE.Vector2(0.145, -0.02),
    new THREE.Vector2(0.155, 0.05),
    new THREE.Vector2(0.142, 0.10),
    new THREE.Vector2(0.01, 0.11),
  ];
  const pelvisGeo = new THREE.LatheGeometry(pelvisProfile, 20);
  pelvisGeo.scale(1.06, 1.0, 0.74);
  const hips = new THREE.Mesh(pelvisGeo, shortsMat);
  hips.castShadow = true;
  hips.receiveShadow = true;
  shortsGroup.add(hips);
  disposables.push(pelvisGeo);

  // Sculpted athletic V-tapered torso (7.5 head-to-body pro athlete, ~1.81 m standing height)
  const torsoProfile = [
    new THREE.Vector2(0.01, 0.02),
    new THREE.Vector2(0.144, 0.06),
    new THREE.Vector2(0.130, 0.17), // lean athletic waist taper
    new THREE.Vector2(0.162, 0.30), // lower lats & obliques
    new THREE.Vector2(0.188, 0.41), // ribcage & pec sweep
    new THREE.Vector2(0.214, 0.49), // broad inverted-triangle shoulders/chest
    new THREE.Vector2(0.186, 0.56), // upper traps
    new THREE.Vector2(0.072, 0.605), // collar opening
    new THREE.Vector2(0.01, 0.615),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 26);
  torsoGeo.scale(1.08, 1.0, 0.67);
  const torso = new THREE.Mesh(torsoGeo, jerseyMat);
  torso.castShadow = true;
  torso.receiveShadow = true;
  jerseyGroup.add(torso);
  disposables.push(torsoGeo);

  // V-neck collar rib trim
  const collarGeo = new THREE.TorusGeometry(0.074, 0.013, 10, 22);
  collarGeo.rotateX(Math.PI / 2 - 0.12);
  const collar = new THREE.Mesh(collarGeo, collarTrimMat);
  collar.position.set(0, 0.598, 0.008);
  jerseyGroup.add(collar);
  disposables.push(collarGeo);

  // Smooth shoulder deltoid cap transition sleeves
  const sleeveGeo = buildAnatomicalLimbGeometry(0.072, 0.066, 0.056, 0.15, 18, 'upper_arm');
  for (const sSign of [-1, 1] as const) {
    const sleeve = new THREE.Mesh(sleeveGeo, jerseyMat);
    sleeve.position.set(sSign * 0.228, 0.502, 0);
    sleeve.rotation.z = sSign * 0.46;
    sleeve.castShadow = true;
    jerseyGroup.add(sleeve);
  }
  disposables.push(sleeveGeo);

  // Crisp back jersey number
  if (typeof document !== 'undefined') {
    const numCanvas = document.createElement('canvas');
    numCanvas.width = 128;
    numCanvas.height = 128;
    const nctx = numCanvas.getContext('2d');
    if (nctx) {
      nctx.clearRect(0, 0, 128, 128);
      nctx.fillStyle = '#f8fafc';
      nctx.font = 'bold 74px "Segoe UI", system-ui, sans-serif';
      nctx.textAlign = 'center';
      nctx.textBaseline = 'middle';
      nctx.fillText(jerseyNumText, 64, 64);
      const numTex = new THREE.CanvasTexture(numCanvas);
      numTex.colorSpace = THREE.SRGBColorSpace;
      const numGeo = new THREE.PlaneGeometry(0.16, 0.16);
      const numMat = new THREE.MeshBasicMaterial({
        map: numTex,
        transparent: true,
        depthWrite: false,
      });
      const numMesh = new THREE.Mesh(numGeo, numMat);
      numMesh.position.set(0, 0.34, -0.125);
      numMesh.rotation.y = Math.PI;
      jerseyGroup.add(numMesh);
      disposables.push(numTex, numGeo, numMat);
    }
  }

  // Tapered anatomical neck & sculpted pro-athlete head (head ~0.238 m, top of hair ~1.81 m, ratio ~1/7.55)
  const neckGeo = buildAnatomicalLimbGeometry(0.048, 0.051, 0.063, 0.118, 16);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.set(0, 0.65, 0.006);
  neck.castShadow = true;
  torsoTwistGroup.add(neck);
  disposables.push(neckGeo);

  headGroup.position.set(0, 0.788, 0.014);
  const headProfile = [
    new THREE.Vector2(0.001, -0.118), // chin
    new THREE.Vector2(0.05, -0.102), // jaw
    new THREE.Vector2(0.086, -0.048), // cheekbones
    new THREE.Vector2(0.098, 0.016), // temples
    new THREE.Vector2(0.091, 0.078), // forehead
    new THREE.Vector2(0.054, 0.112), // crown
    new THREE.Vector2(0.001, 0.12),
  ];
  const headGeo = new THREE.LatheGeometry(headProfile, 22);
  headGeo.scale(0.92, 1.0, 1.03);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.castShadow = true;
  headGroup.add(head);
  disposables.push(headGeo);

  // Subtle nose ridge & ears for realistic human silhouette
  const noseGeo = new THREE.CapsuleGeometry(0.011, 0.028, 4, 8);
  const nose = new THREE.Mesh(noseGeo, skinMat);
  nose.position.set(0, -0.01, 0.101);
  nose.rotation.x = -0.22;
  headGroup.add(nose);
  const earGeo = new THREE.SphereGeometry(0.018, 10, 8);
  earGeo.scale(0.45, 1.15, 0.7);
  for (const eSign of [-1, 1] as const) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(eSign * 0.092, -0.01, -0.008);
    headGroup.add(ear);
  }
  disposables.push(noseGeo, earGeo);

  // Team-differentiated layered natural hair group (zero boxy geometry)
  const hairGroup = new THREE.Group();
  hairGroup.name = 'athlete_hair';
  headGroup.add(hairGroup);

  const hairCrownGeo = new THREE.SphereGeometry(0.106, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
  hairCrownGeo.scale(0.96, 1.02, 1.08);
  const hairCrown = new THREE.Mesh(hairCrownGeo, hairMat);
  hairCrown.position.set(0, 0.016, -0.008);
  hairCrown.castShadow = true;
  hairGroup.add(hairCrown);
  disposables.push(hairCrownGeo);

  const hairNapeGeo = new THREE.SphereGeometry(0.088, 16, 12);
  hairNapeGeo.scale(0.96, 0.92, 0.72);
  const hairNape = new THREE.Mesh(hairNapeGeo, hairMat);
  hairNape.position.set(0, 0.0, -0.056);
  hairGroup.add(hairNape);
  disposables.push(hairNapeGeo);

  if (defaults.hairStyle === 'short_headband') {
    const headbandGeo = new THREE.TorusGeometry(0.102, 0.014, 10, 24);
    headbandGeo.rotateX(Math.PI / 2 - 0.14);
    const headband = new THREE.Mesh(headbandGeo, headbandMat);
    headband.position.set(0, 0.044, -0.002);
    hairGroup.add(headband);
    disposables.push(headbandGeo);

    // Textured forward athletic fringe
    const fringeGeo = new THREE.SphereGeometry(0.072, 14, 10);
    fringeGeo.scale(1.18, 0.42, 0.65);
    const fringe = new THREE.Mesh(fringeGeo, hairMat);
    fringe.position.set(0, 0.082, 0.045);
    fringe.rotation.x = 0.25;
    hairGroup.add(fringe);
    disposables.push(fringeGeo);
  } else if (defaults.hairStyle === 'ponytail') {
    const tieGeo = new THREE.TorusGeometry(0.024, 0.008, 8, 16);
    const tie = new THREE.Mesh(tieGeo, headbandMat);
    tie.position.set(0, 0.025, -0.118);
    hairGroup.add(tie);
    const tailGeo = buildAnatomicalLimbGeometry(0.024, 0.032, 0.01, 0.17, 12);
    const tail = new THREE.Mesh(tailGeo, hairMat);
    tail.position.set(0, -0.045, -0.138);
    tail.rotation.x = 0.28;
    tail.castShadow = true;
    hairGroup.add(tail);
    disposables.push(tieGeo, tailGeo);
  } else if (defaults.hairStyle === 'swept_back') {
    const crestGeo = new THREE.CapsuleGeometry(0.046, 0.085, 6, 12);
    crestGeo.rotateX(Math.PI / 2 - 0.18);
    const crest = new THREE.Mesh(crestGeo, hairMat);
    crest.position.set(0, 0.095, 0.018);
    hairGroup.add(crest);
    disposables.push(crestGeo);
  } else if (defaults.hairStyle === 'short_natural') {
    // Natural short black athletic hair (soft temple tapers + textured top crop, zero headband)
    const topLayerGeo = new THREE.SphereGeometry(0.088, 18, 14);
    topLayerGeo.scale(1.01, 0.54, 1.07);
    const topLayer = new THREE.Mesh(topLayerGeo, hairMat);
    topLayer.position.set(0, 0.078, 0.008);
    hairGroup.add(topLayer);

    const templeGeo = new THREE.CapsuleGeometry(0.022, 0.042, 4, 8);
    for (const tSign of [-1, 1] as const) {
      const temple = new THREE.Mesh(templeGeo, hairMat);
      temple.position.set(tSign * 0.088, 0.024, 0.012);
      temple.rotation.z = tSign * -0.14;
      hairGroup.add(temple);
    }

    const frontTextGeo = new THREE.SphereGeometry(0.068, 14, 10);
    frontTextGeo.scale(1.16, 0.36, 0.62);
    const frontText = new THREE.Mesh(frontTextGeo, hairMat);
    frontText.position.set(0, 0.084, 0.046);
    frontText.rotation.x = 0.28;
    hairGroup.add(frontText);
    disposables.push(topLayerGeo, templeGeo, frontTextGeo);
  } else {
    const topCropGeo = new THREE.SphereGeometry(0.084, 16, 12);
    topCropGeo.scale(1.04, 0.56, 1.05);
    const topCrop = new THREE.Mesh(topCropGeo, hairMat);
    topCrop.position.set(0, 0.086, 0.01);
    hairGroup.add(topCrop);
    disposables.push(topCropGeo);
  }

  // Sculpted 2-bone legs (Shorts cuff + Quadricep -> Knee joint -> Calf -> Crew sock -> Ankle -> Court shoe)
  const thighMeshLen = RIG_CONSTANTS.THIGH_LEN;
  const shinMeshLen = RIG_CONSTANTS.SHIN_LEN;
  const thighSkinGeo = buildAnatomicalLimbGeometry(0.075, 0.068, 0.052, thighMeshLen, 18, 'thigh');
  const thighShortsGeo = buildAnatomicalLimbGeometry(0.084, 0.08, 0.074, thighMeshLen * 0.52, 18, 'thigh');
  const kneeJointGeo = new THREE.SphereGeometry(0.05, 16, 12);
  const shinSkinGeo = buildAnatomicalLimbGeometry(0.05, 0.057, 0.037, shinMeshLen, 18, 'calf');
  const sockGeo = buildAnatomicalLimbGeometry(0.046, 0.042, 0.039, shinMeshLen * 0.34, 16);
  const ankleJointGeo = new THREE.SphereGeometry(0.038, 12, 10);
  const kneeBraceGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.047, -0.095),
      new THREE.Vector2(0.053, -0.05),
      new THREE.Vector2(0.056, 0),
      new THREE.Vector2(0.058, 0.055),
      new THREE.Vector2(0.054, 0.095),
    ],
    18,
  );
  disposables.push(
    thighSkinGeo,
    thighShortsGeo,
    kneeJointGeo,
    shinSkinGeo,
    sockGeo,
    ankleJointGeo,
    kneeBraceGeo,
  );

  // Contoured badminton shoe geometries
  const shoeUpperGeo = new THREE.CapsuleGeometry(0.048, 0.128, 6, 12);
  shoeUpperGeo.rotateX(Math.PI / 2);
  shoeUpperGeo.scale(1.08, 0.62, 1.0);
  const shoeHeelGeo = new THREE.CylinderGeometry(0.046, 0.05, 0.048, 14);
  const shoeMidsoleGeo = new THREE.CapsuleGeometry(0.051, 0.136, 6, 12);
  shoeMidsoleGeo.rotateX(Math.PI / 2);
  shoeMidsoleGeo.scale(1.1, 0.32, 1.0);
  const shoeOutsoleGeo = new THREE.CapsuleGeometry(0.052, 0.138, 6, 12);
  shoeOutsoleGeo.rotateX(Math.PI / 2);
  shoeOutsoleGeo.scale(1.11, 0.16, 1.0);
  disposables.push(shoeUpperGeo, shoeHeelGeo, shoeMidsoleGeo, shoeOutsoleGeo);

  const makeLegAssembly = (name: string) => {
    const legGroup = new THREE.Group();
    legGroup.name = name;
    const thighRig = new THREE.Group();
    const thighSkin = new THREE.Mesh(thighSkinGeo, skinMat);
    thighSkin.castShadow = true;
    const thighShort = new THREE.Mesh(thighShortsGeo, shortsMat);
    thighShort.position.y = thighMeshLen * 0.24;
    thighShort.castShadow = true;
    thighRig.add(thighSkin, thighShort);

    const kneeMesh = new THREE.Mesh(kneeJointGeo, skinMat);
    kneeMesh.castShadow = true;

    const shinRig = new THREE.Group();
    const shinSkin = new THREE.Mesh(shinSkinGeo, skinMat);
    shinSkin.castShadow = true;
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.y = -shinMeshLen * 0.32;
    shinRig.add(shinSkin, sock);

    const ankleMesh = new THREE.Mesh(ankleJointGeo, sockMat);

    legGroup.add(thighRig, kneeMesh, shinRig, ankleMesh);
    skeletonGroup.add(legGroup);
    return { legGroup, thighRig, kneeMesh, shinRig, ankleMesh };
  };

  const makeShoeGroup = (name: string) => {
    const g = new THREE.Group();
    g.name = name;
    const upper = new THREE.Mesh(shoeUpperGeo, shoeUpperMat);
    upper.position.set(0, 0.004, 0.015);
    upper.castShadow = true;
    const heel = new THREE.Mesh(shoeHeelGeo, shoeCounterMat);
    heel.position.set(0, 0.012, -0.056);
    heel.castShadow = true;
    const midsole = new THREE.Mesh(shoeMidsoleGeo, shoeMidsoleMat);
    midsole.position.set(0, -0.02, 0.014);
    const outsole = new THREE.Mesh(shoeOutsoleGeo, shoeOutsoleMat);
    outsole.position.set(0, -0.032, 0.014);
    g.add(upper, heel, midsole, outsole);
    skeletonGroup.add(g);
    return g;
  };

  const leftLeg = makeLegAssembly('athlete_left_leg');
  const rightLeg = makeLegAssembly('athlete_right_leg');
  const leftKneeBrace = new THREE.Mesh(kneeBraceGeo, kneeBraceMat);
  leftKneeBrace.name = 'athlete_left_knee_brace';
  leftKneeBrace.castShadow = true;
  leftKneeBrace.visible = palette.hasLeftKneeBrace ?? defaults.teamStyle === 'red';
  leftLeg.kneeMesh.add(leftKneeBrace);
  const leftShoe = makeShoeGroup('athlete_left_shoe');
  const rightShoe = makeShoeGroup('athlete_right_shoe');

  // Sculpted upper arms, smooth elbows, tapered forearms, wrists/hands (both left & right 2-bone articulated!)
  const upperArmLen = RIG_CONSTANTS.UPPER_ARM_LEN;
  const forearmLen = RIG_CONSTANTS.FOREARM_LEN;
  const upperArmGeo = buildAnatomicalLimbGeometry(0.054, 0.05, 0.04, upperArmLen, 16, 'upper_arm');
  const elbowGeo = new THREE.SphereGeometry(0.038, 12, 10);
  const forearmGeo = buildAnatomicalLimbGeometry(0.042, 0.04, 0.028, forearmLen, 16, 'forearm');
  const handGeo = new THREE.SphereGeometry(0.034, 12, 10);
  handGeo.scale(0.82, 1.15, 0.65);
  const wristBandGeo = new THREE.CylinderGeometry(0.033, 0.032, 0.054, 14);
  disposables.push(upperArmGeo, elbowGeo, forearmGeo, handGeo, wristBandGeo);

  const makeArmAssembly = (name: string, withWristband: boolean) => {
    const armGroup = new THREE.Group();
    armGroup.name = name;
    const upper = new THREE.Mesh(upperArmGeo, skinMat);
    upper.castShadow = true;
    const elbow = new THREE.Mesh(elbowGeo, skinMat);
    elbow.castShadow = true;
    const forearm = new THREE.Mesh(forearmGeo, skinMat);
    forearm.castShadow = true;
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.castShadow = true;
    armGroup.add(upper, elbow, forearm, hand);
    if (withWristband) {
      const wb = new THREE.Mesh(wristBandGeo, wristBandMat);
      wb.position.y = -forearmLen * 0.36;
      forearm.add(wb);
    }
    skeletonGroup.add(armGroup);
    return { armGroup, upper, elbow, forearm, hand };
  };

  const rightArm = makeArmAssembly('athlete_right_arm', true);
  const leftArm = makeArmAssembly('athlete_left_arm', false);

  // Authentic Pro-Tour badminton racket from ProRacketBuilder (swappable at runtime)
  const racketWristPivot = new THREE.Group();
  racketWristPivot.name = 'athlete_racket';
  const racketGroup = new THREE.Group();
  racketGroup.rotation.x = Math.PI * 0.42;
  racketGroup.position.y = -0.025;

  let activeRacketId: RacketModelId = palette.racketModelId ?? loadEquippedRacketId();
  let activeRacketBuild: ProRacketBuildResult = buildProRacketMesh(activeRacketId, {
    detail: 'full',
    castShadow: true,
  });
  racketGroup.add(activeRacketBuild.group);
  racketWristPivot.add(racketGroup);
  skeletonGroup.add(racketWristPivot);

  // Soft elliptical ambient-occlusion contact shadow grounded at y = 0.004 (ZERO wireframe foot ring)
  const contactShadowTex = createContactShadowTexture();
  if (contactShadowTex) disposables.push(contactShadowTex);
  const contactShadowGeo = new THREE.PlaneGeometry(0.92, 0.72);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    color: 0x05080f,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    ...(contactShadowTex ? { map: contactShadowTex } : {}),
  });
  const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadow.name = 'athlete_contact_shadow';
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.004;
  root.add(contactShadow);
  disposables.push(contactShadowGeo, contactShadowMat);

  // Overhead team & server/receiver badge
  let badgeCanvas: HTMLCanvasElement | null = null;
  let badgeTexture: THREE.CanvasTexture | null = null;
  let badgeSpriteRef: THREE.Sprite | null = null;
  let lastBadgeKey = '';
  const teamHex = resolveColorHex(palette.accentColor);
  if (typeof document !== 'undefined' && palette.roleTag) {
    badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 256;
    badgeCanvas.height = 56;
    drawBadgeTexture(badgeCanvas, palette.roleTag, teamHex, 'none');
    badgeTexture = new THREE.CanvasTexture(badgeCanvas);
    const spriteMat = new THREE.SpriteMaterial({ map: badgeTexture, transparent: true, depthTest: false });
    const badgeSprite = new THREE.Sprite(spriteMat);
    badgeSprite.position.set(0, 2.04, 0);
    badgeSprite.scale.set(1.08, 0.23, 1);
    badgeSpriteRef = badgeSprite;
    root.add(badgeSprite);
    disposables.push(badgeTexture, spriteMat);
  }

  let stridePhase = 0;
  let breathPhase = 0;
  let wasAirborne = false;
  let landingCompress = 0;
  let prevVx = 0;
  let prevVz = 0;
  let smoothedBankRoll = 0;
  let smoothedAccelPitch = 0;
  let smoothedTorsoYaw = 0;
  let smoothedTorsoPitch = 0.1;
  let smoothedPronationRoll = 0;
  let firstPersonHidden = false;
  let badgeAllowed = true;
  let glbSkin: GlbAthleteSkinInstance | null = null;
  let useGlbSkin = false;
  let lastDiag: AvatarDiagnostics = {
    heightM: 1.81,
    headHeightM: 0.238,
    headToBodyRatio: 0.238 / 1.81,
    contactShadowOpacity: 0.46,
    contactShadowScale: 1.0,
    torsoPitch: 0.1,
    torsoYaw: 0,
    torsoRoll: 0,
    pronationRoll: 0,
    meshCount: 0,
  };
  let meshCountCached = 0;
  const recountMeshes = () => {
    meshCountCached = 0;
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshCountCached += 1;
      }
    });
    lastDiag.meshCount = meshCountCached;
  };
  recountMeshes();

  const shouldShowLeftKneeBrace = palette.hasLeftKneeBrace ?? defaults.teamStyle === 'red';

  const applyFirstPersonVisibility = () => {
    const showRoot = !firstPersonHidden;
    const showGlb = showRoot && Boolean(glbSkin && useGlbSkin);
    const showProc = showRoot && !showGlb;

    root.visible = showRoot;
    root.traverse((obj) => {
      if (obj === root) return;
      if (obj === contactShadow) {
        obj.visible = showRoot;
        return;
      }
      if (obj === badgeSpriteRef) {
        obj.visible = showRoot && badgeAllowed;
        return;
      }
      if (obj === leftKneeBrace) {
        obj.visible = showProc && shouldShowLeftKneeBrace;
        return;
      }
      obj.visible = showProc;
    });
    if (glbSkin) {
      glbSkin.setVisible(showGlb);
    }
  };

  return {
    root,
    setFirstPersonVisibility(enabled: boolean) {
      firstPersonHidden = enabled;
      applyFirstPersonVisibility();
    },
    setBadgeVisible(visible: boolean) {
      badgeAllowed = visible;
      if (badgeSpriteRef) {
        badgeSpriteRef.visible = visible && !firstPersonHidden;
      }
    },
    attachGlbTemplate(templateRoot: THREE.Object3D | null): boolean {
      if (glbSkin) {
        root.remove(glbSkin.root);
        glbSkin.dispose();
        glbSkin = null;
      }
      if (!templateRoot) {
        applyFirstPersonVisibility();
        recountMeshes();
        return false;
      }
      glbSkin = createGlbAthleteSkin(templateRoot, {
        teamStyle: defaults.teamStyle,
        racketModelId: activeRacketId,
      });
      root.add(glbSkin.root);
      applyFirstPersonVisibility();
      recountMeshes();
      return true;
    },
    setUseGlbSkin(enabled: boolean) {
      useGlbSkin = enabled;
      applyFirstPersonVisibility();
    },
    isUsingGlbSkin(): boolean {
      return Boolean(glbSkin && useGlbSkin);
    },
    getGlbSkin(): GlbAthleteSkinInstance | null {
      return glbSkin;
    },
    setRacketModel(racketId: RacketModelId) {
      if (racketId === activeRacketId && !root.userData.activeArcadeWeaponId) {
        return;
      }
      activeRacketId = racketId;
      root.userData.activeArcadeWeaponId = null;
      racketGroup.remove(activeRacketBuild.group);
      activeRacketBuild.dispose();
      activeRacketBuild = buildProRacketMesh(racketId, {
        detail: 'full',
        castShadow: true,
      });
      racketGroup.add(activeRacketBuild.group);
      glbSkin?.setRacketModel(racketId);
      if (firstPersonHidden || useGlbSkin) {
        applyFirstPersonVisibility();
      }
      recountMeshes();
    },
    setArcadeWeapon(weaponId: ArcadeWeaponId | null) {
      if ((root.userData.activeArcadeWeaponId ?? null) === weaponId) {
        return;
      }
      root.userData.activeArcadeWeaponId = weaponId;
      racketGroup.remove(activeRacketBuild.group);
      activeRacketBuild.dispose();
      activeRacketBuild = weaponId
        ? buildArcadeWeaponMesh(weaponId, { detail: 'full', castShadow: true })
        : buildProRacketMesh(activeRacketId, { detail: 'full', castShadow: true });
      racketGroup.add(activeRacketBuild.group);
      if (firstPersonHidden || useGlbSkin) {
        applyFirstPersonVisibility();
      }
      recountMeshes();
    },
    setRimLightEnabled(enabled: boolean) {
      // Tune realistic matte PBR vs stylized Arcade PBR alongside Fresnel Rim Light
      skinMat.roughness = enabled ? 0.56 : 0.74;
      skinMat.metalness = 0.0;
      hairMat.roughness = enabled ? 0.68 : 0.78;
      jerseyMat.roughness = enabled ? 0.82 : 0.9;
      jerseyMat.metalness = 0.0;
      shortsMat.roughness = enabled ? 0.84 : 0.9;
      shortsMat.metalness = 0.0;
      shoeUpperMat.roughness = enabled ? 0.52 : 0.64;

      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (std && std.userData?.rimLight && std.userData?.rimIntensityUniform) {
            std.userData.rimLight.enabled = enabled;
            const nextVal = enabled ? (std.userData.rimLight.baseIntensity ?? 0.5) : 0;
            std.userData.rimLight.intensity = nextVal;
            (std.userData.rimIntensityUniform as { value: number }).value = nextVal;
          }
        }
      });
    },
    isHeadAndTorsoVisible() {
      return root.visible && headGroup.visible && jerseyGroup.visible;
    },
    triggerStringFlash(isSweetSpot = false) {
      activeRacketBuild.setStringFlash(isSweetSpot ? 1.0 : 0.4);
    },
    getDiagnostics() {
      return { ...lastDiag };
    },
    update(player: PlayerState, deltaSec: number, context?: AvatarUpdateContext) {
      const safeDt = Number.isFinite(deltaSec) ? Math.max(0, Math.min(0.1, deltaSec)) : 1 / 60;
      root.position.set(player.position.x, player.position.y, player.position.z);
      root.rotation.y = player.side === -1 ? 0 : Math.PI;
      breathPhase += safeDt * 2.2;

      // Ground elliptical contact shadow dynamically shrinks & fades with jump elevation (zero foot ring)
      const airHeight = Math.max(0, player.position.y);
      const shadowFade = clamp(1 - airHeight * 0.65, 0.12, 1);
      const shadowScale = clamp(1 - airHeight * 0.38, 0.42, 1.0);
      contactShadow.position.y = 0.004 - player.position.y;
      contactShadow.scale.set(
        player.action === 'dive' ? 1.45 : shadowScale,
        player.action === 'dive' ? 1.15 : shadowScale,
        1,
      );
      contactShadowMat.opacity = 0.46 * shadowFade;

      const roleBadge = context?.roleBadge ?? 'none';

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
      landingCompress = Math.max(0, landingCompress - safeDt * 4.2);

      const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
      const invDt = safeDt > 1e-4 ? 1 / safeDt : 0;
      const ax = (player.velocity.x - prevVx) * invDt;
      const az = (player.velocity.z - prevVz) * invDt;
      prevVx = player.velocity.x;
      prevVz = player.velocity.z;

      const sideSign = player.side === -1 ? 1 : -1;
      const targetBankRoll = clamp((-ax * 0.011 - player.velocity.x * 0.018) * sideSign, -0.2, 0.2);
      const targetAccelPitch = clamp((az * 0.008 + player.velocity.z * 0.016) * sideSign, -0.14, 0.16);
      const leanRate = Math.min(1, safeDt * 11);
      smoothedBankRoll += (targetBankRoll - smoothedBankRoll) * leanRate;
      smoothedAccelPitch += (targetAccelPitch - smoothedAccelPitch) * leanRate;

      // Velocity-matched footwork cadence (eliminates sliding)
      const strideLen = Math.min(0.36, Math.max(0.12, horizSpeed * 0.068));
      if (horizSpeed > 0.18 && !player.isAirborne) {
        const stepFreq = (horizSpeed / strideLen) * Math.PI * 0.52;
        stridePhase += stepFreq * safeDt;
      } else {
        stridePhase *= Math.exp(-safeDt * 8);
      }

      const idleBreathCompress =
        horizSpeed < 0.3 && !player.isAirborne
          ? (Math.sin(breathPhase) * 0.5 + 0.5) * 0.14 + 0.06
          : 0;

      // 1. Foot IK evaluation
      const footSample = evaluateFootIKGroundContact(
        player,
        stridePhase,
        Math.min(1, landingCompress + idleBreathCompress),
      );
      const hipY = footSample.hipY;

      let targetTorsoPitch = 0.09 + smoothedAccelPitch + landingCompress * 0.2;
      let targetTorsoYaw = 0;
      let pelvisYaw = 0;
      let pronationRoll = 0;

      if (player.action === 'dive') {
        targetTorsoPitch = 1.08;
      } else if (player.action === 'lunge') {
        targetTorsoPitch = 0.44;
        targetTorsoYaw = 0.34;
        pelvisYaw = 0.16;
      } else if (player.splitStepBoostRemaining > 0) {
        targetTorsoPitch = 0.21;
      }

      // 5-Stage Pro-Tour Jump Smash Kinetic Chain:
      // 1. Coil crouch (35–45 deg) -> 2. Airborne back-arch (non-racket hand points to shuttle)
      // 3. 65–80 ms explosive hip-first whip & abdominal crunch -> 4. Follow-through -> 5. Elastic landing cushion
      if (player.isHoldingSwing) {
        const coil = Math.min(1, player.holdChargeTime / 0.25);
        targetTorsoYaw =
          context?.holdShotCategory === 'TRANSITION_NET' ? -0.34 * coil : -0.7 * coil;
        pelvisYaw = targetTorsoYaw * 0.48;
        if (context?.holdShotCategory === 'ATTACK') {
          targetTorsoPitch = player.isAirborne ? -0.32 * coil : -0.14 * coil;
        }
        pronationRoll = 0.48 * coil;
      } else if (player.swingTimer > 0) {
        const swingProg = clamp(1 - player.swingTimer / 0.22, 0, 1);
        const isNet = context?.lastShotCategory && NET_SHOT_CATEGORIES.has(context.lastShotCategory);
        const twistSpan = isNet ? 0.52 : 1.18;

        // Stage 2 (0..0.22) back-arch -> Stage 3 (0.22..0.56, ~75 ms) explosive whip -> Stage 4 (0.56..1.0) follow-through
        let whipProg: number;
        if (swingProg <= 0.22) {
          whipProg = (swingProg / 0.22) * 0.14;
        } else if (swingProg <= 0.56) {
          const u = (swingProg - 0.22) / 0.34;
          whipProg = 0.14 + Math.pow(u, 1.85) * 0.68;
        } else {
          whipProg = 0.82 + ((swingProg - 0.56) / 0.44) * 0.18;
        }
        targetTorsoYaw = -twistSpan * 0.54 + whipProg * twistSpan;
        pelvisYaw = targetTorsoYaw * 0.46;

        if (!isNet) {
          const archAngle = player.isAirborne ? -0.24 : -0.12;
          const crunchAngle = player.isAirborne ? 0.26 : 0.22;
          if (swingProg <= 0.22) {
            targetTorsoPitch = archAngle;
          } else if (swingProg <= 0.56) {
            targetTorsoPitch = lerp(archAngle, crunchAngle, (swingProg - 0.22) / 0.34);
          } else {
            targetTorsoPitch = lerp(crunchAngle, 0.14, (swingProg - 0.56) / 0.44);
          }
        }
        pronationRoll =
          swingProg <= 0.56
            ? lerp(0.48, -0.62, Math.max(0, (swingProg - 0.18) / 0.38))
            : lerp(-0.62, -0.74, (swingProg - 0.56) / 0.44);
      }

      const torsoBlend = player.swingTimer > 0 ? Math.min(1, safeDt * 28) : Math.min(1, safeDt * 14);
      smoothedTorsoYaw += (targetTorsoYaw - smoothedTorsoYaw) * torsoBlend;
      smoothedTorsoPitch += (targetTorsoPitch - smoothedTorsoPitch) * torsoBlend;
      smoothedPronationRoll += (pronationRoll - smoothedPronationRoll) * torsoBlend;

      pelvisGroup.position.set(0, hipY, 0);
      pelvisGroup.rotation.y = pelvisYaw;
      const localTorsoYaw = smoothedTorsoYaw - pelvisYaw;
      torsoTwistGroup.rotation.set(smoothedTorsoPitch, localTorsoYaw, smoothedBankRoll);

      // Head tracks shuttle smoothly without unnatural snapping
      if (context?.shuttlePos) {
        const lx = (context.shuttlePos.x - player.position.x) * sideSign;
        const ly = context.shuttlePos.y - (player.position.y + hipY + 0.72);
        const lz = Math.max(0.45, (context.shuttlePos.z - player.position.z) * sideSign);
        const desiredHeadYaw = clamp(Math.atan2(lx, lz) - smoothedTorsoYaw, -0.52, 0.52);
        const desiredHeadPitch = clamp(-Math.atan2(ly, Math.hypot(lx, lz)) * 0.68, -0.55, 0.24);
        headGroup.rotation.set(desiredHeadPitch, desiredHeadYaw, 0);
      } else {
        headGroup.rotation.set(-0.04, -localTorsoYaw * 0.45, 0);
      }

      const leftHipRoot: Vec3 = { x: 0.11, y: hipY - 0.04, z: 0 };
      const rightHipRoot: Vec3 = { x: -0.11, y: hipY - 0.04, z: 0 };

      placeSegment(leftLeg.thighRig, footSample.ikLeft.midPos, leftHipRoot, thighMeshLen);
      leftLeg.kneeMesh.position.set(
        footSample.ikLeft.midPos.x,
        footSample.ikLeft.midPos.y,
        footSample.ikLeft.midPos.z,
      );
      placeSegment(leftLeg.shinRig, footSample.ikLeft.endPos, footSample.ikLeft.midPos, shinMeshLen);
      leftLeg.ankleMesh.position.set(
        footSample.ikLeft.endPos.x,
        footSample.ikLeft.endPos.y,
        footSample.ikLeft.endPos.z,
      );
      leftShoe.position.set(
        footSample.ikLeft.endPos.x,
        footSample.ikLeft.endPos.y,
        footSample.ikLeft.endPos.z + 0.04,
      );
      leftShoe.rotation.set(footSample.leftPitchRad, 0.06, 0);

      placeSegment(rightLeg.thighRig, footSample.ikRight.midPos, rightHipRoot, thighMeshLen);
      rightLeg.kneeMesh.position.set(
        footSample.ikRight.midPos.x,
        footSample.ikRight.midPos.y,
        footSample.ikRight.midPos.z,
      );
      placeSegment(rightLeg.shinRig, footSample.ikRight.endPos, footSample.ikRight.midPos, shinMeshLen);
      rightLeg.ankleMesh.position.set(
        footSample.ikRight.endPos.x,
        footSample.ikRight.endPos.y,
        footSample.ikRight.endPos.z,
      );
      rightShoe.position.set(
        footSample.ikRight.endPos.x,
        footSample.ikRight.endPos.y,
        footSample.ikRight.endPos.z + 0.04,
      );
      rightShoe.rotation.set(
        footSample.rightPitchRad,
        player.action === 'lunge' ? -0.18 : -0.06,
        0,
      );

      // 2. Kinetic-Chain Arm IK (both hitting arm & non-racket balance arm)
      const cosY = Math.cos(smoothedTorsoYaw);
      const sinY = Math.sin(smoothedTorsoYaw);
      const shoulderPitchShiftZ = Math.sin(smoothedTorsoPitch) * 0.48;
      const shoulderPitchScaleY = Math.cos(smoothedTorsoPitch) * 0.48;

      const rightShoulderLocalX = -0.22;
      const rightShoulderWorld: Vec3 = {
        x: rightShoulderLocalX * cosY,
        y: hipY + shoulderPitchScaleY,
        z: -rightShoulderLocalX * sinY + shoulderPitchShiftZ,
      };

      const leftShoulderLocalX = 0.22;
      const leftShoulderWorld: Vec3 = {
        x: leftShoulderLocalX * cosY,
        y: hipY + shoulderPitchScaleY,
        z: -leftShoulderLocalX * sinY + shoulderPitchShiftZ,
      };

      // Compact chest-front ready stance (bent elbows, zero starfish outstretched arms)
      let wristTarget: Vec3 = {
        x: -0.14,
        y: hipY + 0.36 + Math.sin(breathPhase) * 0.01,
        z: 0.34,
      };
      let racketPitch = Math.PI * 0.34;
      let racketYaw = 0.06;

      if (player.swingTimer > 0) {
        const p = clamp(1 - player.swingTimer / 0.22, 0, 1);
        const shotCat = context?.lastShotCategory;
        const isNetShot = shotCat !== undefined && NET_SHOT_CATEGORIES.has(shotCat);
        const isClearLift = shotCat !== undefined && CLEAR_LIFT_CATEGORIES.has(shotCat);

        let contactWrist: Vec3 = { x: -0.24, y: hipY + 0.72, z: 0.24 };
        if (context?.shuttlePos) {
          const sSign = player.side === -1 ? 1 : -1;
          const lx = (context.shuttlePos.x - player.position.x) * sSign;
          const ly = context.shuttlePos.y - player.position.y;
          const lz = (context.shuttlePos.z - player.position.z) * sSign;
          contactWrist = {
            x: clamp(lx * 0.65 - 0.12, -0.52, 0.26),
            y: clamp(ly * 0.78 + 0.1, hipY - 0.14, hipY + 0.9),
            z: clamp(lz * 0.65 + 0.08, -0.16, 0.48),
          };
        }

        if (p <= 0.34) {
          const rawT = p / 0.34;
          const tTrack = 1 - Math.pow(1 - rawT, 3);
          const startPose: Vec3 = { x: -0.38, y: hipY + 0.66, z: -0.24 };
          wristTarget = Vec3Math.lerp(startPose, contactWrist, tTrack);
          racketPitch = isNetShot ? 0.64 : lerp(-0.42, 0.48, tTrack);
          racketYaw = lerp(-0.36, 0.08, tTrack);
        } else {
          const tFollow = (p - 0.34) / 0.66;
          if (isNetShot) {
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: -0.12, y: hipY + 0.28, z: 0.38 },
              tFollow,
            );
            racketPitch = 0.64 + tFollow * 0.42;
            racketYaw = 0.14;
          } else if (isClearLift) {
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: 0.22, y: hipY + 0.74, z: 0.24 },
              tFollow,
            );
            racketPitch = 0.46 + tFollow * 0.88;
            racketYaw = tFollow * 0.46;
          } else {
            // Pronation whip across body to left-front follow-through
            wristTarget = Vec3Math.lerp(
              contactWrist,
              { x: 0.28, y: hipY + 0.18, z: 0.26 },
              tFollow,
            );
            racketPitch = 0.54 + tFollow * 1.72;
            racketYaw = -0.14 + tFollow * 0.58;
          }
        }
      } else if (player.isHoldingSwing) {
        const coil = Math.min(1, player.holdChargeTime / 0.25);
        if (context?.holdShotCategory === 'TRANSITION_NET') {
          wristTarget = {
            x: -0.2,
            y: hipY + 0.41 + coil * 0.05,
            z: 0.26 + coil * 0.1,
          };
          racketPitch = 0.56;
          racketYaw = 0.14;
        } else if (context?.holdShotCategory === 'CLEAR_LIFT') {
          wristTarget = {
            x: -0.38,
            y: hipY + 0.6 + coil * 0.11,
            z: -0.22 - coil * 0.08,
          };
          racketPitch = -0.5;
        } else {
          // Authentic cocked hitting elbow & lifted forearm
          wristTarget = {
            x: -0.36,
            y: hipY + 0.72 + coil * 0.14,
            z: -0.2 - coil * 0.12,
          };
          racketPitch = -0.4;
        }
      } else if (player.action === 'lunge') {
        wristTarget = { x: -0.2, y: hipY + 0.16, z: 0.5 };
        racketPitch = 0.82;
        racketYaw = 0.16;
      } else if (player.splitStepBoostRemaining > 0) {
        // Low-center Split-Step Ready: compact two-hand chest-front racket guard
        wristTarget = { x: -0.14, y: hipY + 0.42, z: 0.34 };
        racketPitch = Math.PI * 0.36;
        racketYaw = 0.12;
      } else if (context?.shuttlePos) {
        const sSign = player.side === -1 ? 1 : -1;
        const localSx = (context.shuttlePos.x - player.position.x) * sSign;
        const localSy = context.shuttlePos.y - player.position.y;
        const localSz = (context.shuttlePos.z - player.position.z) * sSign;
        const distToShuttle = Math.hypot(localSx, localSz);

        if (distToShuttle < 3.4) {
          wristTarget = {
            x: clamp(localSx * 0.42 - 0.16, -0.54, 0.24),
            y: clamp(localSy * 0.64 + 0.14, hipY - 0.08, hipY + 0.84),
            z: clamp(localSz * 0.44 + 0.14, -0.14, 0.46),
          };
          racketPitch = localSy > 1.75 ? 0.36 : 0.9;
        }
      }

      const rightElbowPole: Vec3 = { x: -0.24, y: -0.68, z: -0.22 };
      const ikRightArm = solveTwoBoneIK(
        rightShoulderWorld,
        wristTarget,
        upperArmLen,
        forearmLen,
        rightElbowPole,
      );

      placeSegment(rightArm.upper, ikRightArm.midPos, rightShoulderWorld, upperArmLen);
      rightArm.elbow.position.set(ikRightArm.midPos.x, ikRightArm.midPos.y, ikRightArm.midPos.z);
      placeSegment(rightArm.forearm, ikRightArm.endPos, ikRightArm.midPos, forearmLen);
      rightArm.hand.position.set(ikRightArm.endPos.x, ikRightArm.endPos.y, ikRightArm.endPos.z);

      racketWristPivot.position.set(ikRightArm.endPos.x, ikRightArm.endPos.y, ikRightArm.endPos.z);
      if (context?.shuttlePos && player.swingTimer <= 0 && !player.isHoldingSwing) {
        const sSign = player.side === -1 ? 1 : -1;
        const lx = (context.shuttlePos.x - player.position.x) * sSign;
        const lz = (context.shuttlePos.z - player.position.z) * sSign;
        if (Math.hypot(lx, lz) < 3.4) {
          racketYaw = clamp(Math.atan2(lx - ikRightArm.endPos.x, Math.max(0.2, lz)) * 0.42, -0.48, 0.48);
        }
      }
      racketWristPivot.rotation.set(racketPitch, racketYaw, -0.14 + smoothedPronationRoll);

      // Articulated 2-bone non-racket balance arm (compact bent-elbow chest guard; extends back on lunge)
      let offHandTarget: Vec3 = {
        x: 0.16,
        y: hipY + 0.3,
        z: 0.28 - Math.sin(stridePhase) * 0.06,
      };
      if (player.action === 'lunge') {
        offHandTarget = { x: 0.5, y: hipY + 0.26, z: -0.48 };
      } else if (player.splitStepBoostRemaining > 0 && !player.isHoldingSwing && player.swingTimer <= 0) {
        offHandTarget = { x: 0.08, y: hipY + 0.4, z: 0.33 };
      } else if (player.isHoldingSwing) {
        const coil = Math.min(1, player.holdChargeTime / 0.25);
        if (player.isAirborne && context?.shuttlePos) {
          const sSign = player.side === -1 ? 1 : -1;
          const lx = (context.shuttlePos.x - player.position.x) * sSign;
          const ly = context.shuttlePos.y - player.position.y;
          const lz = (context.shuttlePos.z - player.position.z) * sSign;
          offHandTarget = {
            x: clamp(lx * 0.48 + 0.16, -0.1, 0.45),
            y: clamp(ly * 0.55 + 0.2, hipY + 0.45, hipY + 0.96),
            z: clamp(lz * 0.45 + 0.22, 0.08, 0.52),
          };
        } else {
          offHandTarget = {
            x: 0.24 - coil * 0.08,
            y: hipY + 0.56 + coil * 0.18,
            z: 0.32 + coil * 0.14,
          };
        }
      } else if (player.swingTimer > 0) {
        const p = clamp(1 - player.swingTimer / 0.22, 0, 1);
        offHandTarget = Vec3Math.lerp(
          { x: 0.18, y: hipY + 0.68, z: 0.38 },
          { x: 0.36, y: hipY + 0.18, z: -0.22 },
          p,
        );
      }

      const leftElbowPole: Vec3 = { x: 0.24, y: -0.68, z: -0.22 };
      const ikLeftArm = solveTwoBoneIK(
        leftShoulderWorld,
        offHandTarget,
        upperArmLen,
        forearmLen,
        leftElbowPole,
      );
      placeSegment(leftArm.upper, ikLeftArm.midPos, leftShoulderWorld, upperArmLen);
      leftArm.elbow.position.set(ikLeftArm.midPos.x, ikLeftArm.midPos.y, ikLeftArm.midPos.z);
      placeSegment(leftArm.forearm, ikLeftArm.endPos, ikLeftArm.midPos, forearmLen);
      leftArm.hand.position.set(ikLeftArm.endPos.x, ikLeftArm.endPos.y, ikLeftArm.endPos.z);

      if (glbSkin && useGlbSkin) {
        glbSkin.updatePose({
          hipY,
          baseHipY: 0.9,
          torsoPitch: smoothedTorsoPitch,
          torsoYaw: smoothedTorsoYaw,
          pelvisYaw,
          torsoRoll: smoothedBankRoll,
          pronationRoll: smoothedPronationRoll,
          stridePhase,
          horizSpeed,
          action: player.action,
          isHoldingSwing: player.isHoldingSwing,
          holdChargeRatio: clamp(player.holdChargeTime / 0.25, 0, 1),
          swingProgress: player.swingTimer > 0 ? clamp(1 - player.swingTimer / 0.22, 0, 1) : null,
          isAirborne: player.isAirborne,
          isSplitStep: player.splitStepBoostRemaining > 0,
        });
      }

      const headHeightM = 0.238;
      const totalHeightM = hipY + 0.91;
      lastDiag = {
        heightM: totalHeightM,
        headHeightM,
        headToBodyRatio: headHeightM / totalHeightM,
        contactShadowOpacity: contactShadowMat.opacity,
        contactShadowScale: contactShadow.scale.x,
        torsoPitch: smoothedTorsoPitch,
        torsoYaw: smoothedTorsoYaw,
        torsoRoll: smoothedBankRoll,
        pronationRoll: smoothedPronationRoll,
        meshCount: meshCountCached,
      };
    },
    dispose() {
      root.parent?.remove(root);
      glbSkin?.dispose();
      activeRacketBuild.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

export const createPlayerAvatar = createProceduralCharacterRig;
