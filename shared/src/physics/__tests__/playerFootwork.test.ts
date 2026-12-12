import { describe, expect, it } from 'vitest';
import {
  DIVE_RECOVERY_SEC,
  FIXED_DT,
  LUNGE_RECOVERY_SEC,
  SPLIT_STEP_BOOST_DURATION,
  createPlayerState,
  stepPlayerFootwork,
} from '../index.js';

describe('Biomechanical Footwork, Split-Step & Dual-Layer Stamina', () => {
  it('timed Split-Step delivers measurable displacement advantage over no Split-Step and mistimed Split-Step', () => {
    const simSteps350ms = Math.round(SPLIT_STEP_BOOST_DURATION / FIXED_DT);
    const hopSteps = Math.ceil(0.11 / FIXED_DT);

    // 1. Timed Split-Step: triggered right at opponent hit (t = 0), then sprint +X for 350 ms after hop lands
    let pTimed = createPlayerState('timed', -1, { x: 0, y: 0, z: -3.5 });
    let t = 0;
    for (let i = 0; i < hopSteps; i++) {
      pTimed = stepPlayerFootwork(
        pTimed,
        {
          moveX: 0,
          moveZ: 0,
          splitStepPressed: i === 0,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          opponentLastHitTime: 0,
        },
        t,
      );
      t += FIXED_DT;
    }
    expect(pTimed.splitStepStatus).toBe('boost');
    expect(pTimed.splitStepBoostRemaining).toBeCloseTo(SPLIT_STEP_BOOST_DURATION, 2);

    for (let i = 0; i < simSteps350ms; i++) {
      pTimed = stepPlayerFootwork(
        pTimed,
        {
          moveX: 1,
          moveZ: 0,
          splitStepPressed: false,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          opponentLastHitTime: 0,
        },
        t,
      );
      t += FIXED_DT;
    }

    // 2. Baseline: no Split-Step, standing during hop period then sprinting +X for 350 ms
    let pNone = createPlayerState('none', -1, { x: 0, y: 0, z: -3.5 });
    let tNone = hopSteps * FIXED_DT;
    for (let i = 0; i < simSteps350ms; i++) {
      pNone = stepPlayerFootwork(
        pNone,
        {
          moveX: 1,
          moveZ: 0,
          splitStepPressed: false,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
        },
        tNone,
      );
      tNone += FIXED_DT;
    }

    // 3. Mistimed Split-Step (triggered 1.5 s after opponent hit)
    let pMissed = createPlayerState('missed', -1, { x: 0, y: 0, z: -3.5 });
    let tMissed = 1.5;
    for (let i = 0; i < hopSteps + simSteps350ms; i++) {
      pMissed = stepPlayerFootwork(
        pMissed,
        {
          moveX: i >= hopSteps ? 1 : 0,
          moveZ: 0,
          splitStepPressed: i === 0,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          opponentLastHitTime: 0,
        },
        tMissed,
      );
      tMissed += FIXED_DT;
    }
    expect(pMissed.splitStepStatus).toBe('missed');

    expect(pTimed.position.x).toBeGreaterThan(pNone.position.x + 0.3);
    expect(pNone.position.x).toBeGreaterThan(pMissed.position.x + 0.3);

    console.info(
      `[M3 Footwork Metrics] 350ms Sprint Displacement: timedSplitStep=${pTimed.position.x.toFixed(3)} m, baseline=${pNone.position.x.toFixed(3)} m, mistimed=${pMissed.position.x.toFixed(3)} m`,
    );
  });

  it('enforces Lunge & Dive burst stamina costs and recovery frames', () => {
    let p = createPlayerState('p1', -1, { x: 0, y: 0, z: -3.5 });
    p = stepPlayerFootwork(
      p,
      {
        moveX: 1,
        moveZ: 0,
        splitStepPressed: false,
        lungePressed: true,
        divePressed: false,
        jumpPressed: false,
      },
      0,
    );
    expect(p.action).toBe('lunge');
    expect(p.recoveryRemaining).toBeCloseTo(LUNGE_RECOVERY_SEC, 4);
    expect(p.burstStamina).toBeLessThan(85);

    let pDive = createPlayerState('p2', -1, { x: 0, y: 0, z: -3.5 });
    pDive = stepPlayerFootwork(
      pDive,
      {
        moveX: -1,
        moveZ: 0,
        splitStepPressed: false,
        lungePressed: false,
        divePressed: true,
        jumpPressed: false,
      },
      0,
    );
    expect(pDive.action).toBe('dive');
    expect(pDive.recoveryRemaining).toBeCloseTo(DIVE_RECOVERY_SEC, 4);
    expect(pDive.burstStamina).toBeLessThanOrEqual(70);
  });

  it('recovers burst stamina rapidly during dead ball and reduces jump height with fatigue', () => {
    let fresh = createPlayerState('fresh', -1);
    fresh = stepPlayerFootwork(
      fresh,
      { moveX: 0, moveZ: 0, splitStepPressed: false, lungePressed: false, divePressed: false, jumpPressed: true },
      0,
    );

    let tired = createPlayerState('tired', -1);
    tired.burstStamina = 15;
    tired.fatigue = 85;
    tired = stepPlayerFootwork(
      tired,
      { moveX: 0, moveZ: 0, splitStepPressed: false, lungePressed: false, divePressed: false, jumpPressed: true },
      0,
    );

    expect(fresh.velocity.y).toBeGreaterThan(tired.velocity.y + 0.9);

    // Dead ball rapid recovery (+48/s -> 1.5s recovers > 60)
    let recovering = { ...tired, isAirborne: false, velocity: { x: 0, y: 0, z: 0 } };
    for (let i = 0; i < 360; i++) {
      recovering = stepPlayerFootwork(
        recovering,
        {
          moveX: 0,
          moveZ: 0,
          splitStepPressed: false,
          lungePressed: false,
          divePressed: false,
          jumpPressed: false,
          isDeadBall: true,
        },
        i * FIXED_DT,
      );
    }
    expect(recovering.burstStamina).toBeGreaterThan(60);
  });
});
