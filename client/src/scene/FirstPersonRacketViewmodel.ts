import type { ArcadeWeaponId, RacketModelId } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { buildArcadeWeaponMesh } from './ArcadeWeaponBuilder.js';
import {
  buildProRacketMesh,
  loadEquippedRacketId,
  saveEquippedRacketId,
  type ProRacketBuildResult,
} from './ProRacketBuilder.js';

export type FirstPersonRacketMode = 'racket' | 'clean';

export type FpvSwingStyle = 'forehand' | 'backhand' | 'net_touch';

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
  swingStyle?: FpvSwingStyle;
  isLowDefense?: boolean;
  isServing?: boolean;
}

/**
 * Camera-local badminton racket viewmodel supporting both:
 *  - Pure racket mode (M8 default, zero arm geometry)
 *  - Two-Hand dynamic FPV framing (M9 REALISTIC mode: right hitting arm + left balance arm,
 *    auto-retracting completely outside central 65% viewport on standby).
 */
export class FirstPersonRacketViewmodel {
  public readonly group = new THREE.Group();
  private readonly racketPivot = new THREE.Group();
  private readonly twoHandGroup = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly armDisposables: Array<{ dispose: () => void }> = [];

  private builtRacket: ProRacketBuildResult;
  private racketModelId: RacketModelId = loadEquippedRacketId();
  private arcadeWeaponId: ArcadeWeaponId | null = null;
  private twoHandEnabled = false;

  private mode: FirstPersonRacketMode = loadFirstPersonRacketMode();
  private swayClock = 0;
  private stringFlashRemaining = 0;
  private deadBallSink = 0;
  private standbyRetract = 1;
  private lastPosition = new THREE.Vector3();
  private lastScale = 1.0;

  constructor(camera: THREE.Camera, initialRacketId?: RacketModelId) {
    this.group.name = 'fpv_pure_racket_viewmodel';
    this.group.visible = false;

    if (initialRacketId) {
      this.racketModelId = initialRacketId;
    }
    this.builtRacket = buildProRacketMesh(this.racketModelId, {
      detail: 'viewmodel',
      castShadow: false,
    });
    this.racketPivot.add(this.builtRacket.group);

    this.buildTwoHandArms();
    this.twoHandGroup.visible = false;

    this.group.add(this.racketPivot);
    this.group.add(this.twoHandGroup);
    camera.add(this.group);
  }

