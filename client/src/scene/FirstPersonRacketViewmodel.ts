import type { RacketModelId } from '@aeroshuttle/shared';
import * as THREE from 'three';
import {
  buildProRacketMesh,
  loadEquippedRacketId,
  saveEquippedRacketId,
  type ProRacketBuildResult,
} from './ProRacketBuilder.js';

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
  private builtRacket: ProRacketBuildResult;
  private racketModelId: RacketModelId = loadEquippedRacketId();

  private mode: FirstPersonRacketMode = loadFirstPersonRacketMode();
  private swayClock = 0;
  private stringFlashRemaining = 0;
  private deadBallSink = 0;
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

    this.group.add(this.racketPivot);
    camera.add(this.group);
  }

  public setRacketModel(id: RacketModelId): void {
    const saved = saveEquippedRacketId(id);
    if (saved === this.racketModelId) {
      return;
    }
    this.racketModelId = saved;
    this.racketPivot.remove(this.builtRacket.group);
    this.builtRacket.dispose();
    this.builtRacket = buildProRacketMesh(saved, {
      detail: 'viewmodel',
      castShadow: false,
    });
    this.racketPivot.add(this.builtRacket.group);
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
      this.stringFlashRemaining = 0.14;
    } else if (this.stringFlashRemaining > 0) {
      this.stringFlashRemaining = Math.max(0, this.stringFlashRemaining - dt);
    }

    this.builtRacket.setStringFlash(this.stringFlashRemaining > 0 ? this.stringFlashRemaining / 0.14 : 0);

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
    this.builtRacket.dispose();
  }
}
