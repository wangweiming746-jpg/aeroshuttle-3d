import {
  AIR_DENSITY,
  AXIAL_INERTIA,
  AXIAL_SPIN_DAMPING,
  COP_OFFSET,
  DRAG_COEFFICIENT,
  DRAG_FACTOR,
  FIXED_DT,
  GRAVITY_MAGNITUDE,
  GRAVITY_VEC,
  REFERENCE_AREA,
  ROTATIONAL_DAMPING_AERO,
  ROTATIONAL_DAMPING_BASE,
  SHUTTLE_MASS,
  TRANSVERSE_INERTIA,
} from './constants.js';
import {
  GLOBAL_PHYSICS_SCRATCHPAD,
  PhysicsScratchpad,
  addInto,
  addScaledInto,
  copyShuttleStateInto,
  copyVec3,
  crossInto,
  normalizeInto,
  scaleInto,
  setVec3,
  subInto,
  type DerivativeRegisters,
} from './scratchpad.js';
import type { ShuttleSimOptions, ShuttleState, Vec3, WindField } from './types.js';
import { dot, length, normalize, scale, sub } from './vec3.js';

const ZERO_VEC: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Evaluate wind velocity vector at given position and time.
 */
export function resolveWind(wind: WindField | undefined, position: Vec3, time: number): Vec3 {
  if (!wind) {
    return ZERO_VEC;
  }
  return typeof wind === 'function' ? wind(position, time) : wind;
}

/**
 * Compute effective drag coefficient Cd.
 * Baseline is exact 0.60; optional high-speed skirt compression gently reduces drag
 * during ultra-fast smashes (>60 m/s).
 */
export function getEffectiveCd(relSpeed: number, enableSkirtCompression = false): number {
  if (!enableSkirtCompression) {
    return DRAG_COEFFICIENT;
  }
  const compression = 1 - 0.1 * (1 - Math.exp(-((relSpeed / 65) ** 2)));
  return DRAG_COEFFICIENT * compression;
}

/**
 * Compute quadratic aerodynamic drag force vector into `out` without allocating.
 */
export function computeDragForceInto(
  out: Vec3,
  velocity: Vec3,
  windVelocity: Vec3,
  enableSkirtCompression: boolean,
  scratch: PhysicsScratchpad,
): Vec3 {
  const vRel = subInto(scratch.vRel, velocity, windVelocity);
  const relSpeed = Math.hypot(vRel.x, vRel.y, vRel.z);
  if (relSpeed <= 1e-12) {
    return setVec3(out, 0, 0, 0);
  }
  const cd = getEffectiveCd(relSpeed, enableSkirtCompression);
  const coeff = -0.5 * AIR_DENSITY * cd * REFERENCE_AREA * relSpeed;
  return scaleInto(out, vRel, coeff);
}

/**
 * Compute quadratic aerodynamic drag force vector:
 * F_drag = -0.5 * rho * Cd * A * |v_rel| * v_rel
 */
export function computeDragForce(
  velocity: Vec3,
  windVelocity: Vec3 = ZERO_VEC,
  enableSkirtCompression = false,
): Vec3 {
  const vRel = sub(velocity, windVelocity);
  const relSpeed = length(vRel);
  if (relSpeed <= 1e-12) {
    return ZERO_VEC;
  }
  const cd = getEffectiveCd(relSpeed, enableSkirtCompression);
  const coeff = -0.5 * AIR_DENSITY * cd * REFERENCE_AREA * relSpeed;
  return scale(vRel, coeff);
}

