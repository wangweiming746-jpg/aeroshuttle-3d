import {
  BWF_COURT,
  UNIVERSAL_CHARGE_FULL_SEC,
  type MatchMode,
  type ShotIntent,
  type TacticalShotCategory,
  type Vec3,
} from '@aeroshuttle/shared';

export type InputModePreference = 'auto' | 'desktop' | 'touch';
export type EffectiveInputMode = 'desktop' | 'touch';
export type InputDeviceMode = 'DESKTOP' | 'TOUCH';

export interface DeviceEnvProbe {
  matchMedia?: (query: string) => { matches: boolean };
  userAgent?: string;
  innerWidth?: number;
  innerHeight?: number;
  maxTouchPoints?: number;
}

const INPUT_MODE_STORAGE_KEY = 'aeroshuttle_input_mode_v1';

/**
 * M7.4 Fix 7: Accurate Desktop vs Touch detection.
 * Never classifies Windows touchscreen laptops (any-pointer: fine) as TOUCH.
 * Returns 'TOUCH' only when primary pointer is coarse with no fine pointer,
 * or mobile UA with compact short edge <= 540 CSS px.
 */
export function detectInitialInputDeviceMode(probe?: DeviceEnvProbe): InputDeviceMode {
  const mm =
    probe?.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? (q: string) => window.matchMedia(q)
      : undefined);

  const hasCoarse = Boolean(mm?.('(pointer: coarse)')?.matches);
  const hasAnyFine = Boolean(mm?.('(any-pointer: fine)')?.matches);
  const ua = probe?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const w = probe?.innerWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const h = probe?.innerHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 720);
  const shortEdge = Math.min(w, h);

  if ((hasCoarse && !hasAnyFine) || (isMobileUa && shortEdge <= 540)) {
    return 'TOUCH';
  }
  return 'DESKTOP';
}

export function detectTouchDevice(probe?: DeviceEnvProbe): boolean {
  return detectInitialInputDeviceMode(probe) === 'TOUCH';
}

export function loadInputModePreference(): InputModePreference {
  if (typeof localStorage === 'undefined') {
    return 'auto';
  }
  try {
    const raw = localStorage.getItem(INPUT_MODE_STORAGE_KEY);
    if (raw === 'auto' || raw === 'desktop' || raw === 'touch') {
      return raw;
    }
  } catch {
    // ignore storage restriction
  }
  return 'auto';
}

export function saveInputModePreference(pref: InputModePreference): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(INPUT_MODE_STORAGE_KEY, pref);
  } catch {
    // ignore storage restriction
  }
}

export function resolveEffectiveInputMode(
  pref: InputModePreference,
  probe?: DeviceEnvProbe,
): EffectiveInputMode {
  if (pref === 'touch') return 'touch';
  if (pref === 'desktop') return 'desktop';
  return detectInitialInputDeviceMode(probe) === 'TOUCH' ? 'touch' : 'desktop';
}

export interface TouchDragSample {
  t: number;
  worldX: number;
  worldZ: number;
}

export interface TouchShotChannelState {
  pointerId: number;
  category: TacticalShotCategory;
  intent: ShotIntent;
  originX: number;
  originY: number;
  currentX: number;
  currentY: number;
  startMs: number;
  baseAimX: number;
  baseAimZ: number;
  inCancelZone: boolean;
  dragSamples: TouchDragSample[];
}

export interface TouchJoystickState {
  pointerId: number;
  originX: number;
  originY: number;
  currentX: number;
  currentY: number;
}

export interface TouchVisualState {
  joystickActive: boolean;
  joystickOrigin: { x: number; y: number } | null;
  joystickKnob: { x: number; y: number } | null;
  activeShotCategory: TacticalShotCategory | null;
  chargeLevel: number;
  inCancelZone: boolean;
  aimTarget: Vec3;
}

export interface TouchFrameOutput {
  moveX: number;
  moveZ: number;
  hasJoystickMove: boolean;
  splitStepPressed: boolean;
  lungePressed: boolean;
  divePressed: boolean;
  jumpPressed: boolean;
  holdIntent: ShotIntent | null;
  holdCategory: TacticalShotCategory | null;
  releaseIntent: ShotIntent | null;
  releaseCategory: TacticalShotCategory | null;
  chargeLevel: number;
  isHoldRelease: boolean;
  holdDurationSec: number;
  sliceVelocity: Vec3;
  aimTarget: Vec3;
  hasAimOverride: boolean;
}

