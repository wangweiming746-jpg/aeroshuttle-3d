import * as THREE from 'three';

export type FirstPersonRacketMode = 'racket' | 'clean';

const STORAGE_KEY = 'aeroshuttle.fpvRacketMode.v1';

export function loadFirstPersonRacketMode(): FirstPersonRacketMode {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'racket';
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'clean' ? 'clean' : 'racket';
  } catch {
    return 'racket';
  }
}

export function saveFirstPersonRacketMode(mode: FirstPersonRacketMode): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export interface FirstPersonRacketUpdate {
  visible: boolean;
  isTouchMode: boolean;
  isCharging: boolean;
  chargeLevel: number;
  swingTimer: number;
  isSweetFlash: boolean;
  isDeadBallOrModal?: boolean;
}

/**
 * Pure camera-local badminton racket Viewmodel (isometric graphite frame, translucent string bed,
 * slender shaft & wrapped grip — strictly ZERO arm/sleeve/shoulder geometry to eliminate near-plane clipping).
 */
export class FirstPersonRacketViewmodel {
  public readonly group = new THREE.Group();
  private readonly racketPivot = new THREE.Group();
  private readonly stringMat: THREE.MeshBasicMaterial;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private mode: FirstPersonRacketMode = loadFirstPersonRacketMode();
  private swayClock = 0;
  private stringFlashRemaining = 0;
  private deadBallSink = 0;
  private lastPosition = new THREE.Vector3();
  private lastScale = 1.0;

