import {
  BWF_COURT,
  UNIVERSAL_CHARGE_FULL_SEC,
  type ShotIntent,
  type TacticalShotCategory,
  type Vec3,
} from '@aeroshuttle/shared';
import type { TouchInputController } from './TouchInputController.js';

export interface PlayerFrameInput {
  moveX: number;
  moveZ: number;
  splitStepPressed: boolean;
  lungePressed: boolean;
  divePressed: boolean;
  jumpPressed: boolean;
  holdIntent: ShotIntent | null;
  releaseIntent: ShotIntent | null;
  holdCategory?: TacticalShotCategory | null;
  releaseCategory?: TacticalShotCategory | null;
  chargeLevel?: number;
  isHoldRelease?: boolean;
  feintSwitched?: boolean;
  holdDurationSec: number;
  sliceVelocity: Vec3;
  aimTarget: Vec3;
  touchAimActive?: boolean;
  inputDeviceMode?: 'DESKTOP' | 'TOUCH';
  ultimatePressed?: boolean;
  gamepadConnected: boolean;
}

export interface InputEventTargetLike {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
}

export interface WindowEventTargetLike {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface DocumentEventTargetLike extends WindowEventTargetLike {
  hidden?: boolean;
}

export interface InputManagerOptions {
  windowTarget?: WindowEventTargetLike | null;
  documentTarget?: DocumentEventTargetLike | null;
  nowProvider?: () => number;
}

interface MouseMoveSample {
  t: number;
  worldX: number;
  worldZ: number;
}

interface ButtonBinding {
  category: TacticalShotCategory;
  intent: ShotIntent;
}

interface ActiveChargeChannel {
  source: 'mouse' | 'key';
  code: number | string;
  category: TacticalShotCategory;
  intent: ShotIntent;
  startMs: number;
  switchedFromHold: boolean;
}

const MOUSE_BUTTON_BINDINGS: Record<number, ButtonBinding> = {
  0: { category: 'ATTACK', intent: 'attack' },
  1: { category: 'CLEAR_LIFT', intent: 'defense' },
  2: { category: 'TRANSITION_NET', intent: 'control' },
  3: { category: 'TRANSITION_NET', intent: 'net_shot' },
  4: { category: 'TRANSITION_NET', intent: 'net_shot' },
};

const KEY_BINDINGS: Record<string, ButtonBinding> = {
  KeyF: { category: 'CLEAR_LIFT', intent: 'defense' },
  KeyX: { category: 'TRANSITION_NET', intent: 'net_shot' },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class InputManager {
  private readonly targetEl: InputEventTargetLike;
  private readonly winTarget: WindowEventTargetLike | null;
  private readonly docTarget: DocumentEventTargetLike | null;
  private readonly nowProvider: () => number;

  private readonly keysDown = new Set<string>();
  private splitEdgeQueued = false;
  private lungeEdgeQueued = false;
  private diveEdgeQueued = false;
  private jumpEdgeQueued = false;
  private ultimateEdgeQueued = false;

  private activeChannel: ActiveChargeChannel | null = null;
  private queuedReleaseIntent: ShotIntent | null = null;
  private queuedReleaseCategory: TacticalShotCategory | null = null;
  private queuedHoldDurationSec = 0;
  private queuedChargeLevel = 0;
  private queuedIsHoldRelease = false;
  private queuedFeintSwitched = false;

  private ndcX = 0;
  private ndcY = 0.15;
  private cameraFacingSign: 1 | -1 = 1;
  private aimWorld: Vec3 = { x: 0, y: 0, z: 4.5 };
  private readonly dragSamples: MouseMoveSample[] = [];
  private prevGamepadButtons: boolean[] = [];
  private touchController: TouchInputController | null = null;
  private inputDeviceMode: 'DESKTOP' | 'TOUCH' = 'DESKTOP';
  private disposed = false;

  constructor(targetEl: InputEventTargetLike, options: InputManagerOptions = {}) {
    this.targetEl = targetEl;
    this.winTarget =
      options.windowTarget !== undefined
        ? options.windowTarget
        : typeof window !== 'undefined'
          ? window
          : null;
    this.docTarget =
      options.documentTarget !== undefined
        ? options.documentTarget
        : typeof document !== 'undefined'
          ? document
          : null;
    this.nowProvider = options.nowProvider ?? (() => performance.now());

    this.winTarget?.addEventListener('keydown', this.onKeyDown as EventListener);
    this.winTarget?.addEventListener('keyup', this.onKeyUp as EventListener);
    this.winTarget?.addEventListener('pointerup', this.onPointerUp as EventListener);
    this.winTarget?.addEventListener('pointercancel', this.onCancelReset as EventListener);
    this.winTarget?.addEventListener('blur', this.onCancelReset as EventListener);
    this.docTarget?.addEventListener('visibilitychange', this.onVisibilityChange as EventListener);

    targetEl.addEventListener('pointermove', this.onPointerMove as EventListener);
    targetEl.addEventListener('pointerdown', this.onPointerDown as EventListener);
    targetEl.addEventListener('pointercancel', this.onCancelReset as EventListener);
    targetEl.addEventListener('mousedown', this.onNativeMouseDown as EventListener);
    targetEl.addEventListener('auxclick', this.onNativeAuxClick as EventListener);
    targetEl.addEventListener('contextmenu', this.onContextMenu as EventListener);
  }

  public attachTouchController(controller: TouchInputController | null): void {
    this.touchController = controller;
    this.inputDeviceMode = controller ? 'TOUCH' : 'DESKTOP';
    if (controller) {
      controller.setCameraFacingSign(this.cameraFacingSign);
    }
  }

  public setInputDeviceMode(mode: 'DESKTOP' | 'TOUCH'): void {
    this.inputDeviceMode = mode;
  }

  public getTouchController(): TouchInputController | null {
    return this.touchController;
  }

  public getMouseNdc(): { x: number; y: number } {
    return { x: this.ndcX, y: this.ndcY };
  }

  public setCameraFacingSign(sign: 1 | -1): void {
    if (this.cameraFacingSign !== sign) {
      this.cameraFacingSign = sign;
      this.aimWorld = { x: -this.aimWorld.x, y: 0, z: sign * 4.5 };
    }
    this.touchController?.setCameraFacingSign(sign);
  }

  public setProjectedAimWorld(worldX: number, worldZ: number): void {
    const clampedX = Math.max(
      -BWF_COURT.SINGLES_HALF_WIDTH,
      Math.min(BWF_COURT.SINGLES_HALF_WIDTH, worldX),
    );
    const minZ = this.cameraFacingSign > 0 ? 0.35 : -BWF_COURT.HALF_COURT_LENGTH;
    const maxZ = this.cameraFacingSign > 0 ? BWF_COURT.HALF_COURT_LENGTH : -0.35;
    const clampedZ = Math.max(minZ, Math.min(maxZ, worldZ));
    this.aimWorld = { x: clampedX, y: 0, z: clampedZ };

    const now = this.nowProvider();
    this.dragSamples.push({ t: now, worldX: clampedX, worldZ: clampedZ });
    while (this.dragSamples.length > 0 && now - this.dragSamples[0].t > 90) {
      this.dragSamples.shift();
    }
  }

  public cancelActiveCharge(): void {
    this.activeChannel = null;
    this.queuedReleaseIntent = null;
    this.queuedReleaseCategory = null;
    this.queuedHoldDurationSec = 0;
    this.queuedChargeLevel = 0;
    this.queuedIsHoldRelease = false;
    this.queuedFeintSwitched = false;
    this.touchController?.cancelActiveCharge();
  }

  public resetAllInputs(): void {
    this.keysDown.clear();
    this.splitEdgeQueued = false;
    this.lungeEdgeQueued = false;
    this.diveEdgeQueued = false;
    this.jumpEdgeQueued = false;
    this.ultimateEdgeQueued = false;
    this.cancelActiveCharge();
    this.touchController?.resetAll();
  }

  private beginChargeChannel(source: 'mouse' | 'key', code: number | string, binding: ButtonBinding): void {
    const switchedFromHold = this.activeChannel !== null;
    // Mutual exclusion: pressing another tactical button cleanly replaces active channel without firing old shot
    this.activeChannel = {
      source,
      code,
      category: binding.category,
      intent: binding.intent,
      startMs: this.nowProvider(),
      switchedFromHold,
    };
  }

  private endChargeChannel(source: 'mouse' | 'key', code: number | string): void {
    if (!this.activeChannel || this.activeChannel.source !== source || this.activeChannel.code !== code) {
      return;
    }
    const holdDurationSec = Math.max(0, (this.nowProvider() - this.activeChannel.startMs) / 1000);
    const chargeLevel = clamp(holdDurationSec / UNIVERSAL_CHARGE_FULL_SEC, 0, 1);

    this.queuedHoldDurationSec = holdDurationSec;
    this.queuedChargeLevel = chargeLevel;
    this.queuedReleaseIntent = this.activeChannel.intent;
    this.queuedReleaseCategory = this.activeChannel.category;
    this.queuedIsHoldRelease = holdDurationSec >= 0.15 || this.activeChannel.switchedFromHold;
    this.queuedFeintSwitched = this.activeChannel.switchedFromHold;
    this.activeChannel = null;
  }

  private computeSliceVelocity(): Vec3 {
    if (this.dragSamples.length < 2) {
      return { x: 0, y: 0, z: 0 };
    }
    const first = this.dragSamples[0];
    const last = this.dragSamples[this.dragSamples.length - 1];
    const dtSec = Math.max(0.016, (last.t - first.t) / 1000);
    return {
      x: clamp((last.worldX - first.worldX) / dtSec, -5, 5),
      y: 0,
      z: clamp((last.worldZ - first.worldZ) / dtSec, -5, 5),
    };
  }

  private readonly onCancelReset = (): void => {
    this.resetAllInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (this.docTarget?.hidden) {
      this.resetAllInputs();
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onNativeMouseDown = (e: MouseEvent): void => {
    // Block native middle-button auto-scroll icon and browser back/forward side-button behavior
    if (e.button === 1 || e.button === 2 || e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
  };

  private readonly onNativeAuxClick = (e: MouseEvent): void => {
    if (e.button === 1 || e.button === 2 || e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const rect = this.targetEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    this.ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.touchController && e.pointerType === 'touch') {
      return;
    }
    const binding = MOUSE_BUTTON_BINDINGS[e.button];
    if (!binding) {
      return;
    }
    if (e.button !== 0) {
      e.preventDefault();
    }
    this.beginChargeChannel('mouse', e.button, binding);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!MOUSE_BUTTON_BINDINGS[e.button]) {
      return;
    }
    this.endChargeChannel('mouse', e.button);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return;
    }
    if (e.repeat) {
      return;
    }

    this.keysDown.add(e.code);

    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      const moving =
        this.keysDown.has('KeyW') ||
        this.keysDown.has('KeyS') ||
        this.keysDown.has('KeyA') ||
        this.keysDown.has('KeyD') ||
        this.keysDown.has('ArrowUp') ||
        this.keysDown.has('ArrowDown') ||
        this.keysDown.has('ArrowLeft') ||
        this.keysDown.has('ArrowRight');
      if (moving) {
        this.lungeEdgeQueued = true;
      } else {
        this.splitEdgeQueued = true;
      }
    } else if (e.code === 'KeyE') {
      this.diveEdgeQueued = true;
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.jumpEdgeQueued = true;
    } else if (e.code === 'KeyQ') {
      this.splitEdgeQueued = true;
    } else if (e.code === 'KeyZ') {
      this.ultimateEdgeQueued = true;
    } else if (KEY_BINDINGS[e.code]) {
      this.beginChargeChannel('key', e.code, KEY_BINDINGS[e.code]);
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
    if (KEY_BINDINGS[e.code]) {
      this.endChargeChannel('key', e.code);
    }
  };

  public consumeFrameInput(): PlayerFrameInput {
    // Camera is at -Z looking toward +Z:
    // Screen Up (W) = +Z, Screen Down (S) = -Z, Screen Left (A) = +X, Screen Right (D) = -X
    let moveX = 0;
    let moveZ = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) moveX += this.cameraFacingSign;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) moveX -= this.cameraFacingSign;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) moveZ += this.cameraFacingSign;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) moveZ -= this.cameraFacingSign;

