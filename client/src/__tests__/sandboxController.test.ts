import { Vec3Math } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { SHOT_PRESETS } from '../sandbox/launcherConfig.js';
import { SandboxController } from '../sandbox/sandboxController.js';

describe('SandboxController & Launcher Presets', () => {
  it('slow-motion timeScale (0.1x vs 1x) produces identical deterministic trajectories', () => {
    const preset = SHOT_PRESETS.find((p) => p.id === 'high-clear')!;

    const fastCtrl = new SandboxController(preset.params);
    fastCtrl.setTimeScale(1);
    fastCtrl.fire();
    for (let i = 0; i < 10; i++) {
      fastCtrl.update(0.1); // 1.0 s total
    }

    const slowCtrl = new SandboxController(preset.params);
    slowCtrl.setTimeScale(0.1);
    slowCtrl.fire();
    for (let i = 0; i < 100; i++) {
      slowCtrl.update(0.1); // 100 * 0.1 * 0.1 = 1.0 s simulated total
    }

    expect(slowCtrl.getState().time).toBeCloseTo(fastCtrl.getState().time, 6);
    expect(slowCtrl.getState().position.x).toBeCloseTo(fastCtrl.getState().position.x, 6);
    expect(slowCtrl.getState().position.y).toBeCloseTo(fastCtrl.getState().position.y, 6);
    expect(slowCtrl.getState().position.z).toBeCloseTo(fastCtrl.getState().position.z, 6);
    expect(slowCtrl.getState().velocity.y).toBeCloseTo(fastCtrl.getState().velocity.y, 6);
    expect(slowCtrl.getState().velocity.z).toBeCloseTo(fastCtrl.getState().velocity.z, 6);
  });

  it('high-clear preset captures ~20ms flip, dense afterimages, and steep descent', () => {
    const preset = SHOT_PRESETS.find((p) => p.id === 'high-clear')!;
    const ctrl = new SandboxController(preset.params);
    ctrl.fire();

    for (let i = 0; i < 60; i++) {
      ctrl.update(0.1);
    }

    const telemetry = ctrl.getTelemetry();
    expect(telemetry.flipTime90Ms).not.toBeNull();
    expect(telemetry.flipTime20Ms).not.toBeNull();
    expect(telemetry.flipTime20Ms!).toBeLessThanOrEqual(28);
    expect(telemetry.ghostCount).toBeGreaterThanOrEqual(15);
    expect(telemetry.groundImpact).not.toBeNull();

    const impactVel = telemetry.groundImpact!.impactVelocity;
    const horizSpeed = Math.hypot(impactVel.x, impactVel.z);
    const descentAngleDeg = (Math.atan2(-impactVel.y, horizSpeed) * 180) / Math.PI;
    expect(descentAngleDeg).toBeGreaterThan(75);
    expect(Vec3Math.length(impactVel)).toBeLessThan(8);
  });

  it('net-smash-100 preset rebounds cleanly at the net without tunneling', () => {
    const preset = SHOT_PRESETS.find((p) => p.id === 'net-smash-100')!;
    const ctrl = new SandboxController(preset.params);
    ctrl.fire();

    for (let i = 0; i < 15; i++) {
      ctrl.update(0.05);
    }

    const collisions = ctrl.getNetCollisions();
    expect(collisions.length).toBeGreaterThanOrEqual(1);
    expect(collisions[0].kind).toBe('mesh');
    expect(collisions[0].crossedOver).toBe(false);
    expect(collisions[0].postVelocity.z).toBeLessThan(0);

    for (const pt of ctrl.getTrailPoints()) {
      expect(pt.position.z).toBeLessThanOrEqual(0);
    }
  });

  it('net-cord-tumble preset clips the top cord and tumbles over', () => {
    const preset = SHOT_PRESETS.find((p) => p.id === 'net-cord-tumble')!;
    const ctrl = new SandboxController(preset.params);
    ctrl.fire();

    for (let i = 0; i < 20; i++) {
      ctrl.update(0.05);
    }

    const collisions = ctrl.getNetCollisions();
    expect(collisions.length).toBeGreaterThanOrEqual(1);
    expect(collisions[0].kind).toBe('net_cord');
    expect(collisions[0].crossedOver).toBe(true);
    expect(ctrl.getState().position.z).toBeGreaterThan(0);
  });
});
