import { describe, expect, it } from 'vitest';
import { getNetTopHeight } from '../../rules/courtGeometry.js';
import { createSeededRng } from '../../rules/hawkEye.js';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  resolveRacketHit,
  stepShuttle,
} from '../index.js';

function simulateFlightWithNetCheck(shuttleInit: ReturnType<typeof resolveRacketHit>['shuttle']) {
  let s = shuttleInit;
  let outcome: 'in_bounds' | 'net_fault' | 'out_long' | 'out_side' = 'out_long';
  let netClearanceAtCross: number | null = null;
  let landedPos = { ...s.position };
  let prevZ = s.position.z;

  for (let i = 0; i < 1200; i++) {
    const res = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
    s = res.state;

    if (prevZ * s.position.z <= 0 && netClearanceAtCross === null) {
      netClearanceAtCross = s.position.y - getNetTopHeight(s.position.x);
    }
    prevZ = s.position.z;

    if (res.netCollision && !res.netCollision.crossedOver) {
      if (res.netCollision.kind === 'mesh' || res.netCollision.kind === 'post') {
        outcome = 'net_fault';
        landedPos = { ...res.netCollision.position };
        break;
      }
    }

    if (res.groundImpact) {
      landedPos = { ...res.groundImpact.position };
      if (res.groundImpact.singlesCall.inBounds) {
        outcome = 'in_bounds';
      } else if (Math.abs(landedPos.z) > 6.7 + 0.0135) {
        outcome = 'out_long';
      } else {
        outcome = 'out_side';
      }
      break;
    }
  }

  return { outcome, netClearanceAtCross, landedPos };
}