function computeDerivativesInto(
  out: DerivativeRegisters,
  pos: Vec3,
  vel: Vec3,
  noseAxis: Vec3,
  omega: Vec3,
  time: number,
  options: ShuttleSimOptions | undefined,
  s: PhysicsScratchpad,
): void {
  const windVel = resolveWind(options?.wind, pos, time);
  subInto(s.vRel, vel, windVel);
  const relSpeed = Math.hypot(s.vRel.x, s.vRel.y, s.vRel.z);
  const dragForce = computeDragForceInto(
    s.dragForce,
    vel,
    windVel,
    Boolean(options?.enableSkirtCompression),
    s,
  );

  // Preserve vRel since computeDragForceInto uses s.vRel (same values, keep clear)
  addScaledInto(out.dVel, GRAVITY_VEC, dragForce, 1 / SHUTTLE_MASS);

  const unitNose = normalizeInto(s.unitNose, noseAxis, 0, 0, 1);
  const rCpMinusCm = scaleInto(s.rCpMinusCm, unitNose, -COP_OFFSET);
  const tauAero = crossInto(s.tauAero, rCpMinusCm, dragForce);

  if (relSpeed > 1.0) {
    const vHat = scaleInto(s.vHat, s.vRel, 1 / relSpeed);
    const alignment = dot(unitNose, vHat);
    if (alignment < -0.998) {
      const axialOmega = dot(omega, unitNose);
      scaleInto(s.omegaAxial, unitNose, axialOmega);
      subInto(s.omegaTrans, omega, s.omegaAxial);
      if (Math.hypot(s.omegaTrans.x, s.omegaTrans.y, s.omegaTrans.z) < 0.05) {
        if (Math.abs(vHat.y) < 0.9) {
          setVec3(s.refUp, 0, 1, 0);
        } else {
          setVec3(s.refUp, 1, 0, 0);
        }
        crossInto(s.crossTmp, unitNose, s.refUp);
        const perturbAxis = normalizeInto(s.perturbAxis, s.crossTmp, 1, 0, 0);
        const dragMag = Math.hypot(dragForce.x, dragForce.y, dragForce.z);
        addScaledInto(tauAero, tauAero, perturbAxis, COP_OFFSET * dragMag * 0.25);
      }
    }
  }

  const axialOmegaMag = dot(omega, unitNose);
  scaleInto(s.omegaAxial, unitNose, axialOmegaMag);
  subInto(s.omegaTrans, omega, s.omegaAxial);

  const cTrans = ROTATIONAL_DAMPING_BASE + ROTATIONAL_DAMPING_AERO * relSpeed;
  // Re-borrow s.crossTmp as scaled damping torque = omegaTrans * cTrans
  scaleInto(s.crossTmp, s.omegaTrans, cTrans);
  subInto(s.tauNetTrans, tauAero, s.crossTmp);
  scaleInto(s.dOmegaTrans, s.tauNetTrans, 1 / TRANSVERSE_INERTIA);
  scaleInto(s.dOmegaAxial, s.omegaAxial, -AXIAL_SPIN_DAMPING / AXIAL_INERTIA);

  copyVec3(out.dPos, vel);
  crossInto(out.dNose, omega, unitNose);
  addInto(out.dOmega, s.dOmegaTrans, s.dOmegaAxial);
}

function singleRk4StepInto(
  state: ShuttleState,
  out: ShuttleState,
  dt: number,
  options: ShuttleSimOptions | undefined,
  s: PhysicsScratchpad,
): void {
  const p0 = state.position;
  const v0 = state.velocity;
  const w0 = state.angularVelocity;
  const t0 = state.time;
  const n0 = normalizeInto(s.n0, state.noseAxis, 0, 0, 1);

  computeDerivativesInto(s.k1, p0, v0, n0, w0, t0, options, s);

  const halfDt = 0.5 * dt;
  addScaledInto(s.p2, p0, s.k1.dPos, halfDt);
  addScaledInto(s.v2, v0, s.k1.dVel, halfDt);
  addScaledInto(s.n2, n0, s.k1.dNose, halfDt);
  normalizeInto(s.n2, s.n2, n0.x, n0.y, n0.z);
  addScaledInto(s.w2, w0, s.k1.dOmega, halfDt);
  computeDerivativesInto(s.k2, s.p2, s.v2, s.n2, s.w2, t0 + halfDt, options, s);

  addScaledInto(s.p3, p0, s.k2.dPos, halfDt);
  addScaledInto(s.v3, v0, s.k2.dVel, halfDt);
  addScaledInto(s.n3, n0, s.k2.dNose, halfDt);
  normalizeInto(s.n3, s.n3, n0.x, n0.y, n0.z);
  addScaledInto(s.w3, w0, s.k2.dOmega, halfDt);
  computeDerivativesInto(s.k3, s.p3, s.v3, s.n3, s.w3, t0 + halfDt, options, s);

  addScaledInto(s.p4, p0, s.k3.dPos, dt);
  addScaledInto(s.v4, v0, s.k3.dVel, dt);
  addScaledInto(s.n4, n0, s.k3.dNose, dt);
  normalizeInto(s.n4, s.n4, n0.x, n0.y, n0.z);
  addScaledInto(s.w4, w0, s.k3.dOmega, dt);
  computeDerivativesInto(s.k4, s.p4, s.v4, s.n4, s.w4, t0 + dt, options, s);

  const dt6 = dt / 6;

  out.position.x = p0.x + dt6 * (s.k1.dPos.x + 2 * s.k2.dPos.x + 2 * s.k3.dPos.x + s.k4.dPos.x);
  out.position.y = p0.y + dt6 * (s.k1.dPos.y + 2 * s.k2.dPos.y + 2 * s.k3.dPos.y + s.k4.dPos.y);
  out.position.z = p0.z + dt6 * (s.k1.dPos.z + 2 * s.k2.dPos.z + 2 * s.k3.dPos.z + s.k4.dPos.z);

  out.velocity.x = v0.x + dt6 * (s.k1.dVel.x + 2 * s.k2.dVel.x + 2 * s.k3.dVel.x + s.k4.dVel.x);
  out.velocity.y = v0.y + dt6 * (s.k1.dVel.y + 2 * s.k2.dVel.y + 2 * s.k3.dVel.y + s.k4.dVel.y);
  out.velocity.z = v0.z + dt6 * (s.k1.dVel.z + 2 * s.k2.dVel.z + 2 * s.k3.dVel.z + s.k4.dVel.z);

  s.noseRaw.x = n0.x + dt6 * (s.k1.dNose.x + 2 * s.k2.dNose.x + 2 * s.k3.dNose.x + s.k4.dNose.x);
  s.noseRaw.y = n0.y + dt6 * (s.k1.dNose.y + 2 * s.k2.dNose.y + 2 * s.k3.dNose.y + s.k4.dNose.y);
  s.noseRaw.z = n0.z + dt6 * (s.k1.dNose.z + 2 * s.k2.dNose.z + 2 * s.k3.dNose.z + s.k4.dNose.z);
  normalizeInto(out.noseAxis, s.noseRaw, n0.x, n0.y, n0.z);

  out.angularVelocity.x =
    w0.x + dt6 * (s.k1.dOmega.x + 2 * s.k2.dOmega.x + 2 * s.k3.dOmega.x + s.k4.dOmega.x);
  out.angularVelocity.y =
    w0.y + dt6 * (s.k1.dOmega.y + 2 * s.k2.dOmega.y + 2 * s.k3.dOmega.y + s.k4.dOmega.y);
  out.angularVelocity.z =
    w0.z + dt6 * (s.k1.dOmega.z + 2 * s.k2.dOmega.z + 2 * s.k3.dOmega.z + s.k4.dOmega.z);

  out.time = t0 + dt;
  out.isGrounded = state.isGrounded;
  out.lastNetContact = state.lastNetContact;
}

