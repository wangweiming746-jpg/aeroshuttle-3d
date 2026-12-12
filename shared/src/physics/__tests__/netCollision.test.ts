import { describe, expect, it } from 'vitest';
import { BWF_COURT, getNetBottomHeight, getNetTopHeight } from '../../rules/index.js';
import { FIXED_DT, ShuttlePhysicsEngine, createShuttleState } from '../index.js';

describe('Parabolic BWF Net & Continuous Collision Detection (CCD)', () => {
  it('computes exact parabolic BWF net top & bottom heights across court width', () => {
    expect(getNetTopHeight(0)).toBeCloseTo(1.524, 6);
    expect(getNetTopHeight(BWF_COURT.DOUBLES_HALF_WIDTH)).toBeCloseTo(1.55, 6);
    expect(getNetTopHeight(-BWF_COURT.DOUBLES_HALF_WIDTH)).toBeCloseTo(1.55, 6);
    expect(getNetTopHeight(1.525)).toBeCloseTo(getNetTopHeight(-1.525), 8);

    expect(getNetBottomHeight(0)).toBeCloseTo(0.764, 6);
    expect(getNetBottomHeight(BWF_COURT.DOUBLES_HALF_WIDTH)).toBeCloseTo(0.79, 6);
  });

  it('prevents 100 m/s and 125 m/s flat smashes from tunneling through the net', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const speeds = [100, 125];
    const heights = [0.9, 1.15, 1.35];

    for (const speed of speeds) {
      for (const y of heights) {
        // Test from -Z toward +Z
        const simPos = engine.simulateTrajectory(
          createShuttleState({
            position: { x: 0.25, y, z: -1.8 },
            velocity: { x: 0, y: 0, z: speed },
          }),
          0.3,
        );
        expect(simPos.netCollisions.length).toBeGreaterThanOrEqual(1);
        const hitPos = simPos.netCollisions[0];
        expect(hitPos.kind).toBe('mesh');
        expect(hitPos.crossedOver).toBe(false);
        expect(hitPos.postVelocity.z).toBeLessThan(0);
        for (const s of simPos.states) {
          expect(s.position.z).toBeLessThanOrEqual(0);
        }

        // Test opposite direction from +Z toward -Z
        const simNeg = engine.simulateTrajectory(
          createShuttleState({
            position: { x: -0.4, y, z: 1.8 },
            velocity: { x: 0, y: 0, z: -speed },
          }),
          0.3,
        );
        expect(simNeg.netCollisions.length).toBeGreaterThanOrEqual(1);
        const hitNeg = simNeg.netCollisions[0];
        expect(hitNeg.kind).toBe('mesh');
        expect(hitNeg.crossedOver).toBe(false);
        expect(hitNeg.postVelocity.z).toBeGreaterThan(0);
        for (const s of simNeg.states) {
          expect(s.position.z).toBeGreaterThanOrEqual(0);
        }

        if (speed === 100 && y === 1.15) {
          console.info(
            `[M1 Physics Metrics] 100 m/s Anti-Tunneling Net CCD (y=1.15 m): impactZ=${hitPos.position.z.toFixed(4)} m, preVz=${hitPos.preVelocity.z.toFixed(2)} m/s, reboundVz=${hitPos.postVelocity.z.toFixed(2)} m/s`,
          );
        }
      }
    }
  });

  it('allows high shots above parabolic net top to pass cleanly without collision', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const sim = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 0, y: 1.65, z: -1.2 },
        velocity: { x: 0, y: 0.5, z: 100 },
      }),
      0.1,
    );

    expect(sim.netCollisions.length).toBe(0);
    const lastState = sim.states[sim.states.length - 1];
    expect(lastState.position.z).toBeGreaterThan(1.0);
  });

  it('allows low flat shots beneath net bottom edge (0.764 m) to pass underneath', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const sim = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 0, y: 0.55, z: -1.0 },
        velocity: { x: 0, y: 0, z: 45 },
      }),
      0.1,
    );

    expect(sim.netCollisions.length).toBe(0);
    expect(sim.states.some((s) => s.position.z > 0.5)).toBe(true);
  });

  it('models parabolic net height difference: 1.536 m clears center but clips tape near post', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);

    // At center (x = 0), hTop = 1.524 m -> y_hit ≈ 1.545 clears (cork bottom 1.5315 > 1.524)
    const centerShot = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 0, y: 1.55, z: -0.6 },
        velocity: { x: 0, y: 0, z: 80 },
      }),
      0.05,
    );
    expect(centerShot.netCollisions.length).toBe(0);

    // Near post (x = 2.95 m), hTop ≈ 1.5483 m -> y_hit ≈ 1.538 hits the top tape!
    const sideShot = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 2.95, y: 1.542, z: -0.6 },
        velocity: { x: 0, y: 0, z: 80 },
      }),
      0.1,
    );
    expect(sideShot.netCollisions.length).toBe(1);
    expect(sideShot.netCollisions[0].kind).toBe('net_cord');
  });

  it('triggers net_cord tumble-over on very top graze and rebounds on lower tape', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);

    // Top cord graze: y ≈ 1.522 (within 15 mm of hTop=1.524)
    const graze = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 0, y: 1.522, z: -0.3 },
        velocity: { x: 0, y: 0.2, z: 18 },
      }),
      0.15,
    );
    expect(graze.netCollisions.length).toBe(1);
    expect(graze.netCollisions[0].kind).toBe('net_cord');
    expect(graze.netCollisions[0].crossedOver).toBe(true);
    expect(graze.netCollisions[0].postVelocity.z).toBeGreaterThan(0);
    expect(graze.netCollisions[0].postVelocity.z).toBeLessThan(12);

    // Lower white tape hit: y ≈ 1.49 (within 45 mm below hTop=1.524)
    const lowerTape = engine.simulateTrajectory(
      createShuttleState({
        position: { x: 0, y: 1.49, z: -0.3 },
        velocity: { x: 0, y: 0, z: 25 },
      }),
      0.15,
    );
    expect(lowerTape.netCollisions.length).toBe(1);
    expect(lowerTape.netCollisions[0].kind).toBe('net_cord');
    expect(lowerTape.netCollisions[0].crossedOver).toBe(false);
    expect(lowerTape.netCollisions[0].postVelocity.z).toBeLessThan(0);
  });

  it('detects collision against the cylindrical net posts at X = ±3.05 m', () => {
    const engine = new ShuttlePhysicsEngine(FIXED_DT);
    const postShot = engine.simulateTrajectory(
      createShuttleState({
        position: { x: BWF_COURT.DOUBLES_HALF_WIDTH, y: 1.25, z: -0.8 },
        velocity: { x: 0, y: 0, z: 40 },
      }),
      0.1,
    );
    expect(postShot.netCollisions.length).toBe(1);
    expect(postShot.netCollisions[0].kind).toBe('post');
    expect(postShot.netCollisions[0].postVelocity.z).toBeLessThan(0);
  });
});