    let splitStepPressed = this.splitEdgeQueued;
    let lungePressed = this.lungeEdgeQueued;
    let divePressed = this.diveEdgeQueued;
    let jumpPressed = this.jumpEdgeQueued;
    let ultimatePressed = this.ultimateEdgeQueued;

    this.splitEdgeQueued = false;
    this.lungeEdgeQueued = false;
    this.diveEdgeQueued = false;
    this.jumpEdgeQueued = false;
    this.ultimateEdgeQueued = false;

    let releaseIntent = this.queuedReleaseIntent;
    let releaseCategory = this.queuedReleaseCategory;
    let holdDurationSec = this.queuedHoldDurationSec;
    let chargeLevel = this.queuedChargeLevel;
    let isHoldRelease = this.queuedIsHoldRelease;
    const feintSwitched = this.queuedFeintSwitched;

    this.queuedReleaseIntent = null;
    this.queuedReleaseCategory = null;
    this.queuedHoldDurationSec = 0;
    this.queuedChargeLevel = 0;
    this.queuedIsHoldRelease = false;
    this.queuedFeintSwitched = false;

    let holdIntent = this.activeChannel?.intent ?? null;
    let holdCategory = this.activeChannel?.category ?? null;
    if (this.activeChannel) {
      holdDurationSec = Math.max(0, (this.nowProvider() - this.activeChannel.startMs) / 1000);
      chargeLevel = clamp(holdDurationSec / UNIVERSAL_CHARGE_FULL_SEC, 0, 1);
      isHoldRelease = false;
    }

