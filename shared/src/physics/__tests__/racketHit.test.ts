import { describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  detectRacketShuttleCCD,
  resolveRacketHit,
  type RacketSweepPose,
} from '../index.js';

describe('Swept-Volume Racket CCD & 5-Factor Hit Mechanics', () => {
  it('catches a 95 m/s shuttle passing through a swinging racket face without tunneling', () => {
    const shuttlePrev = { x: 0, y: 2.1, z: -2.0 + 95 * FIXED_DT };
    const shuttleNext = { x: 0, y: 2.1, z: -2.0 - 95 * FIXED_DT };

    const racketPrev: RacketSweepPose = {
      center: { x: 0, y: 2.1, z: -2.12 },
      normal: { x: 0, y: 0, z: 1 },
      rightAxis: { x: 1, y: 0, z: 0 },
      upAxis: { x: 0, y: 1, z: 0 },
      velocity: { x: 0, y: 0, z: 22 },
      sliceTangentialSpeed: 0,
    };
    const racketNext: RacketSweepPose = {
      ...racketPrev,
      center: { x: 0, y: 2.1, z: -1.94 },
    };

    const ccd = detectRacketShuttleCCD(shuttlePrev, shuttleNext, racketPrev, racketNext);
    expect(ccd.hit).toBe(true);
    expect(ccd.quality).toBe('sweet_spot');
    expect(ccd.sweetSpotOffset).toBeLessThan(0.2);

    // Off-center frame rim test
    const rimCcd = detectRacketShuttleCCD(
      { x: 0.115, y: 2.1, z: shuttlePrev.z },
      { x: 0.115, y: 2.1, z: shuttleNext.z },
      racketPrev,
      racketNext,
    );
    expect(rimCcd.hit).toBe(true);
    expect(rimCcd.quality).toBe('frame_hit');
  });

  it('produces clear speed and trajectory separation between sweet_spot, off_center, and frame_hit', () => {
    const player = createPlayerState('p1', -1, { x: 0, y: 0.4, z: -3.2 });
    const shuttle = createShuttleState({
      position: { x: 0, y: 2.45, z: -2.8 },
      velocity: { x: 0, y: -2, z: -10 },
    });

    const sweet = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 1.5, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.12,
    });

    const offCenter = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 1.5, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.72,
      localOffsetX: 0.06,
    });

    const frameHit = resolveRacketHit({
      player,
      shuttle,
      intent: 'attack',
      aimTarget: { x: 1.5, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 1.05,
      localOffsetX: 0.1,
    });

    expect(sweet.quality).toBe('sweet_spot');
    expect(sweet.shotCategory).toBe('jump_smash');
    expect(offCenter.quality).toBe('off_center');
    expect(frameHit.quality).toBe('frame_hit');
    expect(frameHit.shotCategory).toBe('frame_mishit');

    expect(sweet.launchSpeedMs).toBeGreaterThan(offCenter.launchSpeedMs + 15);
    expect(offCenter.launchSpeedMs).toBeGreaterThan(frameHit.launchSpeedMs + 20);
    // Jump smash goes downward; frame hit pops erratically upward
    expect(sweet.shuttle.velocity.y).toBeLessThan(0);
    expect(frameHit.shuttle.velocity.y).toBeGreaterThan(0);

    console.info(
      `[M3 Hit Metrics] Jump Smash Speeds: sweetSpot=${sweet.launchSpeedKmh.toFixed(1)} km/h, offCenter=${offCenter.launchSpeedKmh.toFixed(1)} km/h, frameHit=${frameHit.launchSpeedKmh.toFixed(1)} km/h`,
    );
  });

  it('enforces contact-height geometry limits, slice spin, and body momentum superposition', () => {
    const basePlayer = createPlayerState('p1', -1, { x: 0, y: 0, z: -2.0 });

    // Low contact below net height with 'attack' intent cannot smash downward -> becomes upward drive
    const lowShuttle = createShuttleState({
      position: { x: 0, y: 1.05, z: -1.6 },
      velocity: { x: 0, y: -3, z: -8 },
    });
    const lowDrive = resolveRacketHit({
      player: basePlayer,
      shuttle: lowShuttle,
      intent: 'attack',
      aimTarget: { x: 0, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.15,
    });
    expect(lowDrive.shotCategory).toBe('drive');
    expect(lowDrive.shuttle.velocity.y).toBeGreaterThan(0);

    // Slice drop at net imparts high spin & lower forward speed
    const netTumble = resolveRacketHit({
      player: basePlayer,
      shuttle: createShuttleState({
        position: { x: 0, y: 1.35, z: -1.3 },
        velocity: { x: 0, y: -1, z: -5 },
      }),
      intent: 'control',
      aimTarget: { x: 1.0, y: 0, z: 1.3 },
      sliceVelocity: { x: 3.2, y: 0, z: 0.4 },
      holdDurationSec: 0.25,
      sweetSpotOffset: 0.18,
    });
    expect(netTumble.shotCategory).toBe('net_tumble');
    expect(Math.abs(netTumble.spinRadPerSec)).toBeGreaterThan(50);
    expect(netTumble.deceptionFactor).toBeGreaterThan(0.6);

    // Body momentum superposition: forward step smash vs backward lean smash
    const forwardPlayer = { ...basePlayer, position: { x: 0, y: 0.3, z: -3.2 }, velocity: { x: 0, y: 0, z: 4.5 } };
    const backwardPlayer = { ...basePlayer, position: { x: 0, y: 0.3, z: -3.2 }, velocity: { x: 0, y: 0, z: -4.5 } };
    const highShuttle = createShuttleState({
      position: { x: 0, y: 2.35, z: -2.8 },
      velocity: { x: 0, y: -1, z: -12 },
    });

    const fwdSmash = resolveRacketHit({
      player: forwardPlayer,
      shuttle: highShuttle,
      intent: 'attack',
      aimTarget: { x: 0, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.12,
    });
    const bwdSmash = resolveRacketHit({
      player: backwardPlayer,
      shuttle: highShuttle,
      intent: 'attack',
      aimTarget: { x: 0, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      sweetSpotOffset: 0.12,
    });

    expect(fwdSmash.launchSpeedMs).toBeGreaterThan(bwdSmash.launchSpeedMs + 12);
  });
});
