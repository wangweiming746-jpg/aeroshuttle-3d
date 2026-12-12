import { describe, expect, it } from 'vitest';
import type { PlayerFrameInput } from '../input/inputManager.js';
import { HAWKEYE_REPLAY_TOTAL_SEC, OfflineMatchController } from '../match/offlineMatchController.js';

function makeIdleInput(overrides: Partial<PlayerFrameInput> = {}): PlayerFrameInput {
  return {
    moveX: 0,
    moveZ: 0,
    splitStepPressed: false,
    lungePressed: false,
    divePressed: false,
    jumpPressed: false,
    holdIntent: null,
    releaseIntent: null,
    holdDurationSec: 0,
    sliceVelocity: { x: 0, y: 0, z: 0 },
    aimTarget: { x: 1.2, y: 0, z: 5.5 },
    gamepadConnected: false,
    ...overrides,
  };
}

describe('OfflineMatchController M3 & M3.5 Rules / Hawk-Eye Integration', () => {
  it('executes human serve -> AI return -> human HUD feedback & Split-Step state updates', () => {
    const match = new OfflineMatchController('normal', 'BWF_21', 'exact');
    expect(match.getPhase()).toBe('SERVE_READY');

    // 1. Human serves with defense (high serve)
    match.update(1 / 60, makeIdleInput({ releaseIntent: 'defense' }));
    expect(match.getPhase()).toBe('IN_RALLY');
    const serveFeedback = match.getHUDState().lastHitFeedback;
    expect(serveFeedback).not.toBeNull();
    expect(serveFeedback!.hitter).toBe('human');
    expect(serveFeedback!.launchSpeedKmh).toBeGreaterThan(80);

    // 2. Simulate rally until AI hits back, then trigger Split-Step on human
    let aiHitSeen = false;
    for (let f = 0; f < 180; f++) {
      match.update(1 / 60, makeIdleInput());
      const hud = match.getHUDState();
      if (hud.lastHitFeedback?.hitter === 'ai') {
        aiHitSeen = true;
        match.update(1 / 60, makeIdleInput({ splitStepPressed: true }));
        break;
      }
    }

    expect(aiHitSeen).toBe(true);
    expect(match.getHUDState().rallyCount).toBeGreaterThanOrEqual(2);

    // Advance 140 ms so Split-Step hop lands into 350 ms boost window
    for (let f = 0; f < 9; f++) {
      match.update(1 / 60, makeIdleInput({ moveX: 1 }));
    }
    expect(match.getHUDState().splitStepStatus).toBe('boost');
    expect(match.getHUDState().splitStepBoostMs).toBeGreaterThan(200);
  });

  it('supports BWF_15 format switching and full 3-stage Hawk-Eye replay overturn via debug edge shot', () => {
    const match = new OfflineMatchController('normal', 'BWF_15', 'realistic');
    expect(match.getHUDState().rulePresetId).toBe('BWF_15');
    expect(match.getHUDState().humanChallenges).toBe(2);

    // Trigger debug edge shot #1 (true IN with forced Line Judge mis-call OUT)
    match.triggerDebugEdgeShot();
    expect(match.getPhase()).toBe('IN_RALLY');

    // Advance until shuttle lands and enters CHALLENGE_WINDOW
    for (let f = 0; f < 240; f++) {
      match.update(1 / 60, makeIdleInput());
      if (match.getPhase() === 'CHALLENGE_WINDOW') {
        break;
      }
    }

    expect(match.getPhase()).toBe('CHALLENGE_WINDOW');
    let hud = match.getHUDState();
    expect(hud.canHumanChallenge).toBe(true);
    expect(hud.lastLineCall?.calledInBounds).toBe(false);
    expect(hud.lastLineCall?.trueInBounds).toBe(true);
    expect(hud.aiScore).toBe(1);
    expect(hud.humanScore).toBe(0);

    // Human challenges -> enters 3-stage HAWKEYE_REPLAY, overturns score to 1-0 human, keeps 2 challenges!
    const accepted = match.requestHumanChallenge();
    expect(accepted).toBe(true);
    expect(match.getPhase()).toBe('HAWKEYE_REPLAY');

    hud = match.getHUDState();
    expect(hud.hawkEyeReplay?.stage).toBe(1);
    expect(hud.hawkEyeReplay?.outcome.overturned).toBe(true);
    expect(hud.hawkEyeReplay?.outcome.replayFrames.length).toBeGreaterThan(10);
    expect(hud.humanScore).toBe(1);
    expect(hud.aiScore).toBe(0);
    expect(hud.humanChallenges).toBe(2);

    // Advance through Stage 2 (t = 2.0 s) and Stage 3 (t = 4.2 s)
    for (let i = 0; i < 40; i++) {
      match.update(0.05, makeIdleInput());
    }
    expect(match.getHUDState().hawkEyeReplay?.stage).toBe(2);

    for (let i = 0; i < 44; i++) {
      match.update(0.05, makeIdleInput());
    }
    expect(match.getHUDState().hawkEyeReplay?.stage).toBe(3);

    // Finish replay -> returns to SERVE_READY cleanly
    const remainingSteps = Math.ceil((HAWKEYE_REPLAY_TOTAL_SEC - 4.0) / 0.05) + 5;
    for (let i = 0; i < remainingSteps; i++) {
      match.update(0.05, makeIdleInput());
    }
    expect(match.getPhase()).toBe('SERVE_READY');
    expect(match.getHUDState().humanScore).toBe(1);
  });
});