/**
 * Zero-allocation RK4 integration writing directly into caller-provided `out` ShuttleState.
 */
export function rk4StepFreeFlightInto(
  state: ShuttleState,
  out: ShuttleState,
  dt: number,
  options?: ShuttleSimOptions,
  scratch: PhysicsScratchpad = GLOBAL_PHYSICS_SCRATCHPAD,
): ShuttleState {
  if (state.isGrounded || dt <= 0) {
    return copyShuttleStateInto(out, state);
  }

  const speed = length(state.velocity);
  if (speed > 100) {
    const qdt = dt * 0.25;
    singleRk4StepInto(state, scratch.subStateA, qdt, options, scratch);
    singleRk4StepInto(scratch.subStateA, scratch.subStateB, qdt, options, scratch);
    singleRk4StepInto(scratch.subStateB, scratch.subStateA, qdt, options, scratch);
    singleRk4StepInto(scratch.subStateA, out, qdt, options, scratch);
    return out;
  }
  if (speed > 60) {
    const hdt = dt * 0.5;
    singleRk4StepInto(state, scratch.subStateA, hdt, options, scratch);
    singleRk4StepInto(scratch.subStateA, out, hdt, options, scratch);
    return out;
  }
  singleRk4StepInto(state, out, dt, options, scratch);
  return out;
}

/**
 * Advance shuttlecock free flight by dt using 4th-order Runge-Kutta (RK4).
 * Uses zero-allocation PhysicsScratchpad internally for all intermediate RK4 stages
 * and allocates only the final returned ShuttleState snapshot.
 */
export function rk4StepFreeFlight(
  state: ShuttleState,
  dt: number,
  options?: ShuttleSimOptions,
): ShuttleState {
  if (state.isGrounded || dt <= 0) {
    return state;
  }
  const res: ShuttleState = {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    noseAxis: normalize(state.noseAxis),
    angularVelocity: { x: 0, y: 0, z: 0 },
    time: state.time,
    isGrounded: state.isGrounded,
    lastNetContact: state.lastNetContact,
  };
  return rk4StepFreeFlightInto(state, res, dt, options, GLOBAL_PHYSICS_SCRATCHPAD);
}

export interface TranslationalState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

