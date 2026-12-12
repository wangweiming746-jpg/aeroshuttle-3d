import { describe, expect, it } from 'vitest';
import {
  BWF_COURT,
  BWF_RULES,
  BWF_SHUTTLE,
  getCourtLines,
  isPointInCourt,
  isPointInServiceBox,
  isServeHeightLegal,
  isWholeShuttleBelowServeLine,
} from '../index.js';

describe('BWF Court Dimensions, White Lines, Service Boxes & Rules', () => {
  it('matches exact statutory BWF dimensions and shuttle specs', () => {
    expect(BWF_COURT.COURT_LENGTH).toBe(13.4);
    expect(BWF_COURT.HALF_COURT_LENGTH).toBe(6.7);
    expect(BWF_COURT.DOUBLES_WIDTH).toBe(6.1);
    expect(BWF_COURT.DOUBLES_HALF_WIDTH).toBe(3.05);
    expect(BWF_COURT.SINGLES_WIDTH).toBe(5.18);
    expect(BWF_COURT.SINGLES_HALF_WIDTH).toBe(2.59);
    expect(BWF_COURT.SIDE_TRAMLINE_WIDTH).toBeCloseTo(0.46, 6);
    expect(BWF_COURT.SHORT_SERVICE_LINE_Z).toBe(1.98);
    expect(BWF_COURT.DOUBLES_LONG_SERVICE_INSET).toBe(0.76);
    expect(BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z).toBe(5.94);
    expect(BWF_COURT.DOUBLES_SERVICE_BOX_LENGTH).toBe(3.96);
    expect(BWF_COURT.LINE_WIDTH).toBe(0.04);
    expect(BWF_COURT.NET_POST_HEIGHT).toBe(1.55);
    expect(BWF_COURT.NET_CENTER_HEIGHT).toBe(1.524);
    expect(BWF_COURT.NET_MESH_HEIGHT).toBe(0.76);
    expect(BWF_COURT.NET_CENTER_BOTTOM_HEIGHT).toBeCloseTo(0.764, 6);
    expect(BWF_SHUTTLE.SHUTTLE_MASS_DEFAULT).toBe(0.005);
    expect(BWF_SHUTTLE.FEATHER_COUNT).toBe(16);
    expect(BWF_RULES.SERVE_MAX_HEIGHT).toBe(1.15);
  });

  it('evaluates singles vs doubles boundaries and 40 mm white lines as IN', () => {
    // Center court
    expect(isPointInCourt(0, 3.0, 'singles').inBounds).toBe(true);
    expect(isPointInCourt(0, 3.0, 'doubles').inBounds).toBe(true);

    // Exactly on singles outer sideline edge (2.59 m) -> IN & onLine
    const singlesEdge = isPointInCourt(2.59, 4.0, 'singles');
    expect(singlesEdge.inBounds).toBe(true);
    expect(singlesEdge.onLine).toBe(true);

    // Side tramline zone (2.75 m): OUT for singles, IN for doubles
    expect(isPointInCourt(2.75, 4.0, 'singles').inBounds).toBe(false);
    expect(isPointInCourt(-2.75, -4.0, 'singles').inBounds).toBe(false);
    expect(isPointInCourt(2.75, 4.0, 'doubles').inBounds).toBe(true);
    expect(isPointInCourt(-2.75, -4.0, 'doubles').inBounds).toBe(true);

    // On doubles outer sideline white line (3.03 m, within 40 mm line [3.01, 3.05]) -> IN & onLine
    const doublesLine = isPointInCourt(-3.03, 5.0, 'doubles');
    expect(doublesLine.inBounds).toBe(true);
    expect(doublesLine.onLine).toBe(true);

    // Baseline white line (6.68 m, within [6.66, 6.70]) -> IN & onLine for both
    const baseline = isPointInCourt(0, -6.68, 'singles');
    expect(baseline.inBounds).toBe(true);
    expect(baseline.onLine).toBe(true);

    // Strictly outside court
    expect(isPointInCourt(3.06, 2.0, 'doubles').inBounds).toBe(false);
    expect(isPointInCourt(0, 6.71, 'doubles').inBounds).toBe(false);
    expect(isPointInCourt(0, -6.71, 'singles').inBounds).toBe(false);
  });

  it('supports millimeter-precision Hawk-Eye cork footprint line calls', () => {
    // Center of cork is 3 mm outside baseline (6.703 m), but 6.75 mm cork contact radius touches line!
    const contactRadius = 0.00675;
    const closeCallIn = isPointInCourt(0, 6.703, 'singles', contactRadius);
    expect(closeCallIn.inBounds).toBe(true);
    expect(closeCallIn.onLine).toBe(true);
    expect(closeCallIn.marginMeters).toBeCloseTo(0.00375, 5);

    // 10 mm outside baseline with 6.75 mm radius -> OUT by 3.25 mm
    const closeCallOut = isPointInCourt(0, 6.71, 'singles', contactRadius);
    expect(closeCallOut.inBounds).toBe(false);
    expect(closeCallOut.marginMeters).toBeCloseTo(-0.00325, 5);
  });

  it('enforces BWF singles and doubles diagonal service boxes accurately', () => {
    // Target side +1 (facing -Z): right court is +X, left court is -X
    expect(isPointInServiceBox(1.2, 3.5, 'singles', 1, 'right').inBounds).toBe(true);
    expect(isPointInServiceBox(-1.2, 3.5, 'singles', 1, 'right').inBounds).toBe(false);
    expect(isPointInServiceBox(-1.2, 3.5, 'singles', 1, 'left').inBounds).toBe(true);

    // Target side -1 (facing +Z): player's right court is -X, left court is +X
    expect(isPointInServiceBox(-1.2, -3.5, 'singles', -1, 'right').inBounds).toBe(true);
    expect(isPointInServiceBox(1.2, -3.5, 'singles', -1, 'right').inBounds).toBe(false);
    expect(isPointInServiceBox(1.2, -3.5, 'singles', -1, 'left').inBounds).toBe(true);

    // Short service fault (< 1.98 m from net)
    expect(isPointInServiceBox(1.0, 1.97, 'singles', 1, 'right').inBounds).toBe(false);
    expect(isPointInServiceBox(1.0, 1.98, 'singles', 1, 'right').inBounds).toBe(true);

    // Doubles long service line (5.94 m): 6.20 m is IN for singles, OUT for doubles service
    expect(isPointInServiceBox(1.5, 6.2, 'singles', 1, 'right').inBounds).toBe(true);
    expect(isPointInServiceBox(1.5, 6.2, 'doubles', 1, 'right').inBounds).toBe(false);
    expect(isPointInServiceBox(2.8, 5.94, 'doubles', 1, 'right').inBounds).toBe(true);

    // Center white line (x = 0) belongs to both left and right service courts
    expect(isPointInServiceBox(0, 3.5, 'doubles', 1, 'right').inBounds).toBe(true);
    expect(isPointInServiceBox(0, 3.5, 'doubles', 1, 'left').inBounds).toBe(true);
  });

  it('validates BWF Law 9.1.6 1.15 m service height rule and court line layout', () => {
    expect(isServeHeightLegal(1.14)).toBe(true);
    expect(isServeHeightLegal(1.15)).toBe(true);
    expect(isServeHeightLegal(1.155)).toBe(false);

    // Horizontal shuttle at y=1.10 m has skirt top at ~1.134 m -> legal
    expect(isWholeShuttleBelowServeLine(1.1, 0)).toBe(true);
    // Horizontal shuttle at y=1.13 m has skirt top at ~1.164 m -> fault
    expect(isWholeShuttleBelowServeLine(1.13, 0)).toBe(false);

    const lines = getCourtLines();
    expect(lines).toHaveLength(12);
    for (const line of lines) {
      expect(line.maxX).toBeGreaterThan(line.minX);
      expect(line.maxZ).toBeGreaterThan(line.minZ);
    }
  });
});
