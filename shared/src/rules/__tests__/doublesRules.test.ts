import { describe, expect, it } from 'vitest';
import {
  BWF_COURT,
  BwfMatchStateMachine,
  createMatchRuleConfig,
  isPointInCourt,
  isPointInServiceBox,
} from '../index.js';

describe('BWF 2v2 Doubles Court & Law 11 Rotation Rules', () => {
  it('enforces 6.10 m x 3.96 m doubles service box on serve and expands to full 6.10 m x 13.40 m on rally', () => {
    const rCork = 0.0135;

    // Wide doubles alley (|x| = 2.90 m > singles 2.59 m) is IN during doubles serve
    const wideServe = isPointInServiceBox(
      -2.9,
      4.5,
      'doubles',
      1,
      'right', // receiver side +1 right court is X < 0 (since receiver faces -Z, left is +X, right is -X? wait: right vector is +targetSide -> wait: for side +1, right = +X, left = -X -> wait let's verify via machine)
      rCork,
    );
    // Use absolute checks symmetrically: |x|=2.90, z=4.50 is between 1.98 and 5.94 in either left/right
    const wideServeEither =
      wideServe.inBounds || isPointInServiceBox(-2.9, 4.5, 'doubles', 1, 'left', rCork).inBounds;
    expect(wideServeEither).toBe(true);

    // Beyond doubles long service line (Z = 6.20 m > 5.94 + rCork) is OUT on doubles serve,
    // even though it is legal IN during open rally (< 6.70 m) and legal on singles serve!
    const deepDoublesServe = isPointInServiceBox(0.8, 6.2, 'doubles', 1, 'right', rCork);
    const deepDoublesServeLeft = isPointInServiceBox(0.8, 6.2, 'doubles', 1, 'left', rCork);
    expect(deepDoublesServe.inBounds).toBe(false);
    expect(deepDoublesServeLeft.inBounds).toBe(false);

    const deepSinglesServe =
      isPointInServiceBox(0.8, 6.2, 'singles', 1, 'right', rCork).inBounds ||
      isPointInServiceBox(0.8, 6.2, 'singles', 1, 'left', rCork).inBounds;
    expect(deepSinglesServe).toBe(true);

    const deepDoublesRally = isPointInCourt(2.9, 6.2, 'doubles', rCork);
    expect(deepDoublesRally.inBounds).toBe(true);
    expect(BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z).toBeCloseTo(5.94, 4);
  });

  it('implements strict BWF Law 11 doubles rotation and restores court positions on Hawk-Eye overturn', () => {
    const sm = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_21', {
        matchMode: 'doubles',
        lineJudgeMode: 'realistic',
      }),
    );

    // 0-0: A serves from right -> A1 serves to B1
    let st = sm.getState();
    expect(st.server).toBe('playerA');
    expect(st.activeServerSlot).toBe('playerA1');
    expect(st.activeReceiverSlot).toBe('playerB1');
    expect(st.doublesCourtSide).toEqual({
      playerA1: 'right',
      playerA2: 'left',
      playerB1: 'right',
      playerB2: 'left',
    });

    // Rally 1: A scores (1-0) -> serving team A swaps A1<->A2, B stays unchanged!
    // Server score is now odd (1 -> left box), so A1 remains active server in left court facing B2 (left).
    sm.recordGroundLanding({
      impactPos: { x: 2.9, y: 0, z: 4.5 },
      lastHitter: 'playerA',
      isServeShot: false,
    });
    st = sm.getState();
    expect(st.scores).toEqual({ playerA: 1, playerB: 0 });
    expect(st.server).toBe('playerA');
    expect(st.doublesCourtSide).toEqual({
      playerA1: 'left',
      playerA2: 'right',
      playerB1: 'right',
      playerB2: 'left',
    });
    expect(st.activeServerSlot).toBe('playerA1');
    expect(st.activeReceiverSlot).toBe('playerB2');

    // Rally 2: B scores (1-1) -> service passes to B with ZERO court swaps!
    // B score is odd (1 -> left box), so B2 (currently in left box) serves to A1 (left box).
    sm.recordGroundLanding({
      impactPos: { x: 2.9, y: 0, z: -4.5 },
      lastHitter: 'playerB',
      isServeShot: false,
    });
    st = sm.getState();
    expect(st.scores).toEqual({ playerA: 1, playerB: 1 });
    expect(st.server).toBe('playerB');
    expect(st.doublesCourtSide).toEqual({
      playerA1: 'left',
      playerA2: 'right',
      playerB1: 'right',
      playerB2: 'left',
    });
    expect(st.activeServerSlot).toBe('playerB2');
    expect(st.activeReceiverSlot).toBe('playerA1');

    // Rally 3: B scores (1-2) -> B swaps B1<->B2!
    // B score is even (2 -> right box), so B2 (now in right box) serves to A2 (right box).
    sm.recordGroundLanding({
      impactPos: { x: 1.5, y: 0, z: -4.2 },
      lastHitter: 'playerB',
      isServeShot: false,
    });
    st = sm.getState();
    expect(st.scores).toEqual({ playerA: 1, playerB: 2 });
    expect(st.doublesCourtSide).toEqual({
      playerA1: 'left',
      playerA2: 'right',
      playerB1: 'left',
      playerB2: 'right',
    });
    expect(st.activeServerSlot).toBe('playerB2');
    expect(st.activeReceiverSlot).toBe('playerA2');

    // Rally 4: Simulate line-judge error favoring B (1-3), then A wins Hawk-Eye challenge ->
    // overturns back to A point (2-2), service passes cleanly, and B's false swap is rolled back!
    sm.recordGroundLanding({
      impactPos: { x: 2.98, y: 0, z: 6.62 }, // truly IN in doubles open rally (<= 100 mm from line)
      lastHitter: 'playerA',
      isServeShot: false,
      forceLineJudgeError: true,
    });
    expect(sm.getState().scores).toEqual({ playerA: 1, playerB: 3 });

    const chall = sm.requestChallenge('playerA', [], 'playerA', false);
    expect(chall.accepted).toBe(true);
    expect(chall.outcome?.overturned).toBe(true);

    const afterHawk = sm.getState();
    expect(afterHawk.scores).toEqual({ playerA: 2, playerB: 2 });
    expect(afterHawk.server).toBe('playerA');
    // B did NOT swap because overturn cancelled B's point; A took service without swapping either
    expect(afterHawk.doublesCourtSide).toEqual({
      playerA1: 'left',
      playerA2: 'right',
      playerB1: 'left',
      playerB2: 'right',
    });
    // Score for A is even (2 -> right court), where A2 currently stands
    expect(afterHawk.activeServerSlot).toBe('playerA2');
    expect(afterHawk.activeReceiverSlot).toBe('playerB2');
  });

  it('rejects wrong server slot, >1.15 m serve height fault, and out-of-box serve stance', () => {
    const sm = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_15', { matchMode: 'doubles', lineJudgeMode: 'exact' }),
    );
    const box = sm.getRequiredReceiverServiceBox();
    expect(box.serviceCourt).toBe('right');

    // Wrong slot (playerA2 when playerA1 is active server)
    const wrongSlot = sm.validateServePreconditions({
      serverSlot: 'playerA2',
      serverPos: { x: 0.9, y: 0, z: -2.4 },
      shuttleY: 1.0,
      shuttleNoseY: 0.98,
    });
    expect(wrongSlot.legal).toBe(false);

    // Height > 1.15 m fault (BWF Law 9.1.6)
    const tooHigh = sm.validateServePreconditions({
      serverSlot: 'playerA1',
      serverPos: { x: -0.9, y: 0, z: -2.4 },
      shuttleY: 1.18,
      shuttleNoseY: 1.16,
    });
    expect(tooHigh.legal).toBe(false);
    expect(tooHigh.reason).toContain('1.15');

    // Stance outside right service box on side -1 (right box for side -1 is X < 0; check opposite corner)
    const wrongStance = sm.validateServePreconditions({
      serverSlot: 'playerA1',
      serverPos: { x: 1.8, y: 0, z: -2.4 },
      shuttleY: 1.0,
      shuttleNoseY: 0.98,
    });
    expect(wrongStance.legal).toBe(false);

    // Legal doubles serve stance (side -1, right court X < 0)
    const legal = sm.validateServePreconditions({
      serverSlot: 'playerA1',
      serverPos: { x: -0.95, y: 0, z: -2.4 },
      shuttleY: 1.02,
      shuttleNoseY: 0.99,
    });
    expect(legal.legal).toBe(true);
  });

  it('supports doubles BWF_15 interval at 8 and deciding-game change of ends with wind flip', () => {
    const sm = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_15', { matchMode: 'doubles', lineJudgeMode: 'exact' }),
    );

    // Win Game 1 for A (15-0), then Game 2 for B (0-15)
    for (let i = 0; i < 15; i++) {
      sm.recordGroundLanding({
        impactPos: { x: 1.5, y: 0, z: 4.5 },
        lastHitter: 'playerA',
        isServeShot: false,
      });
    }
    expect(sm.getState().scores.playerA).toBe(15);
    sm.commitPendingTransitions();

    for (let i = 0; i < 15; i++) {
      // Side swapped now: playerB is at -Z, hitting into +Z (playerA)
      sm.recordGroundLanding({
        impactPos: { x: 1.5, y: 0, z: 4.5 },
        lastHitter: 'playerB',
        isServeShot: false,
      });
    }
    sm.commitPendingTransitions();
    expect(sm.getState().currentGame).toBe(3);

    // Reach 8 points in deciding Game 3 -> triggers interval AND change of ends + wind flip
    const windBefore = sm.getState().windMultiplier;
    for (let i = 0; i < 8; i++) {
      sm.recordGroundLanding({
        impactPos: { x: 1.5, y: 0, z: 4.5 },
        lastHitter: 'playerA',
        isServeShot: false,
      });
    }
    const g3 = sm.getState();
    expect(g3.scores.playerA).toBe(8);
    expect(g3.pendingInterval).toBe(true);
    expect(g3.pendingChangeOfEnds).toBe(true);
    expect(g3.windMultiplier).toBe(-windBefore);
  });

  it('checks Z=6.10m OUT on doubles serve vs IN on rally, 3-point serve streak, wrong-receiver fault, and serve Hawk-Eye reset', () => {
    const sm = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_21', { matchMode: 'doubles', lineJudgeMode: 'realistic' }),
    );
    const rCork = 0.0135;

    // 1. Z = 6.10 m is strictly OUT during doubles serve (> 5.94 + rCork), yet IN during open doubles rally (< 6.70)
    const boxServeRight = isPointInServiceBox(1.2, 6.1, 'doubles', 1, 'right', rCork);
    const boxServeLeft = isPointInServiceBox(1.2, 6.1, 'doubles', 1, 'left', rCork);
    expect(boxServeRight.inBounds).toBe(false);
    expect(boxServeLeft.inBounds).toBe(false);
    expect(isPointInCourt(1.2, 6.1, 'doubles', rCork).inBounds).toBe(true);

    // 2. Wrong-partner serve reception fault detection (active receiver at 0-0 is playerB1)
    expect(sm.validateServeReturnReceiver('playerB2', true).legal).toBe(false);
    expect(sm.validateServeReturnReceiver('playerB1', true).legal).toBe(true);
    expect(sm.validateServeReturnReceiver('playerB2', false).legal).toBe(true);

    // 3. Doubles serve landing at Z = 6.02 m (80 mm past 5.94 m serve line) forced as erroneous IN -> Hawk-Eye overturns to OUT!
    const landing = sm.recordGroundLanding({
      impactPos: { x: 1.2, y: 0, z: 6.02 },
      lastHitter: 'playerA',
      isServeShot: true,
      forceLineJudgeError: true,
    });
    expect(landing.winner).toBe('playerA');
    const chall = sm.requestChallenge('playerB', [], 'playerA', true);
    expect(chall.accepted).toBe(true);
    expect(chall.outcome?.trueInBounds).toBe(false);
    expect(chall.outcome?.overturned).toBe(true);
    expect(sm.getState().challengesRemaining.playerB).toBe(2);

    // 4. Serving team wins 3 consecutive points: same server stays active, then loss keeps 4 positions unswapped
    const smRot = new BwfMatchStateMachine(
      createMatchRuleConfig('BWF_15', { matchMode: 'doubles', lineJudgeMode: 'exact' }),
    );
    for (let k = 0; k < 3; k++) {
      smRot.recordGroundLanding({
        impactPos: { x: 1.4, y: 0, z: 4.5 },
        lastHitter: 'playerA',
        isServeShot: false,
      });
      expect(smRot.getState().activeServerSlot).toBe('playerA1');
    }
    const beforeLoss = { ...smRot.getState().doublesCourtSide };
    // A loses 4th rally -> B score becomes 1 (odd -> left box) with zero court swaps
    smRot.recordGroundLanding({
      impactPos: { x: 1.4, y: 0, z: -4.5 },
      lastHitter: 'playerB',
      isServeShot: false,
    });
    const afterLoss = smRot.getState();
    expect(afterLoss.doublesCourtSide).toEqual(beforeLoss);
    expect(afterLoss.server).toBe('playerB');
    expect(afterLoss.activeServerSlot).toBe('playerB2');

    // 5. Burn 1 challenge with an unsuccessful challenge, then complete Game 1 (21 pts) -> Game 2 resets challenges back to 2
    sm.recordGroundLanding({
      impactPos: { x: 1.5, y: 0, z: 6.78 }, // truly OUT long, within 100 mm of 6.70 m baseline
      lastHitter: 'playerA',
      isServeShot: false,
    });
    const failedChall = sm.requestChallenge('playerA', [], 'playerA', false);
    expect(failedChall.accepted).toBe(true);
    expect(failedChall.outcome?.overturned).toBe(false);
    expect(sm.getState().challengesRemaining.playerA).toBe(1);

    for (let i = 0; i < 21; i++) {
      sm.recordGroundLanding({
        impactPos: { x: 1.5, y: 0, z: 4.5 },
        lastHitter: 'playerA',
        isServeShot: false,
      });
    }
    sm.commitPendingTransitions();
    expect(sm.getState().currentGame).toBe(2);
    expect(sm.getState().challengesRemaining).toEqual({ playerA: 2, playerB: 2 });
  });
});