const JOYSTICK_MAX_RADIUS_PX = 56;
const JOYSTICK_DEADZONE_PX = 6;
const SHOT_CANCEL_DRAG_UP_PX = -95;
const SHOT_AIM_SENSITIVITY_X = 0.024;
const SHOT_AIM_SENSITIVITY_Z = 0.028;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function categoryToIntent(cat: TacticalShotCategory): ShotIntent {
  if (cat === 'ATTACK') return 'attack';
  if (cat === 'CLEAR_LIFT') return 'defense';
  return 'net_shot';
}

/**
 * Isolated multi-touch input controller keyed by W3C PointerEvent `pointerId`.
 * Guarantees left virtual joystick, right hold-to-charge + drag-to-aim buttons,
 * and simultaneous jump-smash taps never interfere or stick on interrupt.
 */
export class TouchInputController {
  private readonly nowProvider: () => number;
  private cameraFacingSign: 1 | -1 = 1;
  private matchMode: MatchMode = 'singles';

  private joystick: TouchJoystickState | null = null;
  private shot: TouchShotChannelState | null = null;

  private moveX = 0;
  private moveZ = 0;
  private aimWorld: Vec3 = { x: 0, y: 0, z: 4.2 };

  private splitEdge = false;
  private lungeEdge = false;
  private diveEdge = false;
  private jumpEdge = false;

  private queuedReleaseIntent: ShotIntent | null = null;
  private queuedReleaseCategory: TacticalShotCategory | null = null;
  private queuedHoldDurationSec = 0;
  private queuedChargeLevel = 0;
  private queuedIsHoldRelease = false;
  private queuedSliceVelocity: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(nowProvider: () => number = () => performance.now()) {
    this.nowProvider = nowProvider;
  }

  public setCameraFacingSign(sign: 1 | -1): void {
    if (this.cameraFacingSign !== sign) {
      this.cameraFacingSign = sign;
      this.aimWorld = { x: -this.aimWorld.x, y: 0, z: sign * 4.2 };
      this.recomputeJoystickVector();
    }
  }

  public setMatchMode(mode: MatchMode): void {
    this.matchMode = mode;
  }

  private clampAim(worldX: number, worldZ: number): Vec3 {
    const halfW =
      this.matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
    const minZ = this.cameraFacingSign > 0 ? 0.35 : -BWF_COURT.HALF_COURT_LENGTH;
    const maxZ = this.cameraFacingSign > 0 ? BWF_COURT.HALF_COURT_LENGTH : -0.35;
    return {
      x: clamp(worldX, -halfW, halfW),
      y: 0,
      z: clamp(worldZ, minZ, maxZ),
    };
  }

  private recomputeJoystickVector(): void {
    if (!this.joystick) {
      this.moveX = 0;
      this.moveZ = 0;
      return;
    }
    const dx = this.joystick.currentX - this.joystick.originX;
    const dy = this.joystick.currentY - this.joystick.originY;
    const dist = Math.hypot(dx, dy);
    if (dist < JOYSTICK_DEADZONE_PX) {
      this.moveX = 0;
      this.moveZ = 0;
      return;
    }
    const normMag = clamp(
      (dist - JOYSTICK_DEADZONE_PX) / (JOYSTICK_MAX_RADIUS_PX - JOYSTICK_DEADZONE_PX),
      0,
      1,
    );
    const ux = dx / dist;
    const uy = dy / dist;

    // Screen Right (+ux) = -facingSign * X, Screen Up (-uy) = +facingSign * Z
    let vx = -ux * normMag * this.cameraFacingSign;
    let vz = -uy * normMag * this.cameraFacingSign;
    const finalMag = Math.hypot(vx, vz);
    if (finalMag > 1) {
      vx /= finalMag;
      vz /= finalMag;
    }
    this.moveX = vx;
    this.moveZ = vz;
  }

  public beginJoystick(pointerId: number, clientX: number, clientY: number): void {
    this.joystick = {
      pointerId,
      originX: clientX,
      originY: clientY,
      currentX: clientX,
      currentY: clientY,
    };
    this.recomputeJoystickVector();
  }

  public moveJoystick(pointerId: number, clientX: number, clientY: number): void {
    if (!this.joystick || this.joystick.pointerId !== pointerId) {
      return;
    }
    this.joystick.currentX = clientX;
    this.joystick.currentY = clientY;
    this.recomputeJoystickVector();
  }