function singleTranslationalRk4StepInPlace(
  st: TranslationalState,
  wx: number,
  wy: number,
  wz: number,
  dt: number,
  enableSkirtCompression: boolean,
): void {
  const dragScale = enableSkirtCompression ? 1 / DRAG_COEFFICIENT : 1;

  // Stage 1
  const rvx1 = st.vx - wx;
  const rvy1 = st.vy - wy;
  const rvz1 = st.vz - wz;
  const sp1 = Math.sqrt(rvx1 * rvx1 + rvy1 * rvy1 + rvz1 * rvz1);
  const k1Base =
    -DRAG_FACTOR * (enableSkirtCompression ? getEffectiveCd(sp1, true) * dragScale : 1) * sp1;
  const k1vx = k1Base * rvx1;
  const k1vy = -GRAVITY_MAGNITUDE + k1Base * rvy1;
  const k1vz = k1Base * rvz1;

  // Stage 2
  const halfDt = 0.5 * dt;
  const vx2 = st.vx + halfDt * k1vx;
  const vy2 = st.vy + halfDt * k1vy;
  const vz2 = st.vz + halfDt * k1vz;
  const rvx2 = vx2 - wx;
  const rvy2 = vy2 - wy;
  const rvz2 = vz2 - wz;
  const sp2 = Math.sqrt(rvx2 * rvx2 + rvy2 * rvy2 + rvz2 * rvz2);
  const k2Base =
    -DRAG_FACTOR * (enableSkirtCompression ? getEffectiveCd(sp2, true) * dragScale : 1) * sp2;
  const k2vx = k2Base * rvx2;
  const k2vy = -GRAVITY_MAGNITUDE + k2Base * rvy2;
  const k2vz = k2Base * rvz2;

  // Stage 3
  const vx3 = st.vx + halfDt * k2vx;
  const vy3 = st.vy + halfDt * k2vy;
  const vz3 = st.vz + halfDt * k2vz;
  const rvx3 = vx3 - wx;
  const rvy3 = vy3 - wy;
  const rvz3 = vz3 - wz;
  const sp3 = Math.sqrt(rvx3 * rvx3 + rvy3 * rvy3 + rvz3 * rvz3);
  const k3Base =
    -DRAG_FACTOR * (enableSkirtCompression ? getEffectiveCd(sp3, true) * dragScale : 1) * sp3;
  const k3vx = k3Base * rvx3;
  const k3vy = -GRAVITY_MAGNITUDE + k3Base * rvy3;
  const k3vz = k3Base * rvz3;

  // Stage 4
  const vx4 = st.vx + dt * k3vx;
  const vy4 = st.vy + dt * k3vy;
  const vz4 = st.vz + dt * k3vz;
  const rvx4 = vx4 - wx;
  const rvy4 = vy4 - wy;
  const rvz4 = vz4 - wz;
  const sp4 = Math.sqrt(rvx4 * rvx4 + rvy4 * rvy4 + rvz4 * rvz4);
  const k4Base =
    -DRAG_FACTOR * (enableSkirtCompression ? getEffectiveCd(sp4, true) * dragScale : 1) * sp4;
  const k4vx = k4Base * rvx4;
  const k4vy = -GRAVITY_MAGNITUDE + k4Base * rvy4;
  const k4vz = k4Base * rvz4;

  const dt6 = dt / 6;
  st.x += dt6 * (st.vx + 2 * vx2 + 2 * vx3 + vx4);
  st.y += dt6 * (st.vy + 2 * vy2 + 2 * vy3 + vy4);
  st.z += dt6 * (st.vz + 2 * vz2 + 2 * vz3 + vz4);
  st.vx += dt6 * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
  st.vy += dt6 * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
  st.vz += dt6 * (k1vz + 2 * k2vz + 2 * k3vz + k4vz);
}

/**
 * Zero-allocation scalar RK4 translational step matching `rk4StepFreeFlightInto`
 * (including exact g = 9.80665, v_T = 6.95, and high-speed substeps) for closed-loop ballistic solving.
 */
export function rk4StepTranslationalInPlace(
  st: TranslationalState,
  wx: number,
  wy: number,
  wz: number,
  dt: number = FIXED_DT,
  enableSkirtCompression = false,
): void {
  if (dt <= 0) {
    return;
  }
  const speedSq = st.vx * st.vx + st.vy * st.vy + st.vz * st.vz;
  if (speedSq > 10000) {
    const qdt = dt * 0.25;
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, qdt, enableSkirtCompression);
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, qdt, enableSkirtCompression);
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, qdt, enableSkirtCompression);
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, qdt, enableSkirtCompression);
    return;
  }
  if (speedSq > 3600) {
    const hdt = dt * 0.5;
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, hdt, enableSkirtCompression);
    singleTranslationalRk4StepInPlace(st, wx, wy, wz, hdt, enableSkirtCompression);
    return;
  }
  singleTranslationalRk4StepInPlace(st, wx, wy, wz, dt, enableSkirtCompression);
}
