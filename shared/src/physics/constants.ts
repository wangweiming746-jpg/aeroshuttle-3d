import { BWF_SHUTTLE } from '../rules/bwfConstants.js';
import type { Vec3 } from './types.js';

/** Fixed physics timestep: 240 Hz */
export const FIXED_DT = 1 / 240;

/** Shuttlecock mass (kg) */
export const SHUTTLE_MASS = BWF_SHUTTLE.SHUTTLE_MASS_DEFAULT; // 0.005 kg

/** Gravitational acceleration magnitude (m/s^2) */
export const GRAVITY_MAGNITUDE = 9.80665;

/** Gravitational acceleration vector (m/s^2) */
export const GRAVITY_VEC: Readonly<Vec3> = { x: 0, y: -GRAVITY_MAGNITUDE, z: 0 };

/** Standard sea-level air density (kg/m^3) */
export const AIR_DENSITY = 1.225;

/** Baseline aerodynamic drag coefficient */
export const DRAG_COEFFICIENT = 0.6;

/** Target aerodynamic terminal velocity (m/s) eliminating any floatiness */
export const TARGET_TERMINAL_VELOCITY = 6.95;

/** Effective aerodynamic reference area calibrated to v_T = 6.95 m/s (~2.762e-3 m^2) */
export const REFERENCE_AREA =
  (2 * SHUTTLE_MASS * GRAVITY_MAGNITUDE) /
  (AIR_DENSITY * DRAG_COEFFICIENT * TARGET_TERMINAL_VELOCITY * TARGET_TERMINAL_VELOCITY);

/** Lumped drag factor: 0.5 * rho * Cd * A / m (1/m) */
export const DRAG_FACTOR =
  (0.5 * AIR_DENSITY * DRAG_COEFFICIENT * REFERENCE_AREA) / SHUTTLE_MASS;

/** Analytical terminal velocity v_T = sqrt((2 * m * g) / (rho * Cd * A)) = 6.95 m/s */
export const THEORETICAL_TERMINAL_VELOCITY = Math.sqrt(
  (2 * SHUTTLE_MASS * GRAVITY_MAGNITUDE) / (AIR_DENSITY * DRAG_COEFFICIENT * REFERENCE_AREA),
);

/** Characteristic aerodynamic drag length L = v_T^2 / g ≈ 4.9255 m */
export const CHARACTERISTIC_DRAG_LENGTH =
  (THEORETICAL_TERMINAL_VELOCITY * THEORETICAL_TERMINAL_VELOCITY) / GRAVITY_MAGNITUDE;

/** Distance from center of mass (CoM) back to aerodynamic center of pressure (CoP) (m) */
export const COP_OFFSET = 0.032;

/** Transverse moment of inertia about pitch/yaw axes through CoM (kg·m^2) */
export const TRANSVERSE_INERTIA = 1.5e-6;

/** Axial moment of inertia about nose symmetry axis (kg·m^2) */
export const AXIAL_INERTIA = 1.0e-6;

/** Speed-proportional aerodynamic pitch/yaw damping coefficient (kg·m) */
export const ROTATIONAL_DAMPING_AERO = 5.4e-6;

/** Baseline low-speed viscous rotational damping (N·m·s/rad) */
export const ROTATIONAL_DAMPING_BASE = 1.5e-5;

/** Axial spin decay damping (N·m·s/rad) */
export const AXIAL_SPIN_DAMPING = 4.0e-6;

/** Net mesh normal restitution */
export const NET_MESH_RESTITUTION = 0.12;

/** Net mesh tangential velocity retention */
export const NET_MESH_TANGENTIAL_DAMPING = 0.35;

/** Net top tape normal restitution */
export const NET_TAPE_RESTITUTION = 0.25;

/** Grazing band at very top of net cord where fast shots can clip and tumble over (m) */
export const NET_CORD_GRAZE_BAND = 0.015;

/** Lower half of white net tape that rebounds back (m) */
export const NET_TAPE_LOWER_BAND = 0.045;

/** Net post rebound restitution */
export const NET_POST_RESTITUTION = 0.45;

/** Floor contact height of cork center when touching court surface (m) */
export const GROUND_CONTACT_Y = BWF_SHUTTLE.CORK_RADIUS;
