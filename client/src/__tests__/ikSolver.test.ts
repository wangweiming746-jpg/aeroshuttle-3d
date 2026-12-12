import { createPlayerState } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { computeBoneQuaternion, solveTwoBoneIK } from '../scene/ikSolver.js';
import { evaluateFootIKGroundContact } from '../scene/ProceduralCharacterRig.js';

function dist(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

describe('solveTwoBoneIK & ProceduralCharacterRig', () => {
  it('reaches an interior target while preserving exact segment lengths', () => {
    const root = { x: 0, y: 0.9, z: 0 };
    const target = { x: 0.1, y: 0.05, z: 0.25 };
    const upperLen = 0.48;
    const lowerLen = 0.48;
    const poleDir = { x: 0, y: 0.2, z: 1 };

    const { midPos, endPos } = solveTwoBoneIK(root, target, upperLen, lowerLen, poleDir);

    expect(dist(root, midPos)).toBeCloseTo(upperLen, 4);
    expect(dist(midPos, endPos)).toBeCloseTo(lowerLen, 4);
    expect(dist(endPos, target)).toBeCloseTo(0, 4);
    // Knee/elbow bends along the forward (+Z) pole direction
    expect(midPos.z).toBeGreaterThan((root.z + endPos.z) * 0.5);
  });

  it('clamps endPos smoothly without breaking bone lengths when target is out of reach', () => {
    const root = { x: 0, y: 1.4, z: 0 };
    const target = { x: 0, y: 1.4, z: 2.5 };
    const upperLen = 0.35;
    const lowerLen = 0.35;
    const poleDir = { x: 0, y: -1, z: 0.2 };

    const { midPos, endPos } = solveTwoBoneIK(root, target, upperLen, lowerLen, poleDir);

    expect(dist(root, midPos)).toBeCloseTo(upperLen, 4);
    expect(dist(midPos, endPos)).toBeCloseTo(lowerLen, 4);
    expect(dist(root, endPos)).toBeLessThanOrEqual(upperLen + lowerLen + 1e-4);
    expect(endPos.z).toBeGreaterThan(0.65);
  });

  it('maintains 100% finite joints & unit quaternions across 1,000 extreme and randomized IK targets', () => {
    let seed = 20261212;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    const roots = [
      { x: 0, y: 0.84, z: 0 },
      { x: -0.22, y: 1.32, z: 0.1 },
    ];
    let finiteFailures = 0;

    for (let i = 0; i < 1000; i++) {
      const root = roots[i % 2];
      const upperLen = i % 2 === 0 ? 0.4 : 0.27;
      const lowerLen = i % 2 === 0 ? 0.4 : 0.27;
      let target: { x: number; y: number; z: number };
      let pole = { x: 0, y: 0.2, z: 1 };

      if (i < 10) {
        // Degenerate zero-distance target
        target = { ...root };
      } else if (i < 20) {
        // Tiny 1e-6 m separation + anti-parallel -Y pole check
        target = { x: root.x, y: root.y - 1e-6, z: root.z };
        pole = { x: 0, y: -1, z: 0 };
      } else if (i < 35) {
        // Extreme 100 m out-of-reach targets
        const angle = i * 0.7;
        target = { x: Math.cos(angle) * 100, y: Math.sin(angle) * 100, z: (i - 27) * 12 };
      } else {
        target = {
          x: root.x + (nextRand() - 0.5) * 3.0,
          y: root.y + (nextRand() - 0.5) * 3.0,
          z: root.z + (nextRand() - 0.5) * 3.0,
        };
      }

      const ik = solveTwoBoneIK(root, target, upperLen, lowerLen, pole);
      const qUpper = computeBoneQuaternion(root, ik.midPos);
      const qLower = computeBoneQuaternion(ik.midPos, ik.endPos);

      const vals = [
        ik.midPos.x,
        ik.midPos.y,
        ik.midPos.z,
        ik.endPos.x,
        ik.endPos.y,
        ik.endPos.z,
        qUpper.x,
        qUpper.y,
        qUpper.z,
        qUpper.w,
        qLower.x,
        qLower.y,
        qLower.z,
        qLower.w,
      ];
      if (!vals.every((v) => Number.isFinite(v))) {
        finiteFailures += 1;
      }
      const qNorm = Math.hypot(qUpper.x, qUpper.y, qUpper.z, qUpper.w);
      expect(qNorm).toBeCloseTo(1, 4);
      expect(dist(root, ik.midPos)).toBeCloseTo(upperLen, 4);
      expect(dist(ik.midPos, ik.endPos)).toBeCloseTo(lowerLen, 4);
    }

    expect(finiteFailures).toBe(0);
    // Anti-parallel edge check
    const antiQ = computeBoneQuaternion({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(antiQ.x, antiQ.y, antiQ.z, antiQ.w)).toBeCloseTo(1, 5);
  });

  it('glues stance foot sole to y=0 (< 0.002 m error) across standing, running, split-step, and lunge', () => {
    const base = createPlayerState('playerA1', -1, { x: 0, y: 0, z: -2.5 });
    const standing = evaluateFootIKGroundContact(base, 0, 0);
    expect(Math.abs(standing.leftSoleY)).toBeLessThan(0.002);
    expect(Math.abs(standing.rightSoleY)).toBeLessThan(0.002);

    const runner = { ...base, velocity: { x: 2.5, y: 0, z: 3.2 } };
    for (let k = 0; k < 20; k++) {
      const s = evaluateFootIKGroundContact(runner, k * 0.4, 0);
      expect(Math.abs(s.stanceSoleY)).toBeLessThan(0.002);
    }

    const split = { ...base, splitStepBoostRemaining: 0.2 };
    expect(Math.abs(evaluateFootIKGroundContact(split).stanceSoleY)).toBeLessThan(0.002);

    const lunge = { ...base, action: 'lunge' as const };
    const lungeSample = evaluateFootIKGroundContact(lunge);
    expect(Math.abs(lungeSample.leftSoleY)).toBeLessThan(0.002);
    expect(Math.abs(lungeSample.rightSoleY)).toBeLessThan(0.002);
  });
});
