import type { GamePlayMode, Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMode } from '../sandbox/launcherConfig.js';

const CAMERA_SHAKE_STORAGE_KEY = 'aeroshuttle.cameraShake.v1';

export function loadCameraShakeEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return true;
  }
  try {
    const raw = window.localStorage.getItem(CAMERA_SHAKE_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return true;
}

export function saveCameraShakeEnabled(enabled: boolean): boolean {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(CAMERA_SHAKE_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }
  return enabled;
}

export interface SmartCameraUpdateInput {
  shuttlePos: Vec3;
  shuttleVelY?: number;
  playerPos?: Vec3;
  aimTarget?: Vec3;
  isDeadBall?: boolean;
  timeToLandSec?: number | null;
}

export interface OverheadShuttleIndicator {
  visible: boolean;
  ndcX: number;
  heightM: number;
  timeToLandSec: number | null;
}

export interface SmartCameraTelemetry {
  shuttleHeightM: number;
  fovDeg: number;
  shuttleNdcX: number;
  shuttleNdcY: number;
  playerFeetNdcY: number;
  pullBackM: number;
  pitchDeg: number;
  overheadIndicator?: OverheadShuttleIndicator;
}

const BASE_FOV_DEG = 52;
const MAX_FOV_DEG = 72;
const HEIGHT_TRIGGER_M = 3.0;
const MAX_HEIGHT_PULLBACK_M = 1.35;
const FIRST_PERSON_EYE_HEIGHT_M = 1.67;

/**
 * Arena safe camera bounds derived from courtBuilder.ts:
 * - Side bleachers start at |X| = 6.75 m (keep |X| <= 6.15 m)
 * - End bleachers step upward across |Z| = 11.05..15.45 m up to y = 2.80 m
 * - End walls at |Z| = 18.0 m, ceiling trusses at y = 11.05 m
 */
export const CAMERA_SAFE_BOUNDS = {
  xMin: -6.15,
  xMax: 6.15,
  yMin: 1.55,
  yMax: 10.2,
  zMin: -16.8,
  zMax: 16.8,
} as const;

export const CAMERA_PRESET_SUMMARY = {
  chase: {
    source: 'M7.7 HEAD (3582479) broadcast',
    desktop: { position: [0, 6.2, -12.4], lookAt: [0, 0.65, 0.2], fov: 46 },
    mobileLandscape: { position: [0, 3.1, -11.4], lookAt: [0, 0.35, 0], fov: 42 },
    portrait: { position: [0, 7.2, -15.6], lookAt: [0, 0.4, 0.2], fov: 62 },
  },
  broadcast: {
    source: 'M7.6 (118a5f5) broadcast',
    desktop: { position: [0, 8.1, -13.0], lookAt: [0, 1.0, 0.4], fov: 52 },
    mobileLandscape: { position: [0, 3.1, -11.4], lookAt: [0, 0.35, 0], fov: 42 },
    portrait: { position: [0, 8.0, -13.0], lookAt: [0, 1.0, 0.35], fov: 62 },
  },
} as const;

export function getEndBleacherMinCameraY(absZ: number): number {
  if (absZ <= 10.65) {
    return CAMERA_SAFE_BOUNDS.yMin;
  }
  return Math.min(
    CAMERA_SAFE_BOUNDS.yMax,
    1.85 + Math.min(3.0, (absZ - 10.65) / 1.1) * 0.55,
  );
}

export function clampCameraToArenaSafeBounds(pos: THREE.Vector3): THREE.Vector3 {
  pos.x = clamp(pos.x, CAMERA_SAFE_BOUNDS.xMin, CAMERA_SAFE_BOUNDS.xMax);
  pos.z = clamp(pos.z, CAMERA_SAFE_BOUNDS.zMin, CAMERA_SAFE_BOUNDS.zMax);
  const minY = Math.max(CAMERA_SAFE_BOUNDS.yMin, getEndBleacherMinCameraY(Math.abs(pos.z)));
  pos.y = clamp(pos.y, minY, CAMERA_SAFE_BOUNDS.yMax);
  return pos;
}

export function clampShuttleTrackTarget(shuttlePos: Vec3): Vec3 {
  return {
    x: clamp(shuttlePos.x, -3.6, 3.6),
    y: clamp(shuttlePos.y, 0, shuttlePos.y > 9.5 ? shuttlePos.y : 10.5),
    z: clamp(shuttlePos.z, -7.2, 7.2),
  };
}

const NDC_MAX_Y = 0.76;
const NDC_MAX_ABS_X = 0.85;
const NDC_MIN_FEET_Y = -0.9;

const ANCHOR_DEADZONE_M = 0.08;
const ANCHOR_SMOOTH_TIME_SEC = 0.18;

const TAU_RISE_SEC = 0.085;
const TAU_SETTLE_SEC = 0.22;
const TAU_DEAD_BALL_RECENTER_SEC = 0.055;
const MAX_LOOK_ANGULAR_RATE_RAD_S = 2.6;

const _projShuttle = new THREE.Vector3();
const _projFeet = new THREE.Vector3();
const _viewBack = new THREE.Vector3();
const _targetAnchor = new THREE.Vector3();
const _prevDir = new THREE.Vector3();
const _nextDir = new THREE.Vector3();
const _rollEuler = new THREE.Euler(0, 0, 0, 'YXZ');

export function getCameraRollRad(camera: THREE.Camera): number {
  _rollEuler.setFromQuaternion(camera.quaternion, 'YXZ');
  return _rollEuler.z;
}

export function lockCameraHorizonZeroRoll(camera: THREE.Camera): void {
  camera.up.set(0, 1, 0);
  _rollEuler.setFromQuaternion(camera.quaternion, 'YXZ');
  if (Math.abs(_rollEuler.z) > 1e-6) {
    _rollEuler.z = 0;
    camera.quaternion.setFromEuler(_rollEuler);
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Unity-style analytic critically damped spring (SmoothDamp) guaranteeing zero overshoot.
 */
function smoothDampScalar(
  current: number,
  target: number,
  velocityRef: { v: number },
  smoothTime: number,
  dt: number,
): number {
  const tau = Math.max(0.005, smoothTime);
  const omega = 2 / tau;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocityRef.v + omega * change) * dt;
  velocityRef.v = (velocityRef.v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

function smoothDampVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  smoothTime: number,
  dt: number,
): void {
  const tau = Math.max(0.005, smoothTime);
  const omega = 2 / tau;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  const cx = current.x - target.x;
  const cy = current.y - target.y;
  const cz = current.z - target.z;

  const tx = (velocity.x + omega * cx) * dt;
  const ty = (velocity.y + omega * cy) * dt;
  const tz = (velocity.z + omega * cz) * dt;

  velocity.x = (velocity.x - omega * tx) * exp;
  velocity.y = (velocity.y - omega * ty) * exp;
  velocity.z = (velocity.z - omega * tz) * exp;

  current.x = target.x + (cx + tx) * exp;
  current.y = target.y + (cy + ty) * exp;
  current.z = target.z + (cz + tz) * exp;
}

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls | null;
  private mode: CameraMode = 'chase';
  /** +1 when player is on -Z half facing +Z; -1 when swapped to +Z half facing -Z */
  private facingSign: 1 | -1 = 1;

  // Decoupled horizontal player anchor (0.08 m deadzone + critically damped smoothDamp)
  private readonly anchorPos = new THREE.Vector3(0, 0, -3.5);
  private readonly anchorVel = new THREE.Vector3();
  private anchorInitialized = false;

  // Single-pass deterministic target solver camera & velocity state
  private readonly solverCam: THREE.PerspectiveCamera;
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLookAt = new THREE.Vector3();
  private readonly lookAtTarget = new THREE.Vector3();

  private readonly camPosVel = new THREE.Vector3();
  private readonly lookAtVel = new THREE.Vector3();
  private readonly fovVel = { v: 0 };
  private readonly pullVel = { v: 0 };

  private smoothedPullBack = 0;
  private wasExternalControl = false;
  private inspectInitialized = false;
  private mobileMode = false;
  private playMode: GamePlayMode = 'ARCADE';
  private viewportWidth = 1280;
  private cameraShakeEnabled = loadCameraShakeEnabled();
  private impactPunchFovDeg = 0;
  private impactShakeAmpM = 0;
  private impactShakePhase = 0;

  private telemetry: SmartCameraTelemetry = {
    shuttleHeightM: 0,
    fovDeg: BASE_FOV_DEG,
    shuttleNdcX: 0,
    shuttleNdcY: 0,
    playerFeetNdcY: -0.5,
    pullBackM: 0,
    pitchDeg: -10,
  };

  constructor(domElement: HTMLElement | null, aspect: number) {
    const safeAspect = Math.max(0.2, aspect);
    this.camera = new THREE.PerspectiveCamera(BASE_FOV_DEG, safeAspect, 0.05, 140);
    this.solverCam = new THREE.PerspectiveCamera(BASE_FOV_DEG, safeAspect, 0.05, 140);
    this.controls = domElement ? new OrbitControls(this.camera, domElement) : null;
    if (this.controls) {
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.maxPolarAngle = Math.PI * 0.49;
      this.controls.minDistance = 0.6;
      this.controls.maxDistance = 32;
    }
    this.setMode('chase');
  }

  public setFacingSign(sign: 1 | -1): void {
    if (this.facingSign !== sign) {
      this.facingSign = sign;
      this.anchorInitialized = false;
      this.setMode(this.mode);
    }
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public getTelemetry(): SmartCameraTelemetry {
    return { ...this.telemetry };
  }

  public notifyExternalControlActive(): void {
    this.wasExternalControl = true;
  }

  public setMobileMode(enabled: boolean): void {
    this.mobileMode = enabled;
  }

  public setPlayMode(mode: GamePlayMode): void {
    this.playMode = mode;
    if (mode === 'REALISTIC') {
      this.impactPunchFovDeg = 0;
      this.impactShakeAmpM = 0;
    }
  }

  public getPlayMode(): GamePlayMode {
    return this.playMode;
  }

  public applyCinematicPose(
    pos: Vec3,
    lookAt: Vec3,
    fovDeg: number,
    dt: number,
    smoothTime = 0.28,
  ): void {
    const safeDt = clamp(dt, 1 / 240, 0.08);
    this.targetPos.set(pos.x, pos.y, pos.z);
    this.targetLookAt.set(lookAt.x, lookAt.y, lookAt.z);
    smoothDampVec3(this.camera.position, this.targetPos, this.camPosVel, smoothTime, safeDt);
    smoothDampVec3(this.lookAtTarget, this.targetLookAt, this.lookAtVel, smoothTime, safeDt);
    this.camera.fov = clamp(
      smoothDampScalar(this.camera.fov, fovDeg, this.fovVel, smoothTime, safeDt),
      32,
      72,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.lookAtTarget);
    lockCameraHorizonZeroRoll(this.camera);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  public setCameraShakeEnabled(enabled: boolean): void {
    this.cameraShakeEnabled = enabled;
    if (!enabled) {
      this.impactPunchFovDeg = 0;
      this.impactShakeAmpM = 0;
    }
  }

  public isCameraShakeEnabled(): boolean {
    return this.cameraShakeEnabled;
  }

  public triggerImpactPunch(intensity = 1.0): void {
    // M8 Pro-Tour Kinetic Realism: subtle roll-safe micro-shake (<=0.055 m, 140 ms) + -2.2 deg FOV punch
    if (!this.cameraShakeEnabled || (this.mode !== 'chase' && this.mode !== 'broadcast')) {
      this.impactPunchFovDeg = 0;
      this.impactShakeAmpM = 0;
      return;
    }
    const clamped = Math.max(0.2, Math.min(1.0, intensity));
    this.impactShakeAmpM = Math.min(0.055, 0.048 * clamped);
    this.impactPunchFovDeg = -2.2 * clamped;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    const s = this.facingSign;
    this.smoothedPullBack = 0;
    this.camPosVel.set(0, 0, 0);
    this.lookAtVel.set(0, 0, 0);
    this.fovVel.v = 0;
    this.pullVel.v = 0;
    this.camera.fov = BASE_FOV_DEG;
    this.camera.updateProjectionMatrix();

    if (mode === 'chase') {
      // M7.8 CAM-SWAP: New CHASE inherits M7.7 HEAD (3582479) BROADCAST preset
      if (this.isPortraitFraming()) {
        this.camera.fov = 62;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 7.2, -15.6 * s);
        this.lookAtTarget.set(0, 0.4, 0.2 * s);
      } else if (this.isMobileLandscapeFraming()) {
        this.camera.fov = 42;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 3.1, -11.4 * s);
        this.lookAtTarget.set(0, 0.35, 0);
      } else {
        this.camera.fov = 46;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 6.2, -12.4 * s);
        this.lookAtTarget.set(0, 0.65, 0.2 * s);
      }
      clampCameraToArenaSafeBounds(this.camera.position);
      if (this.controls) {
        this.controls.enabled = false;
        this.controls.minDistance = 0.6;
        this.controls.maxDistance = 32;
        this.controls.maxPolarAngle = Math.PI * 0.49;
      }
    } else if (mode === 'first_person') {
      const fpvFov = this.isMobileLandscapeFraming() ? 54 : 60;
      this.camera.fov = fpvFov;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(0, FIRST_PERSON_EYE_HEIGHT_M, -3.5 * s);
      this.lookAtTarget.set(0, 1.48, 3.5 * s);
      if (this.controls) {
        this.controls.enabled = false;
      }
    } else if (mode === 'broadcast') {
      // M7.8 + M8: Desktop keeps panoramic M7.6 broadcast; mobile landscape zooms to fill 65%–75% court width
      if (this.isMobileLandscapeFraming()) {
        this.camera.fov = 42;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 3.1, -11.4 * s);
        this.lookAtTarget.set(0, 0.35, 0);
      } else {
        this.camera.fov = BASE_FOV_DEG;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 8.1, -13.0 * s);
        this.lookAtTarget.set(0, 1.0, 0.4 * s);
      }
      clampCameraToArenaSafeBounds(this.camera.position);
      if (this.controls) {
        this.controls.enabled = false;
        this.controls.minDistance = 0.6;
        this.controls.maxDistance = 32;
        this.controls.maxPolarAngle = Math.PI * 0.49;
      }
    } else if (mode === 'inspect') {
      this.inspectInitialized = false;
      this.camera.fov = 38;
      this.camera.updateProjectionMatrix();
      if (this.controls) {
        this.controls.enabled = true;
        this.controls.minDistance = 0.14;
        this.controls.maxDistance = 0.9;
        this.controls.maxPolarAngle = Math.PI;
      }
    } else {
      this.camera.position.set(6.8, 2.5, -1.6 * s);
      this.lookAtTarget.set(0, 1.6, 0);
      if (this.controls) {
        this.controls.enabled = true;
        this.controls.minDistance = 0.6;
        this.controls.maxDistance = 32;
        this.controls.maxPolarAngle = Math.PI * 0.49;
      }
    }

    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.lookAtTarget);
    lockCameraHorizonZeroRoll(this.camera);
    if (this.controls) {
      this.controls.target.copy(this.lookAtTarget);
      this.controls.update();
      lockCameraHorizonZeroRoll(this.camera);
    }
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) {
      return;
    }
    this.viewportWidth = width;
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.solverCam.aspect = aspect;
    this.solverCam.updateProjectionMatrix();
  }

  private isPortraitFraming(): boolean {
    return this.camera.aspect < 1.0;
  }

  private isMobileLandscapeFraming(): boolean {
    return this.camera.aspect >= 1.0 && (this.mobileMode || this.viewportWidth <= 960);
  }

  public update(deltaSec: number, shuttlePos: Vec3): void {
    this.updateSmart(deltaSec, { shuttlePos });
  }

  private updateDecoupledAnchor(playerPos: Vec3 | undefined, dt: number): void {
    const s = this.facingSign;
    const rawX = playerPos ? playerPos.x : 0;
    const rawZ = playerPos ? playerPos.z : -3.5 * s;

    if (!this.anchorInitialized) {
      this.anchorPos.set(rawX, 0, rawZ);
      this.anchorVel.set(0, 0, 0);
      this.anchorInitialized = true;
      return;
    }

    const dx = rawX - this.anchorPos.x;
    const dz = rawZ - this.anchorPos.z;
    const dist = Math.hypot(dx, dz);

    // Horizontal 0.08 m deadzone eliminates high-frequency footwork assist micro-jitter
    if (dist <= ANCHOR_DEADZONE_M) {
      _targetAnchor.copy(this.anchorPos);
    } else {
      const ratio = (dist - ANCHOR_DEADZONE_M) / dist;
      _targetAnchor.set(
        this.anchorPos.x + dx * ratio,
        0,
        this.anchorPos.z + dz * ratio,
      );
    }

    smoothDampVec3(this.anchorPos, _targetAnchor, this.anchorVel, ANCHOR_SMOOTH_TIME_SEC, dt);
  }

  /**
   * Solve a single conflict-free target pose (Priority 1: Pull-back + FOV <= 72°;
   * Priority 2: Minimum LookAt elevation) on scratch solverCam BEFORE smoothing.
   */
  private solveDeterministicTarget(
    shuttlePos: Vec3,
    feetPos: Vec3,
    playerPos: Vec3 | undefined,
    aimTarget: Vec3 | undefined,
    dt: number,
    isClimbing: boolean,
    isDeadBall = false,
  ): { targetFov: number; totalPullBack: number } {
    const s = this.facingSign;

    if (this.mode === 'first_person') {
      const rawEyeX = playerPos ? playerPos.x : this.anchorPos.x;
      const eyeX = isDeadBall ? clamp(rawEyeX, -2.85, 2.85) : clamp(rawEyeX, -3.15, 3.15);
      const eyeY = isDeadBall
        ? FIRST_PERSON_EYE_HEIGHT_M
        : FIRST_PERSON_EYE_HEIGHT_M + clamp(playerPos?.y ?? 0, 0, 1.2);
      const rawEyeZ = (playerPos ? playerPos.z : this.anchorPos.z) + 0.08 * s;
      const eyeZ =
        s === 1 ? clamp(rawEyeZ, -6.85, -0.42) : clamp(rawEyeZ, 0.42, 6.85);
      this.targetPos.set(eyeX, eyeY, eyeZ);
      clampCameraToArenaSafeBounds(this.targetPos);

      // M9.2: Strictly clamp REALISTIC 1P high-lob pitch <= +44° and blend court/net centerline anchor weight
      const fpvMaxPitch =
        this.playMode === 'REALISTIC' ? 44 : this.isMobileLandscapeFraming() ? 17 : 20;
      const fpvFov = this.isMobileLandscapeFraming() ? 54 : 60;

      if (isDeadBall) {
        this.targetLookAt.set(0, 1.48, 2.5 * s);
        return { targetFov: fpvFov, totalPullBack: 0 };
      }

      const lookZ = eyeZ + 5.6 * s;
      const rawLeadX = ((aimTarget?.x ?? 0) * 0.35 + shuttlePos.x * 0.65) - eyeX;
      const maxLateral = Math.tan(THREE.MathUtils.degToRad(16)) * 5.6;
      const clampedX = eyeX + clamp(rawLeadX, -maxLateral, maxLateral);

      const horizDist = Math.max(0.8, Math.hypot(shuttlePos.x - eyeX, shuttlePos.z - eyeZ));
      const rawShuttlePitchDeg = THREE.MathUtils.radToDeg(
        Math.atan2(shuttlePos.y - eyeY, horizDist),
      );
      const netAnchorPitchDeg = THREE.MathUtils.radToDeg(
        Math.atan2(1.55 - eyeY, Math.max(1.5, Math.abs(eyeZ))),
      );
      const blendedPitchDeg =
        rawShuttlePitchDeg > 18
          ? rawShuttlePitchDeg * 0.74 + netAnchorPitchDeg * 0.26
          : rawShuttlePitchDeg;
      const desiredPitchDeg =
        Math.hypot(shuttlePos.x - eyeX, shuttlePos.z - eyeZ) < 0.7 && shuttlePos.y < 1.5
          ? -2
          : clamp(blendedPitchDeg, -14, fpvMaxPitch);
      const lookY = eyeY + Math.tan(THREE.MathUtils.degToRad(desiredPitchDeg)) * 5.6;
      this.targetLookAt.set(clampedX, lookY, lookZ);
      return { targetFov: fpvFov, totalPullBack: 0 };
    }

    const tracked = isDeadBall ? { x: 0, y: 1.0, z: 0 } : clampShuttleTrackTarget(shuttlePos);
    const heightExcess = Math.max(0, tracked.y - HEIGHT_TRIGGER_M);
    const heightRatio = clamp(heightExcess / 9.5, 0, 1);

    const desiredPull = MAX_HEIGHT_PULLBACK_M * Math.pow(heightRatio, 0.85);
    const pullTau = isDeadBall ? TAU_DEAD_BALL_RECENTER_SEC : isClimbing ? TAU_RISE_SEC : TAU_SETTLE_SEC;
    this.smoothedPullBack = smoothDampScalar(
      this.smoothedPullBack,
      desiredPull,
      this.pullVel,
      pullTau,
      dt,
    );

    const portrait = this.isPortraitFraming();
    const mobileLand = this.isMobileLandscapeFraming();
    const minBaseFov = portrait
      ? 62
      : mobileLand
        ? this.mode === 'chase'
          ? 42
          : 42.0
        : this.mode === 'chase'
          ? 46
          : BASE_FOV_DEG;
    // Cap routine high-clear FOV delta <= +4 deg; emergency frustum solver expands up to MAX_FOV_DEG on > 9 m extreme lobs
    let targetFov =
      tracked.y > 9.2
        ? minBaseFov + (MAX_FOV_DEG - minBaseFov) * clamp(heightRatio * 1.15, 0, 1)
        : minBaseFov + Math.min(4.0, (MAX_FOV_DEG - minBaseFov) * clamp(heightRatio * 0.75, 0, 1));

    if (this.mode === 'chase') {
      // M7.8 CAM-SWAP: New CHASE uses M7.7 HEAD (3582479) BROADCAST framing
      if (portrait) {
        const aspectPull = clamp((1.0 - this.camera.aspect) * 10.5, 1.5, 4.2);
        const camZ = -s * Math.min(16.8, 12.6 + aspectPull + this.smoothedPullBack * 0.75);
        const camY = 6.4 + aspectPull * 0.35 + heightRatio * 0.9;
        this.targetPos.set(0, camY, camZ);
        this.targetLookAt.set(
          0,
          0.45 + heightRatio * 1.35,
          0.2 * s + tracked.z * 0.14,
        );
      } else if (mobileLand) {
        const camZ = -11.4 * s - s * Math.min(1.0, this.smoothedPullBack * 0.65);
        const camY = 3.1 + heightRatio * 0.65;
        const camX = tracked.x * 0.16;
        this.targetPos.set(camX, camY, camZ);

        const desiredLookY = 0.35 + heightRatio * 1.15;
        this.targetLookAt.set(tracked.x * 0.22, desiredLookY, tracked.z * 0.14);
      } else {
        const camZ = -12.4 * s - s * Math.min(1.25, this.smoothedPullBack * 0.75);
        const camY = 6.2 + heightRatio * 0.85;
        const camX = tracked.x * 0.24;
        this.targetPos.set(camX, camY, camZ);

        const weightShuttleY = 0.16 + 0.38 * heightRatio;
        const desiredLookY = Math.max(
          0.65,
          0.65 * (1 - weightShuttleY) + tracked.y * weightShuttleY,
        );
        this.targetLookAt.set(
          tracked.x * 0.32,
          desiredLookY,
          0.25 * s + tracked.z * 0.2,
        );
      }
    } else {
      // M7.8 + M8 BROADCAST: desktop high-vantage vs mobile landscape court-filling broadcast (65%–75% width)
      if (mobileLand) {
        const camZ = -11.4 * s - s * Math.min(1.0, this.smoothedPullBack * 0.65);
        const camY = 3.1 + heightRatio * 0.65;
        const camX = tracked.x * 0.16;
        this.targetPos.set(camX, camY, camZ);

        const desiredLookY = 0.35 + heightRatio * 1.15;
        this.targetLookAt.set(tracked.x * 0.22, desiredLookY, tracked.z * 0.14);
      } else {
        const camZ = -13.0 * s - s * (this.smoothedPullBack * 1.05);
        const camY = 8.0 + heightRatio * 0.95;
        const camX = tracked.x * 0.28;
        this.targetPos.set(camX, camY, camZ);

        const weightShuttleY = 0.16 + 0.38 * heightRatio;
        const desiredLookY = Math.max(
          1.0,
          1.0 * (1 - weightShuttleY) + tracked.y * weightShuttleY,
        );
        this.targetLookAt.set(
          tracked.x * 0.35,
          desiredLookY,
          0.35 * s + tracked.z * 0.22,
        );
      }
    }

    clampCameraToArenaSafeBounds(this.targetPos);

    // Solve frustum bounds strictly on solverCam to produce a single conflict-free target
    this.solverCam.aspect = this.camera.aspect;
    this.solverCam.up.set(0, 1, 0);
    let extraPull = 0;
    const SAFE_TOP = 0.72;
    const SAFE_SIDE = 0.81;
    const SAFE_FEET = -0.86;

    const enforceFullCourt = portrait || mobileLand;
    const maxPullCap = mobileLand && tracked.y <= 9.2 ? 1.4 : 12.0;
    for (let iter = 0; iter < (enforceFullCourt ? 4 : 3); iter++) {
      clampCameraToArenaSafeBounds(this.targetPos);
      this.solverCam.position.copy(this.targetPos);
      this.solverCam.fov = clamp(targetFov, minBaseFov, MAX_FOV_DEG);
      this.solverCam.up.set(0, 1, 0);
      this.solverCam.lookAt(this.targetLookAt);
      this.solverCam.updateProjectionMatrix();
      this.solverCam.updateMatrixWorld();

      _projShuttle.set(tracked.x, tracked.y, tracked.z).project(this.solverCam);
      _projFeet.set(feetPos.x, feetPos.y, feetPos.z).project(this.solverCam);

      let topExcess = _projShuttle.y - SAFE_TOP;
      let sideExcess = Math.abs(_projShuttle.x) - SAFE_SIDE;
      let feetDeficit = SAFE_FEET - _projFeet.y;
      let behindCam = _projShuttle.z > 1 || _projFeet.z > 1;

      if (enforceFullCourt) {
        for (const cx of [-3.05, 3.05]) {
          for (const cz of [-6.7, 6.7]) {
            _viewBack.set(cx, 0, cz).project(this.solverCam);
            if (_viewBack.z > 1) {
              behindCam = true;
            }
            sideExcess = Math.max(sideExcess, Math.abs(_viewBack.x) - 0.96);
            feetDeficit = Math.max(feetDeficit, -0.95 - _viewBack.y);
            topExcess = Math.max(topExcess, _viewBack.y - 0.9);
          }
        }
      }

      if (!behindCam && topExcess <= 0 && sideExcess <= 0 && feetDeficit <= 0) {
        break;
      }

      // Priority 1: Dynamic pull-back & FOV expansion (up to 72 deg)
      const spanNeed =
        Math.max(0, topExcess) + Math.max(0, feetDeficit) + Math.max(0, sideExcess);
      if (targetFov < MAX_FOV_DEG) {
        targetFov = Math.min(MAX_FOV_DEG, targetFov + Math.max(3.5, spanNeed * 34));
      }

      if (behindCam || topExcess > 0 || feetDeficit > 0 || sideExcess > 0) {
        const pullStep = Math.min(
          maxPullCap,
          behindCam ? 3.2 : clamp(spanNeed * 7.2, 0.65, 3.6),
        );
        if (extraPull < maxPullCap) {
          const appliedPull = Math.min(pullStep, maxPullCap - extraPull);
          _viewBack.subVectors(this.targetPos, this.targetLookAt);
          _viewBack.y = Math.max(0.12, _viewBack.y);
          if (_viewBack.lengthSq() < 0.1) {
            _viewBack.set(0, 0.25, -6 * s);
          }
          _viewBack.normalize();
          this.targetPos.addScaledVector(_viewBack, appliedPull);
          clampCameraToArenaSafeBounds(this.targetPos);
          extraPull += appliedPull;
        }
      }

      // Priority 2: Minimum LookAt pitch tilt balancing top headroom & feet safety
      if (topExcess > 0 || feetDeficit > 0) {
        const distToShuttle = Math.max(
          2.0,
          this.targetPos.distanceTo(_viewBack.set(tracked.x, tracked.y, tracked.z)),
        );
        const halfTan = Math.tan(THREE.MathUtils.degToRad(targetFov * 0.5));
        if (topExcess > 0 && feetDeficit <= 0.04) {
          this.targetLookAt.y += (topExcess + 0.04) * halfTan * distToShuttle * 0.68;
        } else if (feetDeficit > 0 && topExcess <= 0.02) {
          this.targetLookAt.y = Math.max(
            0.5,
            this.targetLookAt.y - (feetDeficit + 0.04) * halfTan * distToShuttle * 0.6,
          );
        } else {
          const midY = feetPos.y * 0.44 + tracked.y * 0.56;
          this.targetLookAt.y += (midY - this.targetLookAt.y) * 0.6;
        }
      }

      if (sideExcess > 0 && !portrait) {
        this.targetLookAt.x +=
          (tracked.x - this.targetLookAt.x) * clamp(0.45 + sideExcess, 0.45, 0.9);
      }
    }

    clampCameraToArenaSafeBounds(this.targetPos);

    return {
      targetFov: clamp(targetFov, minBaseFov, MAX_FOV_DEG),
      totalPullBack: this.smoothedPullBack + extraPull,
    };
  }

  /**
   * Decoupled Smart Frustum-Clamped Camera:
   *  1. Decouples player tracking via 0.08 m deadzone + critically damped anchorPos.
   *  2. Solves conflict-free target (pos, lookAt, fov) on scratch camera.
   *  3. Applies a single unified SmoothDamp layer + angular rate clamp with monotonic lag guard.
   */
  public updateSmart(deltaSec: number, input: SmartCameraUpdateInput): void {
    const dt = clamp(deltaSec, 1 / 240, 0.08);
    const {
      shuttlePos,
      shuttleVelY = 0,
      playerPos,
      aimTarget,
      isDeadBall = false,
      timeToLandSec = null,
    } = input;

    if (this.mode === 'side') {
      this.controls?.update();
      lockCameraHorizonZeroRoll(this.camera);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.recordTelemetry(shuttlePos, playerPos, 0);
      return;
    }

    if (this.mode === 'inspect') {
      if (!this.inspectInitialized) {
        this.inspectInitialized = true;
        this.lookAtTarget.set(shuttlePos.x, shuttlePos.y, shuttlePos.z);
        // Position camera smoothly at ~0.28 m distance showing cork, collar, 16 feathers & 2 rings
        this.camera.position.set(
          shuttlePos.x + 0.2,
          shuttlePos.y + 0.11,
          shuttlePos.z + 0.16,
        );
        this.camera.up.set(0, 1, 0);
        this.camera.lookAt(this.lookAtTarget);
        if (this.controls) {
          this.controls.target.copy(this.lookAtTarget);
        }
      } else {
        this.lookAtTarget.lerp(
          _targetAnchor.set(shuttlePos.x, shuttlePos.y, shuttlePos.z),
          0.25,
        );
        this.controls?.target.copy(this.lookAtTarget);
      }
      this.controls?.update();
      lockCameraHorizonZeroRoll(this.camera);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.recordTelemetry(shuttlePos, playerPos, 0);
      return;
    }

    this.updateDecoupledAnchor(playerPos, dt);

    if (this.wasExternalControl) {
      this.wasExternalControl = false;
      this.camPosVel.set(0, 0, 0);
      this.lookAtVel.set(0, 0, 0);
      this.fovVel.v = 0;
    }

    const heightExcess = Math.max(0, shuttlePos.y - HEIGHT_TRIGGER_M);
    const isClimbing = !isDeadBall && (shuttleVelY > 0.4 || heightExcess > 0.25);
    const smoothTau = isDeadBall
      ? TAU_DEAD_BALL_RECENTER_SEC
      : isClimbing
        ? TAU_RISE_SEC
        : TAU_SETTLE_SEC;

    const feetPos: Vec3 = playerPos
      ? { x: playerPos.x, y: 0, z: playerPos.z }
      : { x: this.anchorPos.x, y: 0, z: this.anchorPos.z };

    const { targetFov, totalPullBack } = this.solveDeterministicTarget(
      shuttlePos,
      feetPos,
      playerPos,
      aimTarget,
      dt,
      isClimbing,
      isDeadBall,
    );

    if (this.mode === 'first_person') {
      const fpvBaseFov = this.isMobileLandscapeFraming() ? 54 : 60;
      const fpvMaxPitch =
        this.playMode === 'REALISTIC' ? 44 : this.isMobileLandscapeFraming() ? 17 : 20;
      const posSmoothTau = isDeadBall ? 0.045 : 0.075;
      smoothDampVec3(this.camera.position, this.targetPos, this.camPosVel, posSmoothTau, dt);

      // Keep 1P camera strictly inside inner court & CAMERA_SAFE_BOUNDS (never behind stands or umpire chair)
      const xLim = isDeadBall ? 2.85 : 3.15;
      this.camera.position.x = clamp(this.camera.position.x, -xLim, xLim);
      if (this.facingSign === 1) {
        this.camera.position.z = clamp(this.camera.position.z, -6.85, -0.42);
      } else {
        this.camera.position.z = clamp(this.camera.position.z, 0.42, 6.85);
      }
      clampCameraToArenaSafeBounds(this.camera.position);

      const lookSmoothTau = isDeadBall
        ? 0.04
        : this.playMode === 'REALISTIC'
          ? shuttlePos.y < 2.2
            ? 0.048
            : 0.085
          : isClimbing
            ? 0.08
            : 0.14;
      smoothDampVec3(this.lookAtTarget, this.targetLookAt, this.lookAtVel, lookSmoothTau, dt);

      // Post-smooth hard clamp on pitch (<= +44° in REALISTIC, <= +20° / +17° mobile in ARCADE)
      _nextDir.subVectors(this.lookAtTarget, this.camera.position);
      const lookDist = Math.max(0.5, _nextDir.length());
      _nextDir.divideScalar(lookDist);
      const rawPitchDeg = THREE.MathUtils.radToDeg(Math.asin(clamp(_nextDir.y, -0.999, 0.999)));
      const clampedPitchDeg = clamp(rawPitchDeg, -14, fpvMaxPitch);
      if (Math.abs(clampedPitchDeg - rawPitchDeg) > 1e-4) {
        const clampedRad = THREE.MathUtils.degToRad(clampedPitchDeg);
        const horizLen = Math.max(1e-4, Math.hypot(_nextDir.x, _nextDir.z));
        const horizScale = Math.cos(clampedRad) / horizLen;
        this.lookAtTarget.set(
          this.camera.position.x + _nextDir.x * horizScale * lookDist,
          this.camera.position.y + Math.sin(clampedRad) * lookDist,
          this.camera.position.z + _nextDir.z * horizScale * lookDist,
        );
      }

      this.camera.fov = clamp(
        smoothDampScalar(
          this.camera.fov,
          fpvBaseFov + this.impactPunchFovDeg * 0.5,
          this.fovVel,
          0.1,
          dt,
        ),
        50,
        66,
      );
      this.impactPunchFovDeg *= Math.exp(-dt / 0.065);
      this.impactShakeAmpM *= Math.exp(-dt / 0.055);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.lookAtTarget);
      lockCameraHorizonZeroRoll(this.camera);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.recordTelemetry(shuttlePos, feetPos, 0, isDeadBall ? null : timeToLandSec, isDeadBall);
      return;
    }

    // Record previous look direction for max angular velocity limiting
    _prevDir.subVectors(this.lookAtTarget, this.camera.position);
    if (_prevDir.lengthSq() < 1e-6) {
      _prevDir.set(0, 0, this.facingSign);
    }
    _prevDir.normalize();
    const prevPitch = Math.asin(clamp(_prevDir.y, -0.999, 0.999));

    // Decay impact punch FOV kick & micro-shake exponentially (~140 ms recovery)
    if (Math.abs(this.impactPunchFovDeg) > 0.01) {
      this.impactPunchFovDeg *= Math.exp(-dt / 0.048);
    } else {
      this.impactPunchFovDeg = 0;
    }
    if (this.impactShakeAmpM > 0.0005) {
      this.impactShakeAmpM *= Math.exp(-dt / 0.045);
      this.impactShakePhase += dt * 56;
    } else {
      this.impactShakeAmpM = 0;
    }

    const baseMinFov = this.isMobileLandscapeFraming()
      ? 38
      : this.mode === 'chase'
        ? 46
        : BASE_FOV_DEG;
    const minAllowedFov = Math.max(35, baseMinFov - (this.impactPunchFovDeg < -0.01 ? 2.5 : 0));
    const desiredFovWithPunch = clamp(targetFov + this.impactPunchFovDeg, minAllowedFov, MAX_FOV_DEG);

    // Unified single-pass SmoothDamp on position, lookAtTarget, and FOV
    smoothDampVec3(this.camera.position, this.targetPos, this.camPosVel, smoothTau, dt);
    smoothDampVec3(this.lookAtTarget, this.targetLookAt, this.lookAtVel, smoothTau, dt);
    this.camera.fov = clamp(
      smoothDampScalar(this.camera.fov, desiredFovWithPunch, this.fovVel, smoothTau, dt),
      minAllowedFov,
      MAX_FOV_DEG,
    );

    if (this.impactShakeAmpM > 0.0005) {
      this.camera.position.x += Math.sin(this.impactShakePhase) * this.impactShakeAmpM;
      this.camera.position.y += Math.cos(this.impactShakePhase * 1.3) * this.impactShakeAmpM * 0.65;
    }

    // Angular rate clamp (prevents sudden vertical pitch snaps during non-clipping phases)
    _nextDir.subVectors(this.lookAtTarget, this.camera.position);
    const lookDist = Math.max(1.0, _nextDir.length());
    _nextDir.divideScalar(lookDist);
    const rawPitch = Math.asin(clamp(_nextDir.y, -0.999, 0.999));
    const maxPitchDelta = MAX_LOOK_ANGULAR_RATE_RAD_S * dt;
    if (Math.abs(rawPitch - prevPitch) > maxPitchDelta) {
      const clampedPitch = prevPitch + Math.sign(rawPitch - prevPitch) * maxPitchDelta;
      const horizLen = Math.max(1e-4, Math.hypot(_nextDir.x, _nextDir.z));
      const newHorizScale = Math.cos(clampedPitch) / horizLen;
      this.lookAtTarget.set(
        this.camera.position.x + _nextDir.x * newHorizScale * lookDist,
        this.camera.position.y + Math.sin(clampedPitch) * lookDist,
        this.camera.position.z + _nextDir.z * newHorizScale * lookDist,
      );
    }

    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.lookAtTarget);
    lockCameraHorizonZeroRoll(this.camera);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    // Monotonic lag guard: if fast initial climb exceeds hard NDC bounds before SmoothDamp catches up,
    // advance monotonically toward the already conflict-free target pose (zero oscillation/fighting).
    for (let step = 0; step < 3; step++) {
      _projShuttle.set(shuttlePos.x, shuttlePos.y, shuttlePos.z).project(this.camera);
      _projFeet.set(feetPos.x, feetPos.y, feetPos.z).project(this.camera);

      if (
        _projShuttle.z <= 1 &&
        _projFeet.z <= 1 &&
        _projShuttle.y <= NDC_MAX_Y - 0.002 &&
        Math.abs(_projShuttle.x) <= NDC_MAX_ABS_X - 0.002 &&
        _projFeet.y >= NDC_MIN_FEET_Y + 0.002
      ) {
        break;
      }

      const blend = step === 2 ? 1.0 : 0.45;
      this.camera.position.lerp(this.targetPos, blend);
      this.lookAtTarget.lerp(this.targetLookAt, blend);
      this.camera.fov = this.camera.fov + (targetFov - this.camera.fov) * blend;
      clampCameraToArenaSafeBounds(this.camera.position);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.lookAtTarget);
      lockCameraHorizonZeroRoll(this.camera);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
    }

    // M7.8 P0-1 Final Arena Safe Bounds + Anti-Ceiling Pitch Clamp + Zero-Roll Horizon Lock
    clampCameraToArenaSafeBounds(this.camera.position);
    const maxPitchDeg = shuttlePos.y > 9.5 ? 36 : 16;
    _nextDir.subVectors(this.lookAtTarget, this.camera.position);
    const finalDist = Math.max(1.0, _nextDir.length());
    _nextDir.divideScalar(finalDist);
    const finalPitchDeg = THREE.MathUtils.radToDeg(Math.asin(clamp(_nextDir.y, -0.999, 0.999)));
    const clampedFinalPitchDeg = clamp(finalPitchDeg, -45, maxPitchDeg);
    if (Math.abs(clampedFinalPitchDeg - finalPitchDeg) > 1e-4) {
      const clampedRad = THREE.MathUtils.degToRad(clampedFinalPitchDeg);
      const horizLen = Math.max(1e-4, Math.hypot(_nextDir.x, _nextDir.z));
      const horizScale = Math.cos(clampedRad) / horizLen;
      this.lookAtTarget.set(
        this.camera.position.x + _nextDir.x * horizScale * finalDist,
        this.camera.position.y + Math.sin(clampedRad) * finalDist,
        this.camera.position.z + _nextDir.z * horizScale * finalDist,
      );
    }
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.lookAtTarget);
    lockCameraHorizonZeroRoll(this.camera);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    if (this.controls) {
      this.controls.target.copy(this.lookAtTarget);
    }

    this.recordTelemetry(shuttlePos, feetPos, totalPullBack, null, isDeadBall);
  }

  public getPitchDeg(): number {
    return this.telemetry.pitchDeg;
  }

  private recordTelemetry(
    shuttlePos: Vec3,
    feetPos?: Vec3,
    pullBackM = this.smoothedPullBack,
    timeToLandSec: number | null = null,
    isDeadBall = false,
  ): void {
    _projShuttle.set(shuttlePos.x, shuttlePos.y, shuttlePos.z).project(this.camera);
    let feetY = -0.5;
    if (feetPos) {
      _projFeet.set(feetPos.x, 0, feetPos.z).project(this.camera);
      feetY = _projFeet.y;
    }

    _nextDir.subVectors(this.lookAtTarget, this.camera.position).normalize();
    const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(clamp(_nextDir.y, -0.999, 0.999)));

    const overheadVisible =
      !isDeadBall &&
      this.mode === 'first_person' &&
      timeToLandSec !== null &&
      timeToLandSec > 0.05 &&
      (_projShuttle.y > 0.94 || (_projShuttle.z > 1 && shuttlePos.y > 2.2));
    const overheadNdcX = clamp(
      _projShuttle.z > 1 ? -_projShuttle.x : _projShuttle.x,
      -0.88,
      0.88,
    );

    this.telemetry = {
      shuttleHeightM: shuttlePos.y,
      fovDeg: this.camera.fov,
      shuttleNdcX: _projShuttle.x,
      shuttleNdcY: _projShuttle.y,
      playerFeetNdcY: feetY,
      pullBackM,
      pitchDeg,
      overheadIndicator: overheadVisible
        ? {
            visible: true,
            ndcX: overheadNdcX,
            heightM: shuttlePos.y,
            timeToLandSec,
          }
        : {
            visible: false,
            ndcX: 0,
            heightM: 0,
            timeToLandSec: null,
          },
    };
  }

  public dispose(): void {
    this.controls?.dispose();
  }
}
