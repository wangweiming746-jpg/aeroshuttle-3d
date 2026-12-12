import { describe, expect, it } from 'vitest';
import { BWF_COURT, BWF_SHUTTLE } from '../../rules/bwfConstants.js';
import {
  BwfMatchStateMachine,
  DEFAULT_EGREGIOUS_ERROR_RATE,
  MAX_EGREGIOUS_ERROR_RATE,
  MIN_EGREGIOUS_ERROR_RATE,
  clampEgregiousErrorRate,
  createMatchRuleConfig,
  createSeededRng,
  evaluateLineJudgeCall,
  evaluateTrueGroundCall,
  shouldAIChallenge,
} from '../../rules/index.js';

describe('M4.7 Rare Egregious Line Judge Blunder System (<= 100 mm, 0.01%–0.1%)', () => {
  it('enforces [0.0001, 0.001] clamping bounds and default 0.0005 configuration', () => {
    const cfgDefault = createMatchRuleConfig('BWF_21');
    expect(cfgDefault.lineJudge.egregiousMaxDistanceMm).toBe(100);
    expect(cfgDefault.lineJudge.egregiousErrorRate).toBe(DEFAULT_EGREGIOUS_ERROR_RATE);

    expect(clampEgregiousErrorRate(0.00001)).toBe(MIN_EGREGIOUS_ERROR_RATE);
    expect(clampEgregiousErrorRate(0.05)).toBe(MAX_EGREGIOUS_ERROR_RATE);
    expect(clampEgregiousErrorRate(0.0007)).toBeCloseTo(0.0007, 8);
  });

  it('matches statistical rate over N=200,000 samples at 65 mm and strictly 0 blunders over N=50,000 at 105 mm', () => {
    const cfg = createMatchRuleConfig('BWF_21', {
      lineJudgeMode: 'realistic',
      lineJudge: { egregiousMaxDistanceMm: 100, egregiousErrorRate: 0.0005 },
    });

    // 1. Place shuttle 65 mm inside singles sideline (between 35 mm dispute zone and 100 mm limit)
    const impact65 = {
      x: BWF_COURT.SINGLES_HALF_WIDTH + BWF_SHUTTLE.CORK_RADIUS - 0.065,
      y: BWF_SHUTTLE.CORK_RADIUS,
      z: 3.5,
    };
    const true65 = evaluateTrueGroundCall(impact65, 'singles');
    expect(true65.trueInBounds).toBe(true);
    expect(true65.absDistanceToLineMm).toBeCloseTo(65, 1);

    const rng200k = createSeededRng(20261212);
    const SAMPLES = 200_000;
    let blunderCount = 0;

    for (let i = 0; i < SAMPLES; i++) {
      const call = evaluateLineJudgeCall(true65, impact65, cfg, rng200k);
      if (call.callType === 'EGREGIOUS_BLUNDER') {
        blunderCount += 1;
        expect(call.calledInBounds).toBe(false);
        expect(call.wasLineJudgeError).toBe(true);
      }
    }

    const ratePct = (blunderCount / SAMPLES) * 100;
    expect(blunderCount).toBeGreaterThanOrEqual(70);
    expect(blunderCount).toBeLessThanOrEqual(130);
    expect(ratePct).toBeGreaterThanOrEqual(0.035);
    expect(ratePct).toBeLessThanOrEqual(0.065);

    // 2. Beyond 100 mm (105 mm inside sideline) over 50,000 samples -> strictly 0 errors
    const impact105 = {
      x: BWF_COURT.SINGLES_HALF_WIDTH + BWF_SHUTTLE.CORK_RADIUS - 0.105,
      y: BWF_SHUTTLE.CORK_RADIUS,
      z: 3.5,
    };
    const true105 = evaluateTrueGroundCall(impact105, 'singles');
    expect(true105.absDistanceToLineMm).toBeCloseTo(105, 1);

    const rng50k = createSeededRng(998877);
    let over100Errors = 0;
    for (let i = 0; i < 50_000; i++) {
      const call = evaluateLineJudgeCall(true105, impact105, cfg, rng50k);
      if (call.wasLineJudgeError) over100Errors += 1;
    }
    expect(over100Errors).toBe(0);

    // 3. Exact mode at 65 mm -> strictly 0 errors
    const exactCfg = createMatchRuleConfig('BWF_21', {
      lineJudgeMode: 'exact',
      lineJudge: { egregiousMaxDistanceMm: 100, egregiousErrorRate: 0.001 },
    });
    let exactErrors = 0;
    for (let i = 0; i < 10_000; i++) {
      const call = evaluateLineJudgeCall(true65, impact65, exactCfg, rng50k);
      if (call.wasLineJudgeError) exactErrors += 1;
    }
    expect(exactErrors).toBe(0);

    console.info(
      `[M4.7 Egregious Judge Metrics] N=200,000 @ 65mm (rate=0.05%): blunders=${blunderCount} (${ratePct.toFixed(4)}%) | N=50,000 @ 105mm (>100mm): errors=${over100Errors} | exactMode @ 65mm: errors=${exactErrors}`,
    );
  });

  it('triggers immediate AI challenge & 100% Hawk-Eye overturn preserving challenge count on 78 mm blunder', () => {
    const sm = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_21', { lineJudgeMode: 'realistic' }),
    );

    const impact78 = {
      x: BWF_COURT.SINGLES_HALF_WIDTH + BWF_SHUTTLE.CORK_RADIUS - 0.078,
      y: BWF_SHUTTLE.CORK_RADIUS,
      z: 4.1,
    };

    const res = sm.recordGroundLanding({
      impactPos: impact78,
      lastHitter: 'playerA',
      isServeShot: false,
      forceEgregiousBlunder: true,
    });

    expect(res.lineCall?.callType).toBe('EGREGIOUS_BLUNDER');
    expect(res.lineCall?.trueInBounds).toBe(true);
    expect(res.lineCall?.calledInBounds).toBe(false);
    expect(res.lineCall?.absDistanceToLineMm).toBeCloseTo(78, 1);
    expect(sm.getState().scores).toEqual({ playerA: 0, playerB: 1 });

    // Even at 78 mm (> 32 mm edge threshold), AI challenges immediately if disadvantaged
    expect(shouldAIChallenge(res.lineCall, false, 2)).toBe(true);

    // Player A challenges -> 100% overturned to 1-0 and challenge count remains 2
    const challengeRes = sm.requestChallenge('playerA', [], 'playerA', false);
    expect(challengeRes.accepted).toBe(true);
    expect(challengeRes.outcome?.overturned).toBe(true);
    expect(challengeRes.outcome?.challengesRemainingAfter).toBe(2);
    expect(sm.getState().scores).toEqual({ playerA: 1, playerB: 0 });
    expect(sm.getState().challengesRemaining.playerA).toBe(2);
  });
});
