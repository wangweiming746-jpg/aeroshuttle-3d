import { describe, expect, it } from 'vitest';
import {
  BWF_15_CONFIG,
  BWF_21_CONFIG,
  BWF_COURT,
  BWF_SHUTTLE,
  BwfMatchStateMachine,
  RallyTrajectoryRecorder,
  createMatchRuleConfig,
  evaluateLineJudgeCall,
  evaluateTrueGroundCall,
} from '../index.js';

function awardPoints(
  sm: BwfMatchStateMachine,
  winner: 'playerA' | 'playerB',
  count: number,
): void {
  const faultPlayer = winner === 'playerA' ? 'playerB' : 'playerA';
  for (let i = 0; i < count; i++) {
    sm.recordNonChallengeableFault(faultPlayer, 'test point');
    sm.commitPendingTransitions();
  }
}

describe('BWF Dual Formats (BWF_21 & BWF_15), Law 1.3 & Hawk-Eye IRS', () => {
  it('enforces BWF_21 deuce (20-20 win by 2), 30-pt cap (29-29 -> 30), 11-pt interval & deciding game ends swap', () => {
    const sm = new BwfMatchStateMachine(createMatchRuleConfig('BWF_21'));

    // Reach 11-9 in Game 1 -> triggers 11-point technical interval
    awardPoints(sm, 'playerA', 10);
    awardPoints(sm, 'playerB', 9);
    expect(sm.getState().pendingInterval).toBe(false);
    awardPoints(sm, 'playerA', 1);
    expect(sm.getState().pendingInterval).toBe(true);
    sm.acknowledgeBreak();

    // Bring to 20-20 deuce
    awardPoints(sm, 'playerB', 11); // A: 11, B: 20
    awardPoints(sm, 'playerA', 9); // A: 20, B: 20
    expect(sm.getState().pendingNextGame).toBe(false);

    // 21-20 must NOT win game (need 2-point lead)
    awardPoints(sm, 'playerA', 1);
    expect(sm.getState().scores.playerA).toBe(21);
    expect(sm.getState().pendingNextGame).toBe(false);

    // 22-20 wins Game 1
    sm.recordNonChallengeableFault('playerB', 'game 1 win');
    expect(sm.getState().gamesWon.playerA).toBe(1);
    expect(sm.getState().pendingNextGame).toBe(true);
    sm.commitPendingTransitions();
    expect(sm.getState().currentGame).toBe(2);
    expect(sm.getState().sidesSwapped).toBe(true);
    expect(sm.getState().windMultiplier).toBe(-1);

    // Game 2: test 29-29 -> 30th point immediately wins
    awardPoints(sm, 'playerA', 20);
    awardPoints(sm, 'playerB', 20);
    for (let p = 20; p < 29; p++) {
      awardPoints(sm, 'playerA', 1);
      awardPoints(sm, 'playerB', 1);
    }
    expect(sm.getState().scores).toEqual({ playerA: 29, playerB: 29 });

    sm.recordNonChallengeableFault('playerA', 'B wins 30-29');
    expect(sm.getState().gamesWon).toEqual({ playerA: 1, playerB: 1 });
    sm.commitPendingTransitions();

    // Game 3 (deciding game): reaching 11 points triggers change of ends & reverses windMultiplier
    expect(sm.getState().currentGame).toBe(3);
    const windBefore11 = sm.getState().windMultiplier;
    const swappedBefore11 = sm.getState().sidesSwapped;
    awardPoints(sm, 'playerA', 11);
    expect(sm.getState().decidingEndsSwitched).toBe(true);
    expect(sm.getState().pendingChangeOfEnds).toBe(true);
    expect(sm.getState().sidesSwapped).toBe(!swappedBefore11);
    expect(sm.getState().windMultiplier).toBe(windBefore11 === 1 ? -1 : 1);
  });

  it('enforces BWF_15 deuce (14-14 win by 2), 21-pt cap (20-20 -> 21), 8-pt interval & deciding game ends swap', () => {
    expect(BWF_15_CONFIG.targetPoints).toBe(15);
    expect(BWF_15_CONFIG.capPoints).toBe(21);
    expect(BWF_15_CONFIG.intervalPoints).toBe(8);

    const sm = new BwfMatchStateMachine(createMatchRuleConfig('BWF_15'));

    // 8-point technical interval in Game 1
    awardPoints(sm, 'playerA', 7);
    expect(sm.getState().pendingInterval).toBe(false);
    awardPoints(sm, 'playerA', 1);
    expect(sm.getState().pendingInterval).toBe(true);
    sm.acknowledgeBreak();

    // 14-14 deuce
    awardPoints(sm, 'playerB', 14);
    awardPoints(sm, 'playerA', 6);
    expect(sm.getState().scores).toEqual({ playerA: 14, playerB: 14 });

    // 15-14 continues; alternating points reach 20-20 without 2-point lead
    awardPoints(sm, 'playerA', 1);
    expect(sm.getState().pendingNextGame).toBe(false);
    awardPoints(sm, 'playerB', 1); // 15-15
    for (let p = 15; p < 20; p++) {
      awardPoints(sm, 'playerA', 1);
      awardPoints(sm, 'playerB', 1);
    }
    expect(sm.getState().scores).toEqual({ playerA: 20, playerB: 20 });
    sm.recordNonChallengeableFault('playerB', 'A wins 21-20 cap');
    expect(sm.getState().gamesWon.playerA).toBe(1);
    sm.commitPendingTransitions();

    // Game 2 won by B (15-0)
    awardPoints(sm, 'playerB', 15);
    expect(sm.getState().gamesWon).toEqual({ playerA: 1, playerB: 1 });
    expect(sm.getState().currentGame).toBe(3);

    // Deciding Game 3 at 8 points triggers change of ends + wind flip
    const windBefore8 = sm.getState().windMultiplier;
    awardPoints(sm, 'playerB', 8);
    expect(sm.getState().decidingEndsSwitched).toBe(true);
    expect(sm.getState().pendingChangeOfEnds).toBe(true);
    expect(sm.getState().windMultiplier).toBe(windBefore8 === 1 ? -1 : 1);
  });

  it('implements BWF Law 1.3 millimeter precision (0.1 mm overlap = IN, 0.1 mm outside = OUT)', () => {
    const r = BWF_SHUTTLE.CORK_RADIUS; // 13.5 mm
    const edgeX = BWF_COURT.SINGLES_HALF_WIDTH; // 2.59 m

    // 0.1 mm overlap with outer edge of 40 mm white sideline => IN
    const inBy01Mm = evaluateTrueGroundCall({ x: edgeX + r - 0.0001, y: r, z: 4.0 }, 'singles', r);
    expect(inBy01Mm.trueInBounds).toBe(true);
    expect(inBy01Mm.onLine).toBe(true);
    expect(inBy01Mm.marginMm).toBeCloseTo(0.1, 4);

    // 0.1 mm outside outer edge => OUT
    const outBy01Mm = evaluateTrueGroundCall({ x: edgeX + r + 0.0001, y: r, z: 4.0 }, 'singles', r);
    expect(outBy01Mm.trueInBounds).toBe(false);
    expect(outBy01Mm.marginMm).toBeCloseTo(-0.1, 4);
  });

  it('enforces Line Judge modes (exact vs realistic <= 35 mm dispute zone) and singles service court parity', () => {
    const r = BWF_SHUTTLE.CORK_RADIUS;
    const trueFarOut = evaluateTrueGroundCall({ x: 2.75, y: r, z: 4.0 }, 'singles', r);
    const exactCfg = createMatchRuleConfig('BWF_21', { lineJudgeMode: 'exact' });
    const realisticCfg = createMatchRuleConfig('BWF_21', { lineJudgeMode: 'realistic' });

    // Beyond 35 mm: never errs even with rng returning 0
    const farCall = evaluateLineJudgeCall(trueFarOut, { x: 2.75, y: r, z: 4.0 }, realisticCfg, () => 0);
    expect(farCall.calledInBounds).toBe(false);
    expect(farCall.wasLineJudgeError).toBe(false);

    // Inside 35 mm: exact mode never errs; realistic mode can err with low rng
    const closeTrueIn = evaluateTrueGroundCall(
      { x: BWF_COURT.SINGLES_HALF_WIDTH + r - 0.002, y: r, z: 4.0 },
      'singles',
      r,
    );
    expect(
      evaluateLineJudgeCall(closeTrueIn, { x: 2.6015, y: r, z: 4.0 }, exactCfg, () => 0).calledInBounds,
    ).toBe(true);
    expect(
      evaluateLineJudgeCall(closeTrueIn, { x: 2.6015, y: r, z: 4.0 }, realisticCfg, () => 0.01)
        .wasLineJudgeError,
    ).toBe(true);

    // Singles service court parity: even = right, odd = left
    const sm = new BwfMatchStateMachine(BWF_21_CONFIG);
    expect(sm.getServerServiceCourt()).toBe('right'); // 0-0
    awardPoints(sm, 'playerA', 1);
    expect(sm.getServerServiceCourt()).toBe('left'); // 1-0
    awardPoints(sm, 'playerA', 1);
    expect(sm.getServerServiceCourt()).toBe('right'); // 2-0
  });

  it('handles Hawk-Eye IRS: overturn reverses score/serve & keeps count; upheld deducts 1; resets on new game', () => {
    const sm = new BwfMatchStateMachine(createMatchRuleConfig('BWF_21'));
    const recorder = new RallyTrajectoryRecorder();
    recorder.record(0.1, { x: 0, y: 1.5, z: 2.0 }, { x: 0, y: -2, z: 12 }, { x: 0, y: -0.2, z: 0.98 }, 0);
    recorder.record(0.4, { x: 2.601, y: 0.0135, z: 4.2 }, { x: 0, y: -6, z: 4 }, { x: 0, y: -0.9, z: 0.4 }, 0);

    // 1. Player A hits a true IN (margin ~2.5 mm) but Line Judge falsely calls OUT -> B gets preliminary point
    const landing1 = sm.recordGroundLanding({
      impactPos: { x: BWF_COURT.SINGLES_HALF_WIDTH + BWF_SHUTTLE.CORK_RADIUS - 0.0025, y: 0.0135, z: 4.2 },
      lastHitter: 'playerA',
      isServeShot: false,
      forceLineJudgeError: true,
    });
    expect(landing1.lineCall?.calledInBounds).toBe(false);
    expect(landing1.lineCall?.trueInBounds).toBe(true);
    expect(sm.getState().scores).toEqual({ playerA: 0, playerB: 1 });
    expect(sm.getState().server).toBe('playerB');

    // Player A challenges -> OVERTURNED! Score reverses to 1-0 A, serve returns to A, challenges stay 2!
    const ch1 = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(ch1.accepted).toBe(true);
    expect(ch1.outcome?.overturned).toBe(true);
    expect(sm.getState().scores).toEqual({ playerA: 1, playerB: 0 });
    expect(sm.getState().server).toBe('playerA');
    expect(sm.getState().challengesRemaining.playerA).toBe(2);

    // 2. Second challenge on same point is rejected
    const dupCh = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(dupCh.accepted).toBe(false);

    // 3. Non-challengeable fault rejects challenge
    sm.recordNonChallengeableFault('playerA', 'net fault');
    const netCh = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(netCh.accepted).toBe(false);

    // 4. Failed challenges deduct 1 each; at 0 remaining, further challenges are rejected
    sm.recordGroundLanding({
      impactPos: { x: 2.66, y: 0.0135, z: 4.0 }, // clearly OUT, within 100 mm of 2.59 m singles sideline
      lastHitter: 'playerA',
      isServeShot: false,
      forceLineJudgeError: false,
    });
    const fail1 = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(fail1.accepted).toBe(true);
    expect(fail1.outcome?.overturned).toBe(false);
    expect(sm.getState().challengesRemaining.playerA).toBe(1);

    sm.recordGroundLanding({
      impactPos: { x: 2.66, y: 0.0135, z: 4.0 },
      lastHitter: 'playerA',
      isServeShot: false,
      forceLineJudgeError: false,
    });
    const fail2 = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(fail2.accepted).toBe(true);
    expect(sm.getState().challengesRemaining.playerA).toBe(0);

    sm.recordGroundLanding({
      impactPos: { x: 2.66, y: 0.0135, z: 4.0 },
      lastHitter: 'playerA',
      isServeShot: false,
      forceLineJudgeError: false,
    });
    const noLeft = sm.requestChallenge('playerA', recorder.getFinalFlightFrames(0.4), 'playerA', false);
    expect(noLeft.accepted).toBe(false);

    // 5. Winning Game 1 resets challenges to 2 in Game 2
    awardPoints(sm, 'playerA', 21);
    expect(sm.getState().currentGame).toBe(2);
    expect(sm.getState().challengesRemaining).toEqual({ playerA: 2, playerB: 2 });
  });
});
