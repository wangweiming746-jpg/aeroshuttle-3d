import { describe, expect, it } from 'vitest';
import { getNetTopHeight } from '../../rules/courtGeometry.js';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  resolveContextualShot,
  resolveRacketHit,
  resolveServeTarget,
  stepShuttle,
  type ContextualShotType,
  type TacticalShotCategory,
} from '../index.js';

function simulateShot(shuttleInit: ReturnType<typeof resolveRacketHit>['shuttle']) {
  let s = shuttleInit;
  let peakY = s.position.y;
  let netClearance: number | null = null;
  let hitNetFault = false;
  let landedPos = { ...s.position };
  let prevZ = s.position.z;

  for (let i = 0; i < 1200; i++) {
    const res = stepShuttle(s, { stopOnGround: true }, FIXED_DT);
    s = res.state;
    if (s.position.y > peakY) peakY = s.position.y;

    if (prevZ * s.position.z <= 0 && netClearance === null) {
      netClearance = s.position.y - getNetTopHeight(s.position.x);
    }
    prevZ = s.position.z;

    if (res.netCollision && !res.netCollision.crossedOver) {
      if (res.netCollision.kind === 'mesh' || res.netCollision.kind === 'post') {
        hitNetFault = true;
        landedPos = { ...res.netCollision.position };
        break;
      }
    }
    if (res.groundImpact) {
      landedPos = { ...res.groundImpact.position };
      break;
    }
  }

  return { peakY, netClearance, hitNetFault, landedPos };
}

