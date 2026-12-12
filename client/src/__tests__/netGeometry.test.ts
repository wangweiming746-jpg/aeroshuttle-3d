import { BWF_COURT, getNetBottomHeight, getNetTopHeight } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { computeParabolicNetMeshData } from '../scene/netGeometry.js';

describe('BWF 3D Parabolic Net Geometry Data', () => {
  it('derives net dimensions strictly from shared BWF_COURT constants', () => {
    const segments = 64;
    const data = computeParabolicNetMeshData(segments);

    expect(data.mesh.columns).toBe(segments + 1);
    expect(data.tape.columns).toBe(segments + 1);

    // Check left post (i=0), center (i=32), right post (i=64)
    const tapePos = data.tape.positions;
    const meshPos = data.mesh.positions;

    // Left post
    expect(tapePos[0]).toBeCloseTo(-BWF_COURT.DOUBLES_HALF_WIDTH, 6);
    expect(tapePos[3 * 1 + 1]).toBeCloseTo(BWF_COURT.NET_POST_HEIGHT, 6);

    // Center column (i=32)
    const centerBotIdx = 32 * 2;
    const centerTopIdx = centerBotIdx + 1;
    expect(tapePos[centerTopIdx * 3]).toBeCloseTo(0, 6);
    expect(tapePos[centerTopIdx * 3 + 1]).toBeCloseTo(BWF_COURT.NET_CENTER_HEIGHT, 6);
    expect(meshPos[centerBotIdx * 3 + 1]).toBeCloseTo(BWF_COURT.NET_CENTER_BOTTOM_HEIGHT, 6);

    // Right post (i=64)
    const rightTopIdx = 64 * 2 + 1;
    expect(tapePos[rightTopIdx * 3]).toBeCloseTo(BWF_COURT.DOUBLES_HALF_WIDTH, 6);
    expect(tapePos[rightTopIdx * 3 + 1]).toBeCloseTo(BWF_COURT.NET_POST_HEIGHT, 6);

    // Every single column matches getNetTopHeight(x) & getNetBottomHeight(x)
    for (let i = 0; i <= segments; i++) {
      const botIdx = i * 2;
      const topIdx = botIdx + 1;
      const x = tapePos[topIdx * 3];
      expect(tapePos[topIdx * 3 + 1]).toBeCloseTo(getNetTopHeight(x), 6);
      expect(meshPos[botIdx * 3 + 1]).toBeCloseTo(getNetBottomHeight(x), 6);
    }
  });
});