describe('M4.7 Dedicated Net Shot System & Backcourt Smash Balance', () => {
  it('produces tight Net Drop, Spinning Tumbling Net Shot (>=35 rad/s), Cross-Court Net Shot, and loose pop-up on overcharge', () => {
    const frontPlayer = createPlayerState('p_net', 1, { x: 0, y: 0, z: 1.4 });

    // 1. Tight Straight Net Drop
    const netDrop = resolveRacketHit({
      player: frontPlayer,
      shuttle: createShuttleState({
        position: { x: 0, y: 1.18, z: 1.28 },
        velocity: { x: 0, y: -1.5, z: 4 },
      }),
      intent: 'net_shot',
      aimTarget: { x: 0, y: 0, z: -0.95 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      charge: 0.2,
      sweetSpotOffset: 0.12,
    });
    expect(netDrop.shotCategory).toBe('net_drop');
    const dropSim = simulateFlightWithNetCheck(netDrop.shuttle);
    expect(dropSim.outcome).toBe('in_bounds');
    expect(dropSim.netClearanceAtCross).not.toBeNull();
    expect(dropSim.netClearanceAtCross!).toBeGreaterThanOrEqual(0.02);
    expect(dropSim.netClearanceAtCross!).toBeLessThanOrEqual(0.12);
    expect(Math.abs(dropSim.landedPos.z)).toBeGreaterThanOrEqual(0.25);
    expect(Math.abs(dropSim.landedPos.z)).toBeLessThanOrEqual(1.75);

    // 2. Spinning/Tumbling Net Shot
    const tumbleShot = resolveRacketHit({
      player: frontPlayer,
      shuttle: createShuttleState({
        position: { x: 0.35, y: 1.15, z: 1.25 },
        velocity: { x: 0, y: -1.2, z: 4 },
      }),
      intent: 'net_shot',
      aimTarget: { x: 0.4, y: 0, z: -1.05 },
      sliceVelocity: { x: 2.6, y: 0, z: 0.3 },
      holdDurationSec: 0.08,
      charge: 0.22,
      sweetSpotOffset: 0.14,
    });
    expect(tumbleShot.shotCategory).toBe('net_tumble');
    expect(Math.abs(tumbleShot.spinRadPerSec)).toBeGreaterThanOrEqual(35);
    const tumbleSim = simulateFlightWithNetCheck(tumbleShot.shuttle);
    expect(tumbleSim.outcome).toBe('in_bounds');
    expect(tumbleSim.netClearanceAtCross!).toBeGreaterThanOrEqual(0.02);
    expect(tumbleSim.netClearanceAtCross!).toBeLessThanOrEqual(0.12);
    expect(Math.abs(tumbleSim.landedPos.z)).toBeLessThan(1.98);

    // 3. Cross-Court Net Shot
    const crossPlayer = createPlayerState('p_cross', 1, { x: 1.65, y: 0, z: 1.45 });
    const crossShot = resolveRacketHit({
      player: crossPlayer,
      shuttle: createShuttleState({
        position: { x: 1.55, y: 1.22, z: 1.22 },
        velocity: { x: 0, y: -1.1, z: 4 },
      }),
      intent: 'net_shot',
      aimTarget: { x: -1.75, y: 0, z: -1.1 },
      sliceVelocity: { x: -1.2, y: 0, z: 0 },
      holdDurationSec: 0.05,
      charge: 0.2,
      sweetSpotOffset: 0.14,
    });
    expect(crossShot.shotCategory).toBe('cross_net');
    const crossSim = simulateFlightWithNetCheck(crossShot.shuttle);
    expect(crossSim.outcome).toBe('in_bounds');
    expect(crossSim.netClearanceAtCross!).toBeGreaterThanOrEqual(0.02);
    expect(crossSim.netClearanceAtCross!).toBeLessThanOrEqual(0.12);
    expect(Math.abs(crossSim.landedPos.z)).toBeLessThan(1.98);

    // 4. M8.1: 98% charged Net Shot stays tight & controlled (NO high pop-up "肉包球" penalty!)
    const looseShot = resolveRacketHit({
      player: frontPlayer,
      shuttle: createShuttleState({
        position: { x: 0, y: 1.15, z: 1.3 },
        velocity: { x: 0, y: -1, z: 4 },
      }),
      intent: 'net_shot',
      aimTarget: { x: 0, y: 0, z: -1.1 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.64,
      charge: 0.98,
      sweetSpotOffset: 0.14,
    });
    const looseSim = simulateFlightWithNetCheck(looseShot.shuttle);
    expect(looseSim.outcome).toBe('in_bounds');
    expect(looseSim.netClearanceAtCross!).toBeLessThanOrEqual(0.14);
    expect(Math.abs(looseSim.landedPos.z)).toBeLessThanOrEqual(1.9);

    console.info(
      `[M4.7 Net Shot Metrics] net_drop: clear=${dropSim.netClearanceAtCross!.toFixed(3)}m landZ=${dropSim.landedPos.z.toFixed(2)}m speed=${netDrop.launchSpeedKmh.toFixed(1)}km/h | net_tumble: clear=${tumbleSim.netClearanceAtCross!.toFixed(3)}m landZ=${tumbleSim.landedPos.z.toFixed(2)}m spin=${tumbleShot.spinRadPerSec.toFixed(1)}rad/s | cross_net: clear=${crossSim.netClearanceAtCross!.toFixed(3)}m land=(${crossSim.landedPos.x.toFixed(2)}, ${crossSim.landedPos.z.toFixed(2)}) | max_charge_net: clear=${looseSim.netClearanceAtCross!.toFixed(3)}m landZ=${looseSim.landedPos.z.toFixed(2)}m`,
    );
  });

  it('achieves >= 98% IN for high sweet-spot smashes and >= 95% IN for N=500 mixed backcourt smashes under M7.1 calibration', () => {
    const N = 500;
    const rngA = createSeededRng(47001);

    // Group A: High point (y0 >= 2.55 m) + Sweet-Spot backcourt smashes
    let inA = 0;
    let netA = 0;
    let outA = 0;

    for (let i = 0; i < N; i++) {
      const z0 = 3.6 + rngA() * 1.75; // 3.60..5.35 m
      const y0 = 2.55 + rngA() * 0.32; // 2.55..2.87 m
      const offset = 0.08 + rngA() * 0.26;
      const charge = 0.35 + rngA() * 0.55;
      const targetZ = -(3.4 + rngA() * 3.0);
      const targetX = (rngA() - 0.5) * 3.6;

      const player = createPlayerState('pA', 1, { x: targetX * 0.25, y: 0, z: z0 });
      const shuttle = createShuttleState({
        position: { x: targetX * 0.25, y: y0, z: z0 },
        velocity: { x: 0, y: -1, z: 6 },
      });

      const hit = resolveRacketHit({
        player,
        shuttle,
        intent: 'attack',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: charge * 0.45,
        charge,
        sweetSpotOffset: offset,
        rng: rngA,
      });

      const sim = simulateFlightWithNetCheck(hit.shuttle);
      if (sim.outcome === 'in_bounds') inA += 1;
      else if (sim.outcome === 'net_fault') netA += 1;
      else outA += 1;
    }

    const inRateA = (inA / N) * 100;
    expect(inRateA).toBeGreaterThanOrEqual(98);

    // Group B: Mixed real-match backcourt smashes (y0 in [2.10, 2.75], sweet + mild off-center, normal + off-balance, occasional slight overcharge)
    const rngB = createSeededRng(47002);
    let inB = 0;
    let netB = 0;
    let outLongB = 0;
    let outSideB = 0;

    for (let i = 0; i < N; i++) {
      const z0 = 3.6 + rngB() * 1.65;
      const y0 = 2.1 + rngB() * 0.65;
      const offset = 0.12 + rngB() * 0.62;
      const vz = (rngB() - 0.45) * 4.2; // mix forward step and backward lean
      const charge = 0.2 + rngB() * 0.77; // includes rare 95–97% slight overcharge
      const targetZ = -(2.85 + rngB() * 3.6);
      const targetX = (rngB() - 0.5) * 3.2;

      const player = createPlayerState('pB', 1, { x: targetX * 0.2, y: 0, z: z0 });
      player.velocity.z = vz;
      const shuttle = createShuttleState({
        position: { x: targetX * 0.2, y: y0, z: z0 },
        velocity: { x: 0, y: -1, z: 6 },
      });

      const hit = resolveRacketHit({
        player,
        shuttle,
        intent: 'attack',
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: charge * 0.45,
        charge,
        sweetSpotOffset: offset,
        rng: rngB,
      });

      const sim = simulateFlightWithNetCheck(hit.shuttle);
      if (sim.outcome === 'in_bounds') inB += 1;
      else if (sim.outcome === 'net_fault') netB += 1;
      else if (sim.outcome === 'out_long') outLongB += 1;
      else outSideB += 1;
    }

    const inRateB = (inB / N) * 100;
    const netRateB = (netB / N) * 100;
    const outLongRateB = (outLongB / N) * 100;

    console.info(
      `[M7.1 Smash Balance Metrics (N=${N})] GroupA (High SweetSpot): IN=${inRateA.toFixed(1)}% (${inA}/${N}), Net=${netA}, Out=${outA} | GroupB (Mixed Match): IN=${inRateB.toFixed(1)}% (${inB}/${N}), Net=${netRateB.toFixed(1)}% (${netB}/${N}), OutLong=${outLongRateB.toFixed(1)}% (${outLongB}/${N}), OutSide=${outSideB}`,
    );

    expect(inRateB).toBeGreaterThanOrEqual(95);
    expect(outLongRateB).toBeLessThanOrEqual(4);
  });
});
