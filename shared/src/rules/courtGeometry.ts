import { BWF_COURT, BWF_RULES, BWF_SHUTTLE } from './bwfConstants.js';

export type MatchMode = 'singles' | 'doubles';

/**
 * Court side sign along Z axis:
 *  +1 => +Z half-court (player faces -Z toward net)
 *  -1 => -Z half-court (player faces +Z toward net)
 */
export type CourtSide = 1 | -1;

export type ServiceCourt = 'left' | 'right';

export interface LineCallResult {
  inBounds: boolean;
  onLine: boolean;
  /** Signed distance inside the boundary (m). >= 0 is IN, < 0 is OUT. */
  marginMeters: number;
  side: CourtSide | 0;
}

export interface CourtLineRect {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const EPS = 1e-9;

/**
 * Compute BWF parabolic net top edge height at lateral position x (m).
 * Clamped to net posts at X = ±3.05 m:
 *   h(0) = 1.524 m, h(±3.05) = 1.550 m.
 */
export function getNetTopHeight(x: number): number {
  const halfW = BWF_COURT.DOUBLES_HALF_WIDTH;
  const clampedX = Math.max(-halfW, Math.min(halfW, x));
  const t = clampedX / halfW;
  return BWF_COURT.NET_CENTER_HEIGHT + (BWF_COURT.NET_POST_HEIGHT - BWF_COURT.NET_CENTER_HEIGHT) * t * t;
}

/**
 * Compute BWF net bottom edge height at lateral position x (m).
 * Net mesh height is a constant 0.76 m beneath the top cord.
 */
export function getNetBottomHeight(x: number): number {
  return getNetTopHeight(x) - BWF_COURT.NET_MESH_HEIGHT;
}

/**
 * Determine whether a floor point (x, z) (optionally expanded by cork footprint contactRadius)
 * is inside the BWF court for singles or doubles.
 * Note: BWF white lines (40 mm) are part of the IN court area.
 */
export function isPointInCourt(
  x: number,
  z: number,
  mode: MatchMode,
  contactRadius = 0,
): LineCallResult {
  const halfW = mode === 'singles' ? BWF_COURT.SINGLES_HALF_WIDTH : BWF_COURT.DOUBLES_HALF_WIDTH;
  const halfL = BWF_COURT.HALF_COURT_LENGTH;

  const marginX = halfW + contactRadius - Math.abs(x);
  const marginZ = halfL + contactRadius - Math.abs(z);
  const marginMeters = Math.min(marginX, marginZ);
  const inBounds = marginMeters >= -EPS;

  const onLine =
    inBounds &&
    (Math.abs(x) >= halfW - BWF_COURT.LINE_WIDTH - contactRadius - EPS ||
      Math.abs(z) >= halfL - BWF_COURT.LINE_WIDTH - contactRadius - EPS);

  const side: CourtSide | 0 = Math.abs(z) <= EPS ? 0 : z > 0 ? 1 : -1;

  return {
    inBounds,
    onLine,
    marginMeters,
    side,
  };
}

/**
 * Determine whether a floor point (x, z) lands inside the specified diagonal service box.
 *
 * Right-handed facing convention:
 *  - A player on targetSide (+1 or -1) faces the net along (0, 0, -targetSide).
 *  - From their perspective facing the net, their RIGHT vector is (+targetSide, 0, 0)
 *    and their LEFT vector is (-targetSide, 0, 0).
 *  - The 40 mm center line (|x| <= 0.02 m) belongs to BOTH left and right service boxes.
 */
export function isPointInServiceBox(
  x: number,
  z: number,
  mode: MatchMode,
  targetSide: CourtSide,
  serviceCourt: ServiceCourt,
  contactRadius = 0,
): LineCallResult {
  const halfW = mode === 'singles' ? BWF_COURT.SINGLES_HALF_WIDTH : BWF_COURT.DOUBLES_HALF_WIDTH;
  const minZ = BWF_COURT.SHORT_SERVICE_LINE_Z;
  const maxZ = mode === 'singles' ? BWF_COURT.HALF_COURT_LENGTH : BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z;

  // Transform into targetSide local coordinates:
  // zLocal > 0 is inside targetSide's half; xLocal > 0 is targetSide player's RIGHT court.
  const zLocal = z * targetSide;
  const xLocal = x * targetSide;

  const minXLocal = serviceCourt === 'right' ? -BWF_COURT.HALF_LINE_WIDTH : -halfW;
  const maxXLocal = serviceCourt === 'right' ? halfW : BWF_COURT.HALF_LINE_WIDTH;

  const marginMinZ = zLocal - (minZ - contactRadius);
  const marginMaxZ = maxZ + contactRadius - zLocal;
  const marginMinX = xLocal - (minXLocal - contactRadius);
  const marginMaxX = maxXLocal + contactRadius - xLocal;

  const marginMeters = Math.min(marginMinZ, marginMaxZ, marginMinX, marginMaxX);
  const inBounds = marginMeters >= -EPS;

  const lw = BWF_COURT.LINE_WIDTH;
  const onLine =
    inBounds &&
    (zLocal <= minZ + lw + contactRadius + EPS ||
      zLocal >= maxZ - lw - contactRadius - EPS ||
      xLocal <= minXLocal + lw + contactRadius + EPS ||
      xLocal >= maxXLocal - lw - contactRadius - EPS);

  return {
    inBounds,
    onLine,
    marginMeters,
    side: targetSide,
  };
}

/**
 * BWF Law 9.1.6: Whole shuttlecock must be below 1.15 m from the court surface
 * at the instant of being struck by the server's racket.
 */
export function isServeHeightLegal(highestShuttleY: number): boolean {
  return highestShuttleY <= BWF_RULES.SERVE_MAX_HEIGHT + EPS;
}

/**
 * Compute whether the entire shuttlecock (cork nose + feather skirt) is below 1.15 m
 * given the shuttle's center-of-mass Y and noseAxis Y component.
 */
export function isWholeShuttleBelowServeLine(comY: number, noseAxisY: number): boolean {
  const corkTipY = comY + noseAxisY * BWF_SHUTTLE.COM_TO_CORK_TIP + BWF_SHUTTLE.CORK_RADIUS;
  const skirtHalfRadius = BWF_SHUTTLE.SKIRT_DIAMETER_MAX * 0.5;
  const radialProjY = Math.sqrt(Math.max(0, 1 - noseAxisY * noseAxisY)) * skirtHalfRadius;
  const skirtTopY = comY - noseAxisY * BWF_SHUTTLE.COM_TO_SKIRT_TAIL + radialProjY;
  const highestY = Math.max(comY, corkTipY, skirtTopY);
  return isServeHeightLegal(highestY);
}

/**
 * Returns the exact 40 mm white court line rectangles in world XZ coordinates.
 * Useful both for rule geometry inspection and M2 3D court rendering.
 */
export function getCourtLines(): CourtLineRect[] {
  const w = BWF_COURT.LINE_WIDTH;
  const hw = BWF_COURT.HALF_LINE_WIDTH;
  const dw = BWF_COURT.DOUBLES_HALF_WIDTH;
  const sw = BWF_COURT.SINGLES_HALF_WIDTH;
  const hl = BWF_COURT.HALF_COURT_LENGTH;
  const ssl = BWF_COURT.SHORT_SERVICE_LINE_Z;
  const dlsl = BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z;

  return [
    // Doubles outer sidelines (left & right)
    { id: 'sideline-doubles-neg', minX: -dw, maxX: -dw + w, minZ: -hl, maxZ: hl },
    { id: 'sideline-doubles-pos', minX: dw - w, maxX: dw, minZ: -hl, maxZ: hl },

    // Singles sidelines
    { id: 'sideline-singles-neg', minX: -sw, maxX: -sw + w, minZ: -hl, maxZ: hl },
    { id: 'sideline-singles-pos', minX: sw - w, maxX: sw, minZ: -hl, maxZ: hl },

    // Baselines (back boundary lines)
    { id: 'baseline-neg', minX: -dw, maxX: dw, minZ: -hl, maxZ: -hl + w },
    { id: 'baseline-pos', minX: -dw, maxX: dw, minZ: hl - w, maxZ: hl },

    // Doubles long service lines (inner edge at ±5.94 - 0.04? Outer edge at ±5.94 belongs to service box)
    { id: 'long-service-doubles-neg', minX: -dw, maxX: dw, minZ: -dlsl, maxZ: -dlsl + w },
    { id: 'long-service-doubles-pos', minX: -dw, maxX: dw, minZ: dlsl - w, maxZ: dlsl },

    // Short service lines (inner edge toward net at ±1.98 belongs to service box)
    { id: 'short-service-neg', minX: -dw, maxX: dw, minZ: -ssl - w, maxZ: -ssl },
    { id: 'short-service-pos', minX: -dw, maxX: dw, minZ: ssl, maxZ: ssl + w },

    // Center lines (from short service line to baseline on each side)
    { id: 'center-line-neg', minX: -hw, maxX: hw, minZ: -hl, maxZ: -ssl },
    { id: 'center-line-pos', minX: -hw, maxX: hw, minZ: ssl, maxZ: hl },
  ];
}