  public endJoystick(pointerId: number): void {
    if (!this.joystick || this.joystick.pointerId !== pointerId) {
      return;
    }
    this.joystick = null;
    this.moveX = 0;
    this.moveZ = 0;
  }

  public beginShot(
    pointerId: number,
    category: TacticalShotCategory,
    clientX: number,
    clientY: number,
    nowMs: number = this.nowProvider(),
  ): void {
    // Default base aim depth by tactical category
    const baseZ =
      category === 'TRANSITION_NET'
        ? this.cameraFacingSign * 1.35
        : category === 'CLEAR_LIFT'
          ? this.cameraFacingSign * 5.85
          : this.cameraFacingSign * 4.4;
    this.aimWorld = this.clampAim(0, baseZ);
    this.shot = {
      pointerId,
      category,
      intent: categoryToIntent(category),
      originX: clientX,
      originY: clientY,
      currentX: clientX,
      currentY: clientY,
      startMs: nowMs,
      baseAimX: this.aimWorld.x,
      baseAimZ: this.aimWorld.z,
      inCancelZone: false,
      dragSamples: [{ t: nowMs, worldX: this.aimWorld.x, worldZ: this.aimWorld.z }],
    };
  }

  public moveShot(
    pointerId: number,
    clientX: number,
    clientY: number,
    explicitCancelZone?: boolean,
    nowMs: number = this.nowProvider(),
  ): void {
    if (!this.shot || this.shot.pointerId !== pointerId) {
      return;
    }
    this.shot.currentX = clientX;
    this.shot.currentY = clientY;

    const dx = clientX - this.shot.originX;
    const dy = clientY - this.shot.originY;
    this.shot.inCancelZone = explicitCancelZone ?? dy <= SHOT_CANCEL_DRAG_UP_PX;

    // Screen Right (+dx) shifts court -X * facingSign; Screen Up (-dy) aims deeper (+Z * facingSign)
    const targetX = this.shot.baseAimX - dx * SHOT_AIM_SENSITIVITY_X * this.cameraFacingSign;
    const targetZ = this.shot.baseAimZ - dy * SHOT_AIM_SENSITIVITY_Z * this.cameraFacingSign;
    this.aimWorld = this.clampAim(targetX, targetZ);

    this.shot.dragSamples.push({ t: nowMs, worldX: this.aimWorld.x, worldZ: this.aimWorld.z });
    while (this.shot.dragSamples.length > 0 && nowMs - this.shot.dragSamples[0].t > 90) {
      this.shot.dragSamples.shift();
    }
  }

  private computeSliceFromSamples(samples: readonly TouchDragSample[]): Vec3 {
    if (samples.length < 2) {
      return { x: 0, y: 0, z: 0 };
    }
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = Math.max(0.016, (last.t - first.t) / 1000);
    return {
      x: clamp((last.worldX - first.worldX) / dt, -5, 5),
      y: 0,
      z: clamp((last.worldZ - first.worldZ) / dt, -5, 5),
    };
  }

  public endShot(
    pointerId: number,
    nowMs: number = this.nowProvider(),
  ): { emitted: boolean; aborted: boolean } {
    if (!this.shot || this.shot.pointerId !== pointerId) {
      return { emitted: false, aborted: false };
    }
    const ch = this.shot;
    this.shot = null;

    if (ch.inCancelZone) {
      return { emitted: false, aborted: true };
    }

    const holdDurationSec = Math.max(0, (nowMs - ch.startMs) / 1000);
    const chargeLevel = clamp(holdDurationSec / UNIVERSAL_CHARGE_FULL_SEC, 0, 1);

    this.queuedHoldDurationSec = holdDurationSec;
    this.queuedChargeLevel = chargeLevel;
    this.queuedReleaseIntent = ch.intent;
    this.queuedReleaseCategory = ch.category;
    this.queuedIsHoldRelease = holdDurationSec >= 0.15;
    this.queuedSliceVelocity = this.computeSliceFromSamples(ch.dragSamples);
    return { emitted: true, aborted: false };
  }

  public cancelPointer(pointerId: number): void {
    if (this.joystick && this.joystick.pointerId === pointerId) {
      this.joystick = null;
      this.moveX = 0;
      this.moveZ = 0;
    }
    if (this.shot && this.shot.pointerId === pointerId) {
      this.shot = null;
    }
  }

  public triggerSplitStep(): void {
    this.splitEdge = true;
  }

