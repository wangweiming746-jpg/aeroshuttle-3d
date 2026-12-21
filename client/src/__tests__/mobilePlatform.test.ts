import { describe, expect, it, vi } from 'vitest';
import {
  TouchInputController,
  resolveEffectiveInputMode,
} from '../input/TouchInputController.js';
import {
  NativeBridge,
  enterFullscreenLandscape,
  isNativePlatform,
  onHardwareBackButton,
  triggerHaptic,
} from '../platform/NativeBridge.js';
import {
  GRAPHICS_QUALITY_PRESETS,
  computeEffectivePixelRatio,
  getDefaultGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';

describe('M7 Cross-Platform Touch, GPU Quality & Capacitor Bridge', () => {
  it('isolates left joystick pointerId=1 and right hold-to-charge + drag-to-aim pointerId=2', () => {
    let nowMs = 1000;
    const ctrl = new TouchInputController(() => nowMs);
    ctrl.setCameraFacingSign(1);
    ctrl.setMatchMode('singles');

    // Pointer 1 presses left virtual joystick and drags far beyond max radius
    ctrl.beginJoystick(1, 160, 500);
    ctrl.moveJoystick(1, 290, 360);

    // Pointer 2 simultaneously holds ATTACK button at t=1000ms
    ctrl.beginShot(2, 'ATTACK', 900, 520, nowMs);

    // Cross-pointer guard: moving joystick with pointerId=2 is ignored; moving shot with pointerId=1 is ignored
    ctrl.moveJoystick(2, 500, 500);
    ctrl.moveShot(1, 500, 100, undefined, nowMs);

    // Drag right finger 80px sideways and slightly up over 50ms
    nowMs = 1050;
    ctrl.moveShot(2, 980, 480, undefined, nowMs);

    const midFrame = ctrl.consumeTouchFrame(nowMs);
    const moveMag = Math.hypot(midFrame.moveX, midFrame.moveZ);
    expect(moveMag).toBeGreaterThan(0.95);
    expect(moveMag).toBeLessThanOrEqual(1.000001);
    expect(midFrame.hasJoystickMove).toBe(true);
    expect(midFrame.holdCategory).toBe('ATTACK');
    expect(midFrame.hasAimOverride).toBe(true);
    expect(midFrame.aimTarget.x).toBeLessThan(-1.5);
    expect(Math.abs(midFrame.sliceVelocity.x)).toBeGreaterThan(1.0);

    // Release joystick (pointerId=1) while shot (pointerId=2) continues charging cleanly
    ctrl.endJoystick(1);
    nowMs = 1550; // 0.55 s total hold duration
    const holdFrame = ctrl.consumeTouchFrame(nowMs);
    expect(holdFrame.moveX).toBe(0);
    expect(holdFrame.moveZ).toBe(0);
    expect(holdFrame.holdCategory).toBe('ATTACK');
    expect(holdFrame.chargeLevel).toBeCloseTo(0.55 / 0.65, 3);

    // Release shot pointerId=2 -> emits charge release with slice & aimed target
    const endResult = ctrl.endShot(2, nowMs);
    expect(endResult).toEqual({ emitted: true, aborted: false });
    const releaseFrame = ctrl.consumeTouchFrame(nowMs);
    expect(releaseFrame.releaseCategory).toBe('ATTACK');
    expect(releaseFrame.isHoldRelease).toBe(true);
    expect(releaseFrame.chargeLevel).toBeCloseTo(0.55 / 0.65, 3);
    expect(releaseFrame.aimTarget.x).toBeLessThan(-1.5);
  });

  it('aborts active shot cleanly in cancel zone or on pointercancel without stuck charge', () => {
    let nowMs = 2000;
    const ctrl = new TouchInputController(() => nowMs);
    ctrl.beginShot(7, 'TRANSITION_NET', 880, 500, nowMs);
    nowMs = 2250;
    ctrl.moveShot(7, 880, 360, true, nowMs); // dragged into cancel zone
    const vis = ctrl.getVisualState(nowMs);
    expect(vis.inCancelZone).toBe(true);

    const endRes = ctrl.endShot(7, nowMs);
    expect(endRes).toEqual({ emitted: false, aborted: true });
    const post = ctrl.consumeTouchFrame(nowMs);
    expect(post.releaseIntent).toBeNull();
    expect(post.holdIntent).toBeNull();

    // Verify pointercancel independence & resetAll clearing
    ctrl.beginJoystick(3, 140, 480);
    ctrl.moveJoystick(3, 190, 440);
    ctrl.beginShot(4, 'CLEAR_LIFT', 900, 480, nowMs);
    ctrl.cancelPointer(4);
    const afterShotCancel = ctrl.consumeTouchFrame(nowMs);
    expect(afterShotCancel.holdCategory).toBeNull();
    expect(afterShotCancel.hasJoystickMove).toBe(true);

    ctrl.resetAll();
    const afterReset = ctrl.consumeTouchFrame(nowMs);
    expect(afterReset.hasJoystickMove).toBe(false);
    expect(afterReset.moveX).toBe(0);
    expect(afterReset.moveZ).toBe(0);
  });

  it('clamps ultra-high mobile DPR (3.5) per graphics quality tier and configures shadow/AA caps', () => {
    expect(computeEffectivePixelRatio('HIGH', 3.5)).toBe(2.0);
    expect(computeEffectivePixelRatio('BALANCED', 3.5)).toBe(1.75);
    expect(computeEffectivePixelRatio('POWER_SAVER', 3.5)).toBe(1.0);
    expect(computeEffectivePixelRatio('BALANCED', 1.2)).toBe(1.2);

    expect(GRAPHICS_QUALITY_PRESETS.HIGH.shadowsEnabled).toBe(true);
    expect(GRAPHICS_QUALITY_PRESETS.HIGH.shadowMapSize).toBe(2048);
    expect(GRAPHICS_QUALITY_PRESETS.HIGH.antialias).toBe(true);

    expect(GRAPHICS_QUALITY_PRESETS.BALANCED.shadowsEnabled).toBe(true);
    expect(GRAPHICS_QUALITY_PRESETS.BALANCED.shadowMapSize).toBe(1024);
    expect(GRAPHICS_QUALITY_PRESETS.BALANCED.antialias).toBe(true);

    expect(GRAPHICS_QUALITY_PRESETS.POWER_SAVER.shadowsEnabled).toBe(false);
    expect(GRAPHICS_QUALITY_PRESETS.POWER_SAVER.antialias).toBe(false);

    expect(getDefaultGraphicsQuality(true)).toBe('BALANCED');
    expect(getDefaultGraphicsQuality(false)).toBe('HIGH');
    expect(resolveEffectiveInputMode('touch')).toBe('touch');
    expect(resolveEffectiveInputMode('desktop')).toBe('desktop');
  });

  it('degrades NativeBridge safely without throwing in non-native/Node environments', async () => {
    expect(isNativePlatform()).toBe(false);
    await expect(triggerHaptic('heavy')).resolves.toBeUndefined();
    await expect(enterFullscreenLandscape()).resolves.toBeUndefined();
    const unsub = onHardwareBackButton(() => {});
    expect(() => unsub()).not.toThrow();
    expect(typeof NativeBridge.triggerHaptic).toBe('function');

    const vibrateSpy = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate: vibrateSpy });
    try {
      await triggerHaptic('heavy');
      await triggerHaptic('light');
      expect(vibrateSpy).toHaveBeenNthCalledWith(1, 28);
      expect(vibrateSpy).toHaveBeenNthCalledWith(2, 10);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
