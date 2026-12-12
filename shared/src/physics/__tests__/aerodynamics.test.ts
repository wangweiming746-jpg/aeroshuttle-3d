import { describe, expect, it } from 'vitest';
import {
  CHARACTERISTIC_DRAG_LENGTH,
  FIXED_DT,
  GRAVITY_MAGNITUDE,
  ShuttlePhysicsEngine,
  THEORETICAL_TERMINAL_VELOCITY,
  Vec3Math,
  createShuttleState,
  rk4StepFreeFlight,
  stepShuttle,
} from '../index.js';

describe('Aerodynamics & 240 Hz RK4 Shuttlecock Physics', () => {
  it('matches theoretical terminal velocity (6.95 m/s) and characteristic drag length (~4.925 m)', () => {
    expect(GRAVITY_MAGNITUDE).toBe(9.80665);
    expect(THEORETICAL_TERMINAL_VELOCITY).toBeGreaterThanOrEqual(6.5);
    expect(THEORETICAL_TERMINAL_VELOCITY).toBeLessThanOrEqual(7.0);
    expect(THEORETICAL_TERMINAL_VELOCITY).toBeCloseTo(6.95, 3);
    expect(CHARACTERISTIC_DRAG_LENGTH).toBeCloseTo(4.9255, 2);
  });

  it('vertical free fall converges to analytical terminal velocity v_T * tanh(g*t/v_T)', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const initial = createShuttleState({
      position: { x: 0, y: 50, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: -1, z: 0 },
    });

    const sim = engine.simulateTrajectory(initial, 5.0);
    expect(sim.groundImpact).toBeNull();

    const checkpoints = [0.5, 1.0, 2.0, 4.0, 5.0];
    for (const tTarget of checkpoints) {
      const idx = Math.round(tTarget / FIXED_DT);
      const state = sim.states[idx];
      const simDownSpeed = -state.velocity.y;
      const analyticalSpeed =
        THEORETICAL_TERMINAL_VELOCITY *
        Math.tanh((GRAVITY_MAGNITUDE * state.time) / THEORETICAL_TERMINAL_VELOCITY);

      expect(Math.abs(simDownSpeed - analyticalSpeed)).toBeLessThan(1e-3);
    }

    const finalState = sim.states[sim.states.length - 1];
    const finalTerminalSpeed = Vec3Math.length(finalState.velocity);
    expect(finalTerminalSpeed).toBeGreaterThanOrEqual(6.5);
    expect(finalTerminalSpeed).toBeLessThanOrEqual(7.0);
    expect(Math.abs(finalTerminalSpeed - THEORETICAL_TERMINAL_VELOCITY)).toBeLessThan(0.005);

    console.info(
      `[M1 Physics Metrics] Terminal Velocity: simulated=${finalTerminalSpeed.toFixed(4)} m/s, theoretical=${THEORETICAL_TERMINAL_VELOCITY.toFixed(4)} m/s, dragLength L=${CHARACTERISTIC_DRAG_LENGTH.toFixed(4)} m`,
    );
  });

  it('produces realistic Tartaglia non-parabolic trajectory (steep drop vs vacuum parabola)', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const launchSpeed = 65; // m/s hard clear
    const elevRad = (45 * Math.PI) / 180;
    const initial = createShuttleState({
      position: { x: 0, y: 2.0, z: -5.5 },
      velocity: {
        x: 0,
        y: launchSpeed * Math.sin(elevRad),
        z: launchSpeed * Math.cos(elevRad),
      },
    });

    const sim = engine.simulateTrajectory(initial, 4.0);
    expect(sim.groundImpact).not.toBeNull();
    const impact = sim.groundImpact!;

    const horizontalRange = impact.position.z - initial.position.z;
    // Vacuum range at 65 m/s @ 45 deg would be > 430 m; real badminton clear is ~11-13 m!
    expect(horizontalRange).toBeGreaterThan(9.5);
    expect(horizontalRange).toBeLessThan(14.5);

    // Descent angle near landing is much steeper than 45 degrees (typically > 70 deg)
    const impactSpeed = Vec3Math.length(impact.impactVelocity);
    const horizImpactSpeed = Math.hypot(impact.impactVelocity.x, impact.impactVelocity.z);
    const descentAngleDeg =
      (Math.atan2(-impact.impactVelocity.y, horizImpactSpeed) * 180) / Math.PI;
    expect(descentAngleDeg).toBeGreaterThan(70);
    expect(impactSpeed).toBeLessThan(9.0);

    console.info(
      `[M1 Physics Metrics] High Clear (65 m/s @ 45°): range=${horizontalRange.toFixed(3)} m, flightTime=${impact.time.toFixed(3)} s, landingSpeed=${impactSpeed.toFixed(3)} m/s, descentAngle=${descentAngleDeg.toFixed(2)}°`,
    );
  });

  it('applies arena HVAC tailwind, headwind, and crosswind accurately', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const launch = createShuttleState({
      position: { x: 0, y: 2.2, z: -5.0 },
      velocity: { x: 0, y: 24, z: 32 },
    });

    const calm = engine.simulateTrajectory(launch, 4.0);
    const tailwind = engine.simulateTrajectory(launch, 4.0, { wind: { x: 0, y: 0, z: 3.0 } });
    const headwind = engine.simulateTrajectory(launch, 4.0, { wind: { x: 0, y: 0, z: -3.0 } });
    const crosswind = engine.simulateTrajectory(launch, 4.0, { wind: { x: 2.0, y: 0, z: 0 } });

    expect(tailwind.groundImpact!.position.z).toBeGreaterThan(calm.groundImpact!.position.z + 1.0);
    expect(headwind.groundImpact!.position.z).toBeLessThan(calm.groundImpact!.position.z - 1.0);
    expect(crosswind.groundImpact!.position.x).toBeGreaterThan(1.0);
  });

  it('completes 180° flip within ~20 ms and damps nose alignment within 80-100 ms', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const tiltRad = (10 * Math.PI) / 180;
    // Launched toward +Z at 55 m/s with cork nose initially pointing backward (170° off velocity)
    const initial = createShuttleState({
      position: { x: 0, y: 2.5, z: -4.0 },
      velocity: { x: 0, y: 0, z: 55 },
      noseAxis: { x: 0, y: Math.sin(tiltRad), z: -Math.cos(tiltRad) },
    });

    const sim = engine.simulateTrajectory(initial, 0.25);

    let timeBelow90DegMs: number | null = null;
    let timeBelow20DegMs: number | null = null;
    let angleAt90MsDeg = 180;

    for (const s of sim.states) {
      const angleDeg = (Vec3Math.angleBetween(s.noseAxis, s.velocity) * 180) / Math.PI;
      const tMs = s.time * 1000;
      if (timeBelow90DegMs === null && angleDeg <= 90) {
        timeBelow90DegMs = tMs;
      }
      if (timeBelow20DegMs === null && angleDeg <= 20) {
        timeBelow20DegMs = tMs;
      }
      if (Math.abs(tMs - 90) < (FIXED_DT * 1000) / 2 + 1e-6) {
        angleAt90MsDeg = angleDeg;
      }
    }

    expect(timeBelow90DegMs).not.toBeNull();
    expect(timeBelow20DegMs).not.toBeNull();
    // Flip past 90 deg and into forward alignment happens around ~15-25 ms
    expect(timeBelow20DegMs!).toBeGreaterThanOrEqual(10);
    expect(timeBelow20DegMs!).toBeLessThanOrEqual(28);
    // Converges and damps within 80-100 ms
    expect(angleAt90MsDeg).toBeLessThan(10);

    console.info(
      `[M1 Physics Metrics] Flip Dynamics (55 m/s, 170° initial): cross90°=${timeBelow90DegMs!.toFixed(2)} ms, align<=20°=${timeBelow20DegMs!.toFixed(2)} ms, residual@90ms=${angleAt90MsDeg.toFixed(2)}°`,
    );
  });

  it('breaks exact 180° unstable saddle symmetry cleanly', () => {
    const initial = createShuttleState({
      position: { x: 0, y: 2.5, z: -4.0 },
      velocity: { x: 0, y: 0, z: 50 },
      noseAxis: { x: 0, y: 0, z: -1 }, // strictly 180° reversed
    });

    let current = initial;
    for (let i = 0; i < 30; i++) {
      current = rk4StepFreeFlight(current, FIXED_DT);
    }
    const angleAfter125ms = (Vec3Math.angleBetween(current.noseAxis, current.velocity) * 180) / Math.PI;
    expect(angleAfter125ms).toBeLessThan(20);
  });

  it('preserves and damps axial spin smoothly during flight', () => {
    const initial = createShuttleState({
      position: { x: 0, y: 2.0, z: -1.5 },
      velocity: { x: 0, y: 3.5, z: 6.5 },
      noseAxis: { x: 0, y: 0.4, z: 0.9 },
      angularVelocity: { x: 0, y: 12, z: 45 }, // slice/tumble spin
    });

    let current = initial;
    for (let i = 0; i < 48; i++) {
      // 200 ms
      current = stepShuttle(current).state;
    }

    expect(Number.isFinite(current.angularVelocity.x)).toBe(true);
    expect(Number.isFinite(current.angularVelocity.y)).toBe(true);
    expect(Number.isFinite(current.angularVelocity.z)).toBe(true);
    expect(Vec3Math.length(current.noseAxis)).toBeCloseTo(1, 6);
    expect(Vec3Math.length(current.angularVelocity)).toBeLessThan(
      Vec3Math.length(initial.angularVelocity),
    );
  });

  it('is strictly deterministic across independent runs', () => {
    const engineA = new ShuttlePhysicsEngine(FIXED_DT);
    const engineB = new ShuttlePhysicsEngine(FIXED_DT);

    const start = createShuttleState({
      position: { x: -0.8, y: 2.8, z: -4.2 },
      velocity: { x: 4.5, y: 8.2, z: 42.0 },
      noseAxis: { x: -0.2, y: 0.1, z: -0.97 },
      angularVelocity: { x: 3, y: -15, z: 20 },
    });

    const simA = engineA.simulateTrajectory(start, 2.0);
    const simB = engineB.simulateTrajectory(start, 2.0);

    expect(simA.states.length).toBe(simB.states.length);
    const endA = simA.states[simA.states.length - 1];
    const endB = simB.states[simB.states.length - 1];
    expect(endA.position).toEqual(endB.position);
    expect(endA.velocity).toEqual(endB.velocity);
    expect(endA.noseAxis).toEqual(endB.noseAxis);
    expect(endA.angularVelocity).toEqual(endB.angularVelocity);
  });
});