    // Optional Gamepad polling
    let gamepadConnected = false;
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads?.[0];
    if (pad && pad.connected) {
      gamepadConnected = true;
      const lx = Math.abs(pad.axes[0] ?? 0) > 0.16 ? -(pad.axes[0] ?? 0) * this.cameraFacingSign : 0;
      const lz = Math.abs(pad.axes[1] ?? 0) > 0.16 ? -(pad.axes[1] ?? 0) * this.cameraFacingSign : 0;
      if (Math.hypot(lx, lz) > 0.15) {
        moveX = lx;
        moveZ = lz;
      }

      const rx = pad.axes[2] ?? 0;
      const ry = pad.axes[3] ?? 0;
      if (Math.hypot(rx, ry) > 0.2) {
        this.aimWorld = {
          x: -rx * this.cameraFacingSign * BWF_COURT.SINGLES_HALF_WIDTH,
          y: 0,
          z: this.cameraFacingSign * (3.6 - ry * 2.8),
        };
      }

      const btn = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
      const justPressed = (idx: number) => btn(idx) && !this.prevGamepadButtons[idx];

      if (justPressed(4)) splitStepPressed = true; // LB / L1
      if (justPressed(5)) {
        if (Math.hypot(moveX, moveZ) > 0.35) lungePressed = true;
        else jumpPressed = true;
      }
      if (justPressed(2)) {
        releaseIntent = 'attack';
        releaseCategory = 'ATTACK';
      }
      if (justPressed(1)) {
        releaseIntent = 'net_shot';
        releaseCategory = 'TRANSITION_NET';
      }
      if (justPressed(0)) {
        releaseIntent = 'defense';
        releaseCategory = 'CLEAR_LIFT';
      }
      if (justPressed(3)) divePressed = true; // Y / Triangle

      this.prevGamepadButtons = pad.buttons.map((b) => b.pressed);
    }