  public triggerLungeOrDive(): void {
    if (Math.hypot(this.moveX, this.moveZ) > 0.25) {
      this.lungeEdge = true;
    } else {
      this.diveEdge = true;
    }
  }

  public triggerJump(): void {
    this.jumpEdge = true;
  }

  public cancelActiveCharge(): void {
    this.shot = null;
    this.queuedReleaseIntent = null;
    this.queuedReleaseCategory = null;
    this.queuedHoldDurationSec = 0;
    this.queuedChargeLevel = 0;
    this.queuedIsHoldRelease = false;
    this.queuedSliceVelocity = { x: 0, y: 0, z: 0 };
  }

  public resetAll(): void {
    this.joystick = null;
    this.moveX = 0;
    this.moveZ = 0;
    this.splitEdge = false;
    this.lungeEdge = false;
    this.diveEdge = false;
    this.jumpEdge = false;
    this.cancelActiveCharge();
  }

  public isAimActive(): boolean {
    return this.shot !== null || this.queuedReleaseIntent !== null;
  }

  public getVisualState(nowMs: number = this.nowProvider()): TouchVisualState {
    let knob: { x: number; y: number } | null = null;
    if (this.joystick) {
      const dx = this.joystick.currentX - this.joystick.originX;
      const dy = this.joystick.currentY - this.joystick.originY;
      const dist = Math.hypot(dx, dy);
      const scale = dist > JOYSTICK_MAX_RADIUS_PX ? JOYSTICK_MAX_RADIUS_PX / dist : 1;
      knob = {
        x: this.joystick.originX + dx * scale,
        y: this.joystick.originY + dy * scale,
      };
    }

    const chargeLevel = this.shot
      ? clamp((nowMs - this.shot.startMs) / 1000 / UNIVERSAL_CHARGE_FULL_SEC, 0, 1)
      : 0;

    return {
      joystickActive: this.joystick !== null,
      joystickOrigin: this.joystick ? { x: this.joystick.originX, y: this.joystick.originY } : null,
      joystickKnob: knob,
      activeShotCategory: this.shot?.category ?? null,
      chargeLevel,
      inCancelZone: this.shot?.inCancelZone ?? false,
      aimTarget: { ...this.aimWorld },
    };
  }

  public consumeTouchFrame(nowMs: number = this.nowProvider()): TouchFrameOutput {
    const splitStepPressed = this.splitEdge;
    const lungePressed = this.lungeEdge;
    const divePressed = this.diveEdge;
    const jumpPressed = this.jumpEdge;
    this.splitEdge = false;
    this.lungeEdge = false;
    this.diveEdge = false;
    this.jumpEdge = false;

    let releaseIntent = this.queuedReleaseIntent;
    let releaseCategory = this.queuedReleaseCategory;
    let holdDurationSec = this.queuedHoldDurationSec;
    let chargeLevel = this.queuedChargeLevel;
    let isHoldRelease = this.queuedIsHoldRelease;
    let sliceVelocity = this.queuedSliceVelocity;
    const hasAimOverride = this.shot !== null || releaseIntent !== null;

    this.queuedReleaseIntent = null;
    this.queuedReleaseCategory = null;
    this.queuedHoldDurationSec = 0;
    this.queuedChargeLevel = 0;
    this.queuedIsHoldRelease = false;
    this.queuedSliceVelocity = { x: 0, y: 0, z: 0 };

    const holdIntent = this.shot && !this.shot.inCancelZone ? this.shot.intent : null;
    const holdCategory = this.shot && !this.shot.inCancelZone ? this.shot.category : null;
    if (this.shot && !this.shot.inCancelZone) {
      holdDurationSec = Math.max(0, (nowMs - this.shot.startMs) / 1000);
      chargeLevel = clamp(holdDurationSec / UNIVERSAL_CHARGE_FULL_SEC, 0, 1);
      isHoldRelease = false;
      sliceVelocity = this.computeSliceFromSamples(this.shot.dragSamples);
    }

    return {
      moveX: this.moveX,
      moveZ: this.moveZ,
      hasJoystickMove: this.joystick !== null,
      splitStepPressed,
      lungePressed,
      divePressed,
      jumpPressed,
      holdIntent,
      holdCategory,
      releaseIntent,
      releaseCategory,
      chargeLevel,
      isHoldRelease,
      holdDurationSec,
      sliceVelocity,
      aimTarget: { ...this.aimWorld },
      hasAimOverride,
    };
  }
}
