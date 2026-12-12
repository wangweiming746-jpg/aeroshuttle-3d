/**
 * BWF Official Court, Shuttlecock, and Match Rule Constants (Strict SI Units: meters, kg, seconds).
 * Coordinate system: Origin (0, 0, 0) at center of the net on the floor.
 * X: Court width, Y: Vertical height, Z: Court length.
 */

export const BWF_COURT = {
  /** Total court length (m) */
  COURT_LENGTH: 13.4,
  /** Half court length from net to baseline (m) */
  HALF_COURT_LENGTH: 6.7,

  /** Doubles court total width (m) */
  DOUBLES_WIDTH: 6.1,
  /** Doubles half width from center line to outer sideline (m) */
  DOUBLES_HALF_WIDTH: 3.05,

  /** Singles court total width (m) */
  SINGLES_WIDTH: 5.18,
  /** Singles half width from center line to singles sideline (m) */
  SINGLES_HALF_WIDTH: 2.59,
  /** Side tramline width between singles and doubles sidelines (m) */
  SIDE_TRAMLINE_WIDTH: 0.46,

  /** Short service line distance from net (m) */
  SHORT_SERVICE_LINE_Z: 1.98,
  /** Doubles long service line inset from baseline (m) */
  DOUBLES_LONG_SERVICE_INSET: 0.76,
  /** Doubles long service line distance from net (m): 6.70 - 0.76 */
  DOUBLES_LONG_SERVICE_LINE_Z: 5.94,
  /** Doubles service box length (m): 5.94 - 1.98 */
  DOUBLES_SERVICE_BOX_LENGTH: 3.96,

  /** White boundary line width (40 mm, belongs to IN area) */
  LINE_WIDTH: 0.04,
  /** Half of white line width (m) */
  HALF_LINE_WIDTH: 0.02,

  /** Net height at the posts (X = ±3.05 m) */
  NET_POST_HEIGHT: 1.55,
  /** Net height at court center (X = 0 m) */
  NET_CENTER_HEIGHT: 1.524,
  /** Net mesh vertical depth (m) */
  NET_MESH_HEIGHT: 0.76,
  /** Net bottom edge height at center (m): 1.524 - 0.76 */
  NET_CENTER_BOTTOM_HEIGHT: 0.764,
  /** White top tape total height folded over cord (m) */
  NET_TAPE_HEIGHT: 0.075,
  /** Approximate cylindrical radius of net posts (m) */
  NET_POST_RADIUS: 0.02,
} as const;

export const BWF_SHUTTLE = {
  /** Minimum legal shuttle mass (kg, 4.74 g) */
  SHUTTLE_MASS_MIN: 0.00474,
  /** Maximum legal shuttle mass (kg, 5.50 g) */
  SHUTTLE_MASS_MAX: 0.0055,
  /** Default physical shuttle mass (kg, 5.00 g) */
  SHUTTLE_MASS_DEFAULT: 0.005,

  /** Number of feathers */
  FEATHER_COUNT: 16,
  /** Feather length range (m) */
  FEATHER_LENGTH_MIN: 0.062,
  FEATHER_LENGTH_MAX: 0.07,
  /** Skirt diameter range (m) */
  SKIRT_DIAMETER_MIN: 0.058,
  SKIRT_DIAMETER_MAX: 0.068,
  /** Cork diameter range (m) */
  CORK_DIAMETER_MIN: 0.025,
  CORK_DIAMETER_MAX: 0.028,
  /** Default cork radius (27 mm diameter -> 13.5 mm radius) */
  CORK_RADIUS: 0.0135,
  /** Approximate overall shuttle length from cork tip to skirt rim (m) */
  OVERALL_LENGTH: 0.088,
  /** Distance from center of mass (CoM) to cork tip along +noseAxis (m) */
  COM_TO_CORK_TIP: 0.02,
  /** Distance from center of mass (CoM) to skirt trailing edge along -noseAxis (m) */
  COM_TO_SKIRT_TAIL: 0.068,
} as const;

export const BWF_RULES = {
  /** BWF Law 9.1.6: Whole shuttle must be below 1.15 m from floor at instant of service contact */
  SERVE_MAX_HEIGHT: 1.15,
  /** Standard game winning score */
  POINTS_TO_WIN_GAME: 21,
  /** Cap score at 29-all */
  MAX_GAME_POINTS: 30,
  /** Technical interval score */
  INTERVAL_POINTS: 11,
  /** Best of 3 games */
  GAMES_TO_WIN_MATCH: 2,
  /** Hawk-Eye challenges per game per side */
  HAWKEYE_CHALLENGES_PER_GAME: 2,
} as const;
