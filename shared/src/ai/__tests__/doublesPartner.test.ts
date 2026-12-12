import { describe, expect, it } from 'vitest';
import { createPlayerState, createShuttleState } from '../../physics/index.js';
import {
  arbitrateDoublesShotOwnership,
  computeDoublesPartnerTarget,
  shouldPartnerIntercept,
} from '../index.js';

describe('2v2 Doubles AI Partner Positioning & Yielding', () => {
  it('switches cleanly between front-back attacking rotation and side-by-side defense while maintaining separation', () => {
    const ai = createPlayerState('playerA2', -1, { x: 0.4, y: 0, z: -2.2 });
    const partnerBack = createPlayerState('playerA1', -1, { x: -0.5, y: 0, z: -4.8 });
    const shuttle = createShuttleState({
      position: { x: 0.6, y: 2.0, z: 2.5 },
      velocity: { x: 0, y: 0, z: 12 },
    });

    // Our team attacked/hit last and partner is deep -> AI covers the front net T (attack_front)
    const attackFront = computeDoublesPartnerTarget(ai, partnerBack, shuttle, true);
    expect(attackFront.formation).toBe('attack_front');
    expect(Math.abs(attackFront.target.z)).toBeLessThan(2.5);

    // Partner moves up to the net -> AI drops to cover rear court (attack_back)
    const partnerNet = createPlayerState('playerA1', -1, { x: -0.2, y: 0, z: -2.0 });
    const attackBack = computeDoublesPartnerTarget(ai, partnerNet, shuttle, true);
    expect(attackBack.formation).toBe('attack_back');
    expect(Math.abs(attackBack.target.z)).toBeGreaterThan(4.0);

    // Opponents hold attack -> side-by-side defense opposite partner's X
    const defense = computeDoublesPartnerTarget(ai, partnerNet, shuttle, false);
    expect(defense.formation).toBe('defense_right');
    expect(defense.target.x).toBeGreaterThan(1.0);
    expect(
      Math.hypot(defense.target.x - partnerNet.position.x, defense.target.z - partnerNet.position.z),
    ).toBeGreaterThanOrEqual(1.0);
  });

  it('yields serve reception to activeReceiverSlot and yields close rally shots to human teammate', () => {
    const aiPartner = createPlayerState('playerA2', -1, { x: 1.1, y: 0, z: -3.2 });
    const human = createPlayerState('playerA1', -1, { x: -1.1, y: 0, z: -3.4 });

    // During serve flight toward human's box (playerA1), AI teammate must NOT steal the serve return
    const serveShuttle = createShuttleState({
      position: { x: 0.9, y: 1.5, z: -2.9 },
      velocity: { x: 0, y: -2, z: -8 },
    });
    expect(
      shouldPartnerIntercept(aiPartner, human, serveShuttle, true, 'playerA1', true),
    ).toBe(false);
    expect(
      shouldPartnerIntercept(aiPartner, human, serveShuttle, true, 'playerA2', true),
    ).toBe(true);

    // During open rally, even if AI is slightly closer by 0.25 m, AI yields to human teammate
    const midShuttle = createShuttleState({
      position: { x: 0.1, y: 1.6, z: -3.3 },
      velocity: { x: 0, y: -1, z: -6 },
    });
    expect(
      shouldPartnerIntercept(aiPartner, human, midShuttle, false, 'playerA1', true),
    ).toBe(false);

    // If shuttle is clearly in AI's half (> 0.55 m closer), AI intercepts cleanly
    const aiSideShuttle = createShuttleState({
      position: { x: 2.1, y: 1.6, z: -3.2 },
      velocity: { x: 0, y: -1, z: -6 },
    });
    expect(
      shouldPartnerIntercept(aiPartner, human, aiSideShuttle, false, 'playerA1', true),
    ).toBe(true);
  });

  it('maintains mutually exclusive ownership between human/AI & switches to side-by-side defense on high defensive lifts', () => {
    const human = createPlayerState('playerA1', -1, { x: -0.9, y: 0, z: -3.2 });
    const ai = createPlayerState('playerA2', -1, { x: 1.0, y: 0, z: -3.3 });
    const shuttleNearMid = { x: 0.15, y: 1.4, z: -3.1 };

    // Symmetric call from AI perspective vs Human perspective must never double-claim or double-yield
    const aiView = arbitrateDoublesShotOwnership({
      me: ai,
      partner: human,
      shuttleTarget: shuttleNearMid,
      isServeFlight: false,
      activeReceiverSlot: 'playerA1',
      partnerIsHuman: true,
      meIsHuman: false,
    });
    const humanView = arbitrateDoublesShotOwnership({
      me: human,
      partner: ai,
      shuttleTarget: shuttleNearMid,
      isServeFlight: false,
      activeReceiverSlot: 'playerA1',
      partnerIsHuman: false,
      meIsHuman: true,
    });
    expect(aiView.claimant).toBe(humanView.claimant);
    expect(aiView.meClaims !== humanView.meClaims).toBe(true);

    // Clearly closer to AI -> both agree AI claims
    const aiBall = { x: 2.3, y: 1.2, z: -3.2 };
    const aiClaim = arbitrateDoublesShotOwnership({
      me: ai,
      partner: human,
      shuttleTarget: aiBall,
      isServeFlight: false,
      activeReceiverSlot: 'playerA1',
      partnerIsHuman: true,
      meIsHuman: false,
    });
    const humanYield = arbitrateDoublesShotOwnership({
      me: human,
      partner: ai,
      shuttleTarget: aiBall,
      isServeFlight: false,
      activeReceiverSlot: 'playerA1',
      partnerIsHuman: false,
      meIsHuman: true,
    });
    expect(aiClaim.meClaims).toBe(true);
    expect(humanYield.meClaims).toBe(false);

    // High defensive clear/lift by our team switches formation to side-by-side defense instead of front-back attack
    const dummyShuttle = createShuttleState({
      position: { x: 0.4, y: 5.5, z: 3.5 },
      velocity: { x: 0, y: 1, z: 6 },
    });
    const highDefense = computeDoublesPartnerTarget(ai, human, dummyShuttle, true, true);
    expect(highDefense.formation).toBe('defense_right');
    expect(
      Math.hypot(highDefense.target.x - human.position.x, highDefense.target.z - human.position.z),
    ).toBeGreaterThanOrEqual(1.0);
  });
});