  private buildTwoHandArms(): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe2b189, roughness: 0.62, metalness: 0.02 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.72, metalness: 0.05 });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85, metalness: 0.0 });
    const forearmGeo = new THREE.CapsuleGeometry(0.036, 0.22, 4, 8);
    const sleeveGeo = new THREE.CylinderGeometry(0.052, 0.044, 0.14, 10);
    const bandGeo = new THREE.CylinderGeometry(0.039, 0.039, 0.042, 10);
    const handGeo = new THREE.SphereGeometry(0.042, 8, 8);
    handGeo.scale(0.85, 1.0, 1.15);

    this.armDisposables.push(skinMat, sleeveMat, bandMat, forearmGeo, sleeveGeo, bandGeo, handGeo);

    // Right arm attached strictly to racketPivot handle base (no clipping at standby edge)
    const rightForearm = new THREE.Mesh(forearmGeo, skinMat);
    rightForearm.name = 'fpv_right_forearm';
    rightForearm.position.set(0.04, -0.1, 0.08);
    rightForearm.rotation.set(0.75, 0.0, -0.26);
    const rightBand = new THREE.Mesh(bandGeo, bandMat);
    rightBand.position.set(0.015, -0.02, 0.015);
    rightBand.rotation.set(0.75, 0.0, -0.26);
    const rightSleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
    rightSleeve.position.set(0.085, -0.22, 0.17);
    rightSleeve.rotation.set(0.75, 0.0, -0.26);
    const rightHand = new THREE.Mesh(handGeo, skinMat);
    rightHand.position.set(0.0, 0.05, 0.0);
    this.racketPivot.add(rightForearm, rightBand, rightSleeve, rightHand);
    rightForearm.visible = false;
    rightBand.visible = false;
    rightSleeve.visible = false;
    rightHand.visible = false;
    this.twoHandGroup.userData.rightParts = [rightForearm, rightBand, rightSleeve, rightHand];

    // Left balance arm (sits on bottom-left edge, raises forward on defense / backhand / net touch)
    this.leftArmPivot.name = 'fpv_left_balance_arm';
    const leftForearm = new THREE.Mesh(forearmGeo, skinMat);
    leftForearm.position.set(-0.08, -0.1, 0.08);
    leftForearm.rotation.set(0.78, 0.12, 0.34);
    const leftBand = new THREE.Mesh(bandGeo, bandMat);
    leftBand.position.set(-0.03, -0.01, 0.01);
    leftBand.rotation.set(0.78, 0.12, 0.34);
    const leftSleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
    leftSleeve.position.set(-0.14, -0.22, 0.17);
    leftSleeve.rotation.set(0.78, 0.12, 0.34);
    const leftHand = new THREE.Mesh(handGeo, skinMat);
    leftHand.position.set(0.0, 0.05, -0.02);
    this.leftArmPivot.add(leftForearm, leftBand, leftSleeve, leftHand);
    this.twoHandGroup.add(this.leftArmPivot);
  }

  public setTwoHandEnabled(enabled: boolean): void {
    this.twoHandEnabled = enabled;
    const rightParts = (this.twoHandGroup.userData.rightParts ?? []) as THREE.Object3D[];
    for (const p of rightParts) {
      p.visible = enabled;
    }
    this.twoHandGroup.visible = enabled;
  }

  public isTwoHandEnabled(): boolean {
    return this.twoHandEnabled;
  }

  private rebuildEquipmentMesh(): void {
    this.racketPivot.remove(this.builtRacket.group);
    this.builtRacket.dispose();
    if (this.arcadeWeaponId) {
      this.builtRacket = buildArcadeWeaponMesh(this.arcadeWeaponId, {
        detail: 'viewmodel',
        castShadow: false,
      });
    } else {
      this.builtRacket = buildProRacketMesh(this.racketModelId, {
        detail: 'viewmodel',
        castShadow: false,
      });
    }
    this.racketPivot.add(this.builtRacket.group);
  }

  public setRacketModel(id: RacketModelId): void {
    const saved = saveEquippedRacketId(id);
    if (saved === this.racketModelId && this.arcadeWeaponId === null) {
      return;
    }
    this.racketModelId = saved;
    if (this.arcadeWeaponId === null) {
      this.rebuildEquipmentMesh();
    }
  }

  public setArcadeWeapon(weaponId: ArcadeWeaponId | null): void {
    if (weaponId === this.arcadeWeaponId) {
      return;
    }
    this.arcadeWeaponId = weaponId;
    this.rebuildEquipmentMesh();
  }

  public getArcadeWeapon(): ArcadeWeaponId | null {
    return this.arcadeWeaponId;
  }

  public getRacketModel(): RacketModelId {
    return this.racketModelId;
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
    const breathX = Math.sin(this.swayClock) * 0.005;
    const breathY = Math.cos(this.swayClock * 2) * 0.004;

    const isActiveAction =
      state.swingTimer > 0 ||
      state.isCharging ||
      Boolean(state.isLowDefense) ||
      Boolean(state.isServing);
    const targetRetract = isActiveAction ? 0 : 1;
    // Fast rise on serve/swing & fast retract <= 220 ms back below screen bottom edge
    const retractRate = isActiveAction ? 26 : 22;
    this.standbyRetract += (targetRetract - this.standbyRetract) * Math.min(1, dt * retractRate);

    // Standby sits cleanly outside central 65% viewport (|ndcX| <= 0.35 && |ndcY| <= 0.35)
    // Active serve/charge/swing sweeps smoothly into clear foreground framing
    const scale = state.isTouchMode ? 0.68 : 1.0;
    const standbyX = state.isTouchMode ? 0.58 : 0.56;
    const standbyY = (state.isTouchMode ? -0.46 : -0.62) - (this.twoHandEnabled ? 0.24 : 0);
    const standbyZ = -0.68;

    const activeBlend = 1 - this.standbyRetract;
    const activeBaseX = state.isTouchMode ? 0.34 : 0.36;
    const activeBaseY = state.isTouchMode ? -0.24 : -0.26;
    const activeBaseZ = -0.62;

    const baseX = standbyX + (activeBaseX - standbyX) * activeBlend;
    const baseY =
      standbyY + (activeBaseY - standbyY) * activeBlend - this.deadBallSink * 0.45;
    const baseZ = standbyZ + (activeBaseZ - standbyZ) * activeBlend;

    this.group.scale.setScalar(scale);
    this.group.position.set(baseX + breathX, baseY + breathY, baseZ);
    this.lastPosition.copy(this.group.position);
    this.lastScale = scale;

    if (state.isSweetFlash) {
      this.stringFlashRemaining = 0.14;
    } else if (this.stringFlashRemaining > 0) {
      this.stringFlashRemaining = Math.max(0, this.stringFlashRemaining - dt);
    }

    this.builtRacket.setStringFlash(this.stringFlashRemaining > 0 ? this.stringFlashRemaining / 0.14 : 0);

    const style = state.swingStyle ?? 'forehand';
    if (state.swingTimer > 0) {
      // Smooth sweep completing & retracting within <= 220 ms
      const progress = Math.max(0, Math.min(1, 1 - state.swingTimer / 0.22));
      const arc = Math.sin(progress * Math.PI);
      if (style === 'backhand') {
        this.racketPivot.rotation.set(-0.2 - arc * 0.85, -0.3 + arc * 0.92, -0.25 - arc * 0.35);
        this.racketPivot.position.set(-0.34 * arc, 0.18 * arc, -0.06 * arc);
      } else if (style === 'net_touch') {
        this.racketPivot.rotation.set(-0.5 - arc * 0.32, 0.12 - arc * 0.2, 0.1 + arc * 0.18);
        this.racketPivot.position.set(-0.14 * arc, 0.16 * arc, -0.14 * arc);
      } else {
        this.racketPivot.rotation.set(-0.26 - arc * 0.92, 0.26 - arc * 0.58, 0.18 + arc * 0.34);
        this.racketPivot.position.set(-arc * 0.28, arc * 0.18, -arc * 0.08);
      }
      if (this.twoHandEnabled) {
        this.leftArmPivot.position.set(-0.72 - arc * 0.08, 0.06 + arc * 0.22, 0.02 - arc * 0.1);
        this.leftArmPivot.rotation.set(0.18 + arc * 0.24, 0.38, -0.28);
      }
    } else if (state.isCharging) {
      const pull = Math.min(1, Math.max(0, state.chargeLevel));
      this.racketPivot.rotation.set(-0.18 + pull * 0.32, 0.28 + pull * 0.2, 0.16 - pull * 0.12);
      this.racketPivot.position.set(0.02 * pull, 0.06 * pull, 0.04 * pull);
      if (this.twoHandEnabled) {
        this.leftArmPivot.position.set(-0.68, 0.06 + pull * 0.16, 0.04 - pull * 0.1);
        this.leftArmPivot.rotation.set(0.1 + pull * 0.2, 0.42, -0.2);
      }
    } else if (state.isServing) {
      this.racketPivot.rotation.set(-0.34, 0.18, 0.12);
      this.racketPivot.position.set(-0.08, 0.06, -0.04);
      if (this.twoHandEnabled) {
        this.leftArmPivot.position.set(-0.64, 0.1, -0.06);
        this.leftArmPivot.rotation.set(0.22, 0.42, -0.18);
      }
    } else if (state.isLowDefense && this.twoHandEnabled) {
      this.racketPivot.rotation.set(-0.32, 0.18, 0.24);
      this.racketPivot.position.set(-0.1, 0.14, -0.05);
      this.leftArmPivot.position.set(-0.7, 0.14, -0.06);
      this.leftArmPivot.rotation.set(0.26, 0.34, -0.18);
    } else {
      this.racketPivot.rotation.set(-0.22, 0.24, 0.18);
      this.racketPivot.position.set(0, 0, 0);
      if (this.twoHandEnabled) {
        // Retracted cleanly to bottom-left outer edge well outside central 65%
        this.leftArmPivot.position.set(-1.16, -0.24, 0.1);
        this.leftArmPivot.rotation.set(-0.12, 0.28, -0.35);
      }
    }
  }

  public dispose(): void {
    this.group.parent?.remove(this.group);
    this.builtRacket.dispose();
    for (const d of this.armDisposables) {
      d.dispose();
    }
  }
}