    let sliceVelocity = this.computeSliceVelocity();
    let aimTarget = this.aimWorld;
    let touchAimActive = false;

    if (this.touchController) {
      const tf = this.touchController.consumeTouchFrame(this.nowProvider());
      if (tf.hasJoystickMove) {
        moveX = tf.moveX;
        moveZ = tf.moveZ;
      }
      if (tf.splitStepPressed) splitStepPressed = true;
      if (tf.lungePressed) lungePressed = true;
      if (tf.divePressed) divePressed = true;
      if (tf.jumpPressed) jumpPressed = true;
      if (tf.ultimatePressed) ultimatePressed = true;
      if (tf.holdIntent !== null) {
        holdIntent = tf.holdIntent;
        holdCategory = tf.holdCategory;
        holdDurationSec = tf.holdDurationSec;
        chargeLevel = tf.chargeLevel;
        isHoldRelease = false;
        sliceVelocity = tf.sliceVelocity;
      }
      if (tf.releaseIntent !== null) {
        releaseIntent = tf.releaseIntent;
        releaseCategory = tf.releaseCategory;
        holdDurationSec = tf.holdDurationSec;
        chargeLevel = tf.chargeLevel;
        isHoldRelease = tf.isHoldRelease;
        sliceVelocity = tf.sliceVelocity;
      }
      if (tf.hasAimOverride) {
        aimTarget = tf.aimTarget;
        this.aimWorld = tf.aimTarget;
        touchAimActive = true;
      }
    }

    return {
      moveX,
      moveZ,
      splitStepPressed,
      lungePressed,
      divePressed,
      jumpPressed,
      holdIntent,
      releaseIntent,
      holdCategory,
      releaseCategory,
      chargeLevel,
      isHoldRelease,
      feintSwitched,
      holdDurationSec,
      sliceVelocity,
      aimTarget,
      touchAimActive,
      inputDeviceMode: this.touchController ? 'TOUCH' : this.inputDeviceMode,
      ultimatePressed,
      gamepadConnected,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.winTarget?.removeEventListener('keydown', this.onKeyDown as EventListener);
    this.winTarget?.removeEventListener('keyup', this.onKeyUp as EventListener);
    this.winTarget?.removeEventListener('pointerup', this.onPointerUp as EventListener);
    this.winTarget?.removeEventListener('pointercancel', this.onCancelReset as EventListener);
    this.winTarget?.removeEventListener('blur', this.onCancelReset as EventListener);
    this.docTarget?.removeEventListener('visibilitychange', this.onVisibilityChange as EventListener);

    this.targetEl.removeEventListener('pointermove', this.onPointerMove as EventListener);
    this.targetEl.removeEventListener('pointerdown', this.onPointerDown as EventListener);
    this.targetEl.removeEventListener('pointercancel', this.onCancelReset as EventListener);
    this.targetEl.removeEventListener('mousedown', this.onNativeMouseDown as EventListener);
    this.targetEl.removeEventListener('auxclick', this.onNativeAuxClick as EventListener);
    this.targetEl.removeEventListener('contextmenu', this.onContextMenu as EventListener);
  }
}