  constructor(camera: THREE.Camera) {
    this.group.name = 'fpv_pure_racket_viewmodel';
    this.group.visible = false;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.32,
      metalness: 0.25,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.35,
      metalness: 0.45,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.85,
      metalness: 0.05,
    });
    const coneMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.5,
    });
    this.stringMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.42,
      wireframe: true,
      depthWrite: false,
    });
    this.disposables.push(frameMat, accentMat, gripMat, coneMat, this.stringMat);

    // Handle grip (18 cm)
    const gripGeo = new THREE.CylinderGeometry(0.013, 0.0145, 0.18, 12);
    const grip = new THREE.Mesh(gripGeo, gripMat);
    grip.position.set(0, 0.09, 0);
    this.racketPivot.add(grip);

    // Conical cap
    const capGeo = new THREE.CylinderGeometry(0.006, 0.0125, 0.032, 10);
    const cap = new THREE.Mesh(capGeo, coneMat);
    cap.position.set(0, 0.195, 0);
    this.racketPivot.add(cap);

    // Slender graphite shaft
    const shaftGeo = new THREE.CylinderGeometry(0.004, 0.0045, 0.23, 10);
    const shaft = new THREE.Mesh(shaftGeo, frameMat);
    shaft.position.set(0, 0.325, 0);
    this.racketPivot.add(shaft);

    // T-joint
    const tJointGeo = new THREE.BoxGeometry(0.032, 0.016, 0.012);
    const tJoint = new THREE.Mesh(tJointGeo, accentMat);
    tJoint.position.set(0, 0.442, 0);
    this.racketPivot.add(tJoint);

    // Isometric square-oval carbon head
    const headShape = new THREE.Shape();
    const rx = 0.105;
    const ry = 0.132;
    headShape.moveTo(0, -ry);
    headShape.bezierCurveTo(rx * 0.85, -ry, rx, -ry * 0.48, rx, 0);
    headShape.bezierCurveTo(rx, ry * 0.65, rx * 0.72, ry, 0, ry);
    headShape.bezierCurveTo(-rx * 0.72, ry, -rx, ry * 0.65, -rx, 0);
    headShape.bezierCurveTo(-rx, -ry * 0.48, -rx * 0.85, -ry, 0, -ry);

    const frameCurve = new THREE.CatmullRomCurve3(
      headShape.getPoints(32).map((p) => new THREE.Vector3(p.x, p.y, 0)),
      true,
    );
    const headGeo = new THREE.TubeGeometry(frameCurve, 40, 0.0055, 8, true);
    const headMesh = new THREE.Mesh(headGeo, frameMat);
    headMesh.position.set(0, 0.574, 0);
    this.racketPivot.add(headMesh);

    const stringGeo = new THREE.PlaneGeometry(0.18, 0.225, 10, 12);
    const stringMesh = new THREE.Mesh(stringGeo, this.stringMat);
    stringMesh.position.set(0, 0.574, 0);
    this.racketPivot.add(stringMesh);

    this.disposables.push(gripGeo, capGeo, shaftGeo, tJointGeo, headGeo, stringGeo);

    this.group.add(this.racketPivot);
    camera.add(this.group);
  }

  public setMode(mode: FirstPersonRacketMode): void {
    this.mode = mode;
    saveFirstPersonRacketMode(mode);
  }

  public getMode(): FirstPersonRacketMode {
    return this.mode;
  }

  public getAnchorSnapshot(): { position: THREE.Vector3; scale: number; visible: boolean } {
    return {
      position: this.lastPosition.clone(),
      scale: this.lastScale,
      visible: this.group.visible,
    };
  }

  public update(deltaSec: number, state: FirstPersonRacketUpdate): void {
    const dt = Math.max(0, Math.min(0.1, deltaSec));
    const targetSink = state.isDeadBallOrModal ? 1 : 0;
    this.deadBallSink += (targetSink - this.deadBallSink) * Math.min(1, dt * 16);
    if (!state.isDeadBallOrModal && targetSink === 0 && this.deadBallSink < 0.02) {
      this.deadBallSink = 0;
    }

    const shouldShow =
      state.visible &&
      this.mode === 'racket' &&
      !(state.isDeadBallOrModal && this.deadBallSink >= 0.85);
    this.group.visible = shouldShow;
    if (!shouldShow) {
      return;
    }

    this.swayClock += dt * 2.0;
    const breathX = Math.sin(this.swayClock) * 0.006;
    const breathY = Math.cos(this.swayClock * 2) * 0.005;

    // P0-1: Standby racket tucked diagonally at bottom-right edge strictly outside central 60% viewport
    const scale = state.isTouchMode ? 0.68 : 1.0;
    const baseX = state.isTouchMode ? 0.58 : 0.56;
    const baseY = (state.isTouchMode ? -0.46 : -0.6) - this.deadBallSink * 0.45;
    const baseZ = -0.68;

    this.group.scale.setScalar(scale);
    this.group.position.set(baseX + breathX, baseY + breathY, baseZ);
    this.lastPosition.copy(this.group.position);
    this.lastScale = scale;

    if (state.isSweetFlash) {
      this.stringFlashRemaining = 0;
    } else if (this.stringFlashRemaining > 0) {
      this.stringFlashRemaining = 0;
    }

    this.stringMat.color.setHex(0xf1f5f9);
    this.stringMat.opacity = 0.4;

    if (state.swingTimer > 0) {
      // Quick diagonal strike sweep returning to bottom-right edge within <= 220 ms
      const progress = Math.max(0, Math.min(1, 1 - state.swingTimer / 0.22));
      const arc = Math.sin(progress * Math.PI);
      this.racketPivot.rotation.set(-0.26 - arc * 0.92, 0.26 - arc * 0.58, 0.18 + arc * 0.34);
      this.racketPivot.position.set(-arc * 0.22, arc * 0.14, -arc * 0.08);
    } else if (state.isCharging) {
      const pull = Math.min(1, Math.max(0, state.chargeLevel));
      this.racketPivot.rotation.set(-0.18 + pull * 0.32, 0.28 + pull * 0.2, 0.16 - pull * 0.12);
      this.racketPivot.position.set(0.02 * pull, 0.03 * pull, 0.04 * pull);
    } else {
      this.racketPivot.rotation.set(-0.22, 0.24, 0.18);
      this.racketPivot.position.set(0, 0, 0);
    }
  }

  public dispose(): void {
    this.group.parent?.remove(this.group);
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