describe('M4.8 Contextual Shot Matrix & Universal Hold Charge System', () => {
  it('resolves all 8 contextual shot variants strictly across ATTACK / CLEAR_LIFT / TRANSITION_NET', () => {
    const target = { x: 0.5, y: 0, z: -4.2 };
    const sliceZero = { x: 0, y: 0, z: 0 };

    const cases: Array<{
      name: string;
      category: TacticalShotCategory;
      playerZ: number;
      contactY: number;
      contactZ: number;
      charge: number;
      expectedType: ContextualShotType;
      expectedGolden: [number, number];
    }> = [
      {
        name: 'Front High ATTACK -> NET_KILL',
        category: 'ATTACK',
        playerZ: 1.6,
        contactY: 1.85,
        contactZ: 1.2,
        charge: 0.88,
        expectedType: 'NET_KILL',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Back High ATTACK -> SMASH',
        category: 'ATTACK',
        playerZ: 4.5,
        contactY: 2.55,
        contactZ: 4.2,
        charge: 0.9,
        expectedType: 'SMASH',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Mid/Low ATTACK -> DRIVE',
        category: 'ATTACK',
        playerZ: 3.5,
        contactY: 1.3,
        contactZ: 3.3,
        charge: 0.4,
        expectedType: 'DRIVE',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Back High CLEAR_LIFT -> CLEAR',
        category: 'CLEAR_LIFT',
        playerZ: 4.8,
        contactY: 2.05,
        contactZ: 4.6,
        charge: 0.88,
        expectedType: 'CLEAR',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Front/Low CLEAR_LIFT -> LIFT',
        category: 'CLEAR_LIFT',
        playerZ: 1.5,
        contactY: 1.25,
        contactZ: 1.3,
        charge: 0.88,
        expectedType: 'LIFT',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Front TRANSITION_NET -> NET_SHOT',
        category: 'TRANSITION_NET',
        playerZ: 1.4,
        contactY: 1.18,
        contactZ: 1.2,
        charge: 0.15,
        expectedType: 'NET_SHOT',
        expectedGolden: [0.0, 0.5],
      },
      {
        name: 'Back High TRANSITION_NET -> DROP',
        category: 'TRANSITION_NET',
        playerZ: 4.6,
        contactY: 2.25,
        contactZ: 4.4,
        charge: 0.72,
        expectedType: 'DROP',
        expectedGolden: [0.45, 0.95],
      },
      {
        name: 'Back Low TRANSITION_NET -> DROP (M8.1)',
        category: 'TRANSITION_NET',
        playerZ: 4.4,
        contactY: 1.05,
        contactZ: 4.1,
        charge: 0.65,
        expectedType: 'DROP',
        expectedGolden: [0.45, 0.95],
      },
    ];

    for (const c of cases) {
      const dec = resolveContextualShot(
        c.category,
        { x: 0, y: 0, z: c.playerZ },
        { x: 0, y: c.contactY, z: c.contactZ },
        target,
        c.charge,
        sliceZero,
      );
      expect(dec.shotType).toBe(c.expectedType);
      expect(dec.goldenRange).toEqual(c.expectedGolden);
    }
  });

  it('maintains valid tap floors, universal charge curves, strict <=7.35 m / <=9.2 m bounds, and net shot precision vs pop-up', () => {
    const charges = [0.05, 0.5, 0.9, 1.0];
    const logs: string[] = [];

    // 1. ATTACK (SMASH & DRIVE) + CLEAR_LIFT (CLEAR & LIFT) across all 4 charge levels
    const setups: Array<{
      name: string;
      category: TacticalShotCategory;
      intent: 'attack' | 'defense' | 'control';
      playerZ: number;
      contactY: number;
      contactZ: number;
      aimZ: number;
    }> = [
      {
        name: 'SMASH',
        category: 'ATTACK',
        intent: 'attack',
        playerZ: 3.8,
        contactY: 2.6,
        contactZ: 3.6,
        aimZ: -6.2,
      },
      {
        name: 'DRIVE',
        category: 'ATTACK',
        intent: 'attack',
        playerZ: 3.2,
        contactY: 1.45,
        contactZ: 3.0,
        aimZ: -6.4,
      },
      {
        name: 'CLEAR',
        category: 'CLEAR_LIFT',
        intent: 'defense',
        playerZ: 4.8,
        contactY: 2.1,
        contactZ: 4.6,
        aimZ: -6.45,
      },
      {
        name: 'LIFT',
        category: 'CLEAR_LIFT',
        intent: 'defense',
        playerZ: 1.7,
        contactY: 1.05,
        contactZ: 1.5,
        aimZ: -6.45,
      },
    ];

    for (const sc of setups) {
      const player = createPlayerState('p', 1, { x: 0, y: 0, z: sc.playerZ });
      const shuttle = createShuttleState({
        position: { x: 0, y: sc.contactY, z: sc.contactZ },
        velocity: { x: 0, y: -1, z: 5 },
      });

      const speeds: number[] = [];
      for (const ch of charges) {
        const hit = resolveRacketHit({
          player,
          shuttle,
          intent: sc.intent,
          shotCategory: sc.category,
          aimTarget: { x: 0, y: 0, z: sc.aimZ },
          sliceVelocity: { x: 0, y: 0, z: 0 },
          holdDurationSec: ch * 0.65,
          charge: ch,
          sweetSpotOffset: 0.12,
        });
        const sim = simulateShot(hit.shuttle);
        expect(sim.hitNetFault).toBe(false);
        expect(hit.launchSpeedMs).toBeGreaterThan(20); // Solid tap floor even at 0.05
        expect(Math.abs(sim.landedPos.z)).toBeLessThanOrEqual(7.35);

        if (sc.category === 'CLEAR_LIFT') {
          expect(sim.peakY).toBeLessThanOrEqual(9.2);
          expect(sim.peakY).toBeGreaterThanOrEqual(5.0);
        }

        speeds.push(hit.launchSpeedKmh);
        logs.push(
          `${sc.name}@${ch.toFixed(2)}: spd=${hit.launchSpeedKmh.toFixed(1)}km/h peakY=${sim.peakY.toFixed(2)}m landZ=${sim.landedPos.z.toFixed(2)}m`,
        );
      }

      // Tap (0.05) should remain strong, Golden (0.90) should be >= tap
      expect(speeds[2]).toBeGreaterThanOrEqual(speeds[0] * 0.98);
    }

    // 2. TRANSITION_NET: NET_SHOT at 0.05, 0.15 (golden), 0.50, 0.90 (push), 1.00 (overcharge pop-up)
    const netPlayer = createPlayerState('pn', 1, { x: 0, y: 0, z: 1.4 });
    const netShuttle = createShuttleState({
      position: { x: 0, y: 1.18, z: 1.25 },
      velocity: { x: 0, y: -1.2, z: 4 },
    });

    const netGolden = resolveRacketHit({
      player: netPlayer,
      shuttle: netShuttle,
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0, y: 0, z: -1.05 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.15 * 0.65,
      charge: 0.15,
      sweetSpotOffset: 0.12,
    });
    const simNetGolden = simulateShot(netGolden.shuttle);
    expect(simNetGolden.hitNetFault).toBe(false);
    expect(simNetGolden.netClearance!).toBeGreaterThanOrEqual(0.025);
    expect(simNetGolden.netClearance!).toBeLessThanOrEqual(0.09);
    expect(Math.abs(simNetGolden.landedPos.z)).toBeLessThan(1.98);

    const netTap = resolveRacketHit({
      player: netPlayer,
      shuttle: netShuttle,
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0, y: 0, z: -1.05 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.05 * 0.65,
      charge: 0.05,
      sweetSpotOffset: 0.12,
    });
    const simNetTap = simulateShot(netTap.shuttle);
    expect(simNetTap.hitNetFault).toBe(false);
    expect(Math.abs(simNetTap.landedPos.z)).toBeLessThan(1.98);

    const netOver = resolveRacketHit({
      player: netPlayer,
      shuttle: netShuttle,
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0, y: 0, z: -1.05 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.65,
      charge: 1.0,
      sweetSpotOffset: 0.12,
    });
    const simNetOver = simulateShot(netOver.shuttle);
    // M8.1: High-charge NET_SHOT stays tight & controlled (zero pop-up penalty)
    expect(netOver.chargeZone).toBe('controllable');
    expect(simNetOver.netClearance!).toBeLessThanOrEqual(0.14);

    // 3. DROP & SOFT_TRANSITION across 0.05..1.00
    const backDropPlayer = createPlayerState('p_drop', 1, { x: 0, y: 0, z: 4.4 });
    const dropRes = resolveRacketHit({
      player: backDropPlayer,
      shuttle: createShuttleState({
        position: { x: 0, y: 2.25, z: 4.2 },
        velocity: { x: 0, y: -1, z: 5 },
      }),
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0.8, y: 0, z: -2.2 },
      sliceVelocity: { x: 1.5, y: 0, z: 0 },
      holdDurationSec: 0.5,
      charge: 0.78,
      sweetSpotOffset: 0.14,
    });
    expect(dropRes.shotCategory).toBe('slice_drop');
    expect(dropRes.contextualShotType).toBe('DROP');
    const simDrop = simulateShot(dropRes.shuttle);
    expect(simDrop.hitNetFault).toBe(false);
    expect(Math.abs(simDrop.landedPos.z)).toBeLessThanOrEqual(3.8);

    const softRes = resolveRacketHit({
      player: backDropPlayer,
      shuttle: createShuttleState({
        position: { x: 0, y: 1.05, z: 4.0 },
        velocity: { x: 0, y: -2, z: 9 },
      }),
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: 0.2, y: 0, z: -1.4 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.4,
      charge: 0.62,
      sweetSpotOffset: 0.14,
    });
    expect(softRes.shotCategory).toBe('slice_drop');
    expect(softRes.contextualShotType).toBe('DROP');
    const simSoft = simulateShot(softRes.shuttle);
    expect(simSoft.hitNetFault).toBe(false);
    expect(Math.abs(simSoft.landedPos.z)).toBeLessThanOrEqual(2.6);

    // 4. 3-Button Serve Mapping (ATTACK -> flick, CLEAR_LIFT -> high, TRANSITION_NET -> short)
    const server = createPlayerState('srv', -1, { x: -0.85, y: 0, z: -2.45 });
    const serveShuttle = createShuttleState({
      position: { x: -1.0, y: 1.04, z: -2.11 },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0.1, z: 1 },
    });
    for (const srvCat of ['ATTACK', 'CLEAR_LIFT', 'TRANSITION_NET'] as const) {
      const { targetX, targetZ, serveStyle } = resolveServeTarget({
        category: srvCat,
        rawAim: { x: 1.1, y: 0, z: 3.0 },
        charge: srvCat === 'TRANSITION_NET' ? 0.18 : 0.75,
        serviceCourt: 'right',
        oppSide: 1,
        matchMode: 'singles',
      });
      const hitSrv = resolveRacketHit({
        player: server,
        shuttle: serveShuttle,
        intent: 'serve',
        shotCategory: srvCat,
        serveStyle,
        aimTarget: { x: targetX, y: 0, z: targetZ },
        sliceVelocity: { x: 0, y: 0, z: 0 },
        holdDurationSec: 0.25,
        charge: srvCat === 'TRANSITION_NET' ? 0.18 : 0.75,
        sweetSpotOffset: 0.16,
      });
      const simSrv = simulateShot(hitSrv.shuttle);
      expect(simSrv.hitNetFault).toBe(false);
      expect(Math.abs(simSrv.landedPos.z)).toBeGreaterThanOrEqual(1.98);
      expect(Math.abs(simSrv.landedPos.z)).toBeLessThanOrEqual(6.7);
    }

    console.info(
      `[M4.8 Universal Charge Metrics] NET@0.15: clear=${simNetGolden.netClearance!.toFixed(3)}m landZ=${simNetGolden.landedPos.z.toFixed(2)}m | NET@1.00: popupClear=${simNetOver.netClearance!.toFixed(3)}m | DROP@0.78: landZ=${simDrop.landedPos.z.toFixed(2)}m | SOFT@0.62: landZ=${simSoft.landedPos.z.toFixed(2)}m | ${logs.join(' | ')}`,
    );
  });
});
