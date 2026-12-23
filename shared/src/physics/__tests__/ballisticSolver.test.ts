import { describe, expect, it } from 'vitest';
import { BWF_COURT } from '../../rules/bwfConstants.js';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  resolveRacketHit,
  stepShuttle,
  type ShotIntent,
} from '../index.js';

function simulateFullFlight(shuttleInit: ReturnType<typeof resolveRacketHit>['shuttle']) {
  let s = shuttleInit;
  let peakY = s.position.y;
  let hitNetFault = false;
  let groundPos = { x: s.position.x, y: s.position.y, z: s.position.z };
  let singlesIn = false;

  for (let i = 0; i < 1200; i++) {
    const res = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
    s = res.state;
    if (s.position.y > peakY) peakY = s.position.y;

    if (res.netCollision && !res.netCollision.crossedOver && res.netCollision.kind === 'mesh') {
      hitNetFault = true;
      groundPos = { ...res.netCollision.position };
      break;
    }
    if (res.groundImpact) {
      groundPos = { ...res.groundImpact.position };
      singlesIn = res.groundImpact.singlesCall.inBounds;
      break;
    }
  }

  return { peakY, hitNetFault, groundPos, singlesIn };
}

describe('M4.6 RK4 Aerodynamic Ballistic Solver & 3-Zone Charge Curve', () => {
  it('hits 3 distinct smash targets (Z = -2.8, -4.5, -6.2 m) from (0, 2.65, +3.5) with < 0.20 m error and 100% IN bounds', () => {
    const hitter = createPlayerState('attacker', 1, { x: 0, y: 0, z: 3.5 });
    const contactShuttle = createShuttleState({
      position: { x: 0, y: 2.65, z: 3.5 },
      velocity: { x: 0, y: -1.5, z: 8 },
    });

    const targets = [-2.8, -4.5, -6.2];
    const actualZs: number[] = [];
    const logs: string[] = [];

    // Warm up both Case 1 and Case 2 solver paths before benchmarking steady-state solver latency
    for (const tz of targets) {
      resolveRacketHit({
        player: hitter,
        shuttle: contactShuttle,
        intent: 'attack',
        aimTarget: { x: 0, y: 0, z: tz },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0,
        charge: 0.9,
        sweetSpotOffset: 0.12,
      });
    }

    const tBenchStart = performance.now();
    for (let rep = 0; rep < 30; rep++) {
      for (const tz of targets) {
        resolveRacketHit({
          player: hitter,
          shuttle: contactShuttle,
          intent: 'attack',
          aimTarget: { x: 0, y: 0, z: tz },
          sliceVelocity: { x: 0, y: 0, z: 0 },
          holdDurationSec: 0,
          charge: 0.9,
          sweetSpotOffset: 0.12,
        });
      }
    }
    const avgSolveMs = (performance.now() - tBenchStart) / (30 * targets.length);
    expect(avgSolveMs).toBeLessThan(0.5);

    for (const tz of targets) {
      const hit = resolveRacketHit({
        player: hitter,
        shuttle: contactShuttle,
        intent: 'attack',
        aimTarget: { x: 0, y: 0, z: tz },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0,
        charge: 0.9,
        sweetSpotOffset: 0.12,
      });

      expect(hit.quality).toBe('sweet_spot');
      expect(hit.shotCategory).toBe('smash');
      expect(hit.shuttle.velocity.y).toBeLessThan(0);

      const flight = simulateFullFlight(hit.shuttle);
      expect(flight.hitNetFault).toBe(false);
      expect(flight.singlesIn).toBe(true);

      const zErr = Math.abs(flight.groundPos.z - tz);
      expect(zErr).toBeLessThan(0.2);
      actualZs.push(flight.groundPos.z);

      logs.push(
        `targetZ=${tz.toFixed(1)}m -> actualZ=${flight.groundPos.z.toFixed(3)}m (err=${(zErr * 100).toFixed(1)}cm, speed=${hit.launchSpeedKmh.toFixed(1)}km/h, inBounds=${flight.singlesIn})`,
      );
    }

    // Ensure strict depth separation across all 3 targets
    expect(Math.abs(actualZs[1] - actualZs[0])).toBeGreaterThan(1.4);
    expect(Math.abs(actualZs[2] - actualZs[1])).toBeGreaterThan(1.4);

    console.info(`[M4.6 Smash Metrics (avgSolve=${avgSolveMs.toFixed(3)}ms)] ${logs.join(' | ')}`);
  });

  it('caps 100% overcharge landings to [6.75 m, 7.35 m] and constrains indoor clear/lift apex <= 9.5 m', () => {
    const scenarios: Array<{
      name: string;
      playerY: number;
      playerZ: number;
      shuttleY: number;
      shuttleZ: number;
      intent: ShotIntent;
      expectedCat: string;
    }> = [
      {
        name: 'smash',
        playerY: 0,
        playerZ: 3.5,
        shuttleY: 2.65,
        shuttleZ: 3.5,
        intent: 'attack',
        expectedCat: 'smash',
      },
      {
        name: 'drive',
        playerY: 0,
        playerZ: 3.2,
        shuttleY: 1.25,
        shuttleZ: 3.0,
        intent: 'attack',
        expectedCat: 'drive',
      },
      {
        name: 'clear',
        playerY: 0,
        playerZ: 5.2,
        shuttleY: 2.15,
        shuttleZ: 5.0,
        intent: 'defense',
        expectedCat: 'clear',
      },
      {
        name: 'lift',
        playerY: 0,
        playerZ: 1.8,
        shuttleY: 1.05,
        shuttleZ: 1.5,
        intent: 'defense',
        expectedCat: 'lift',
      },
    ];

    const logs: string[] = [];

    for (const sc of scenarios) {
      const player = createPlayerState('p', 1, { x: 0, y: sc.playerY, z: sc.playerZ });
      const shuttle = createShuttleState({
        position: { x: 0, y: sc.shuttleY, z: sc.shuttleZ },
        velocity: { x: 0, y: -1, z: 6 },
      });

      const hit = resolveRacketHit({
        player,
        shuttle,
        intent: sc.intent,
        aimTarget: { x: 0, y: 0, z: -6.55 },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.48,
        charge: 1.0,
        sweetSpotOffset: 0.12,
      });

      expect(hit.chargeZone).toBe('overcharge');
      expect(hit.shotCategory).toBe(sc.expectedCat);

      const flight = simulateFullFlight(hit.shuttle);
      expect(flight.hitNetFault).toBe(false);

      const absLandZ = Math.abs(flight.groundPos.z);
      const absLandX = Math.abs(flight.groundPos.x);
      if (sc.name === 'clear') {
        // M8.1: CLEAR 100% charge is hard-locked inside 6.690 m (+3 mm tol), 0% baseline OOB
        expect(absLandZ).toBeLessThanOrEqual(6.693);
        expect(absLandZ).toBeGreaterThanOrEqual(6.0);
      } else {
        expect(absLandZ).toBeGreaterThanOrEqual(6.75);
        expect(absLandZ).toBeLessThanOrEqual(7.35);
      }
      expect(absLandX).toBeLessThanOrEqual(BWF_COURT.SINGLES_HALF_WIDTH + 0.55);

      if (sc.name === 'clear' || sc.name === 'lift') {
        expect(flight.peakY).toBeLessThanOrEqual(9.5);
        expect(flight.peakY).toBeGreaterThanOrEqual(5.8);
      }

      logs.push(
        `${sc.name}: landZ=${flight.groundPos.z.toFixed(3)}m (overshoot=+${(absLandZ - 6.7).toFixed(3)}m), peakY=${flight.peakY.toFixed(2)}m, speed=${hit.launchSpeedKmh.toFixed(1)}km/h`,
      );
    }

    console.info(`[M4.6 Overcharge Metrics] ${logs.join(' | ')}`);
  });

  it('implements 3-zone charge progression (controllable -> sweet_power -> overcharge)', () => {
    const player = createPlayerState('p', 1, { x: 0, y: 0, z: 3.6 });
    const shuttle = createShuttleState({
      position: { x: 0, y: 2.55, z: 3.5 },
      velocity: { x: 0, y: -1, z: 6 },
    });

    const ctrl = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 0.5, y: 0, z: -6.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.2,
      charge: 0.25,
      sweetSpotOffset: 0.12,
    });
    const sweetPower = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 0.5, y: 0, z: -6.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.4,
      charge: 0.9,
      sweetSpotOffset: 0.12,
    });
    const overcharge = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 0.5, y: 0, z: -6.2 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.5,
      charge: 1.0,
      sweetSpotOffset: 0.12,
    });

    expect(ctrl.chargeZone).toBe('controllable');
    expect(sweetPower.chargeZone).toBe('sweet_power');
    expect(overcharge.chargeZone).toBe('overcharge');

    expect(sweetPower.launchSpeedMs).toBeGreaterThan(ctrl.launchSpeedMs);

    const ctrlFlight = simulateFullFlight(ctrl.shuttle);
    const sweetFlight = simulateFullFlight(sweetPower.shuttle);
    const overFlight = simulateFullFlight(overcharge.shuttle);

    expect(ctrlFlight.singlesIn).toBe(true);
    expect(sweetFlight.singlesIn).toBe(true);
    expect(Math.abs(overFlight.groundPos.z)).toBeGreaterThan(Math.abs(sweetFlight.groundPos.z));
    expect(Math.abs(overFlight.groundPos.z)).toBeLessThanOrEqual(7.35);
  });
});
