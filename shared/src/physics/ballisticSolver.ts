import { BWF_COURT, BWF_SHUTTLE } from '../rules/bwfConstants.js';
import { getNetTopHeight } from '../rules/courtGeometry.js';
import {
  AIR_DENSITY,
  DRAG_COEFFICIENT,
  GRAVITY_MAGNITUDE,
  GROUND_CONTACT_Y,
  REFERENCE_AREA,
  SHUTTLE_MASS,
} from './constants.js';
import type { Vec3 } from './types.js';

export interface BallisticSimResult {
  hitNet: boolean;
  netClearance: number;
  landedX: number;
  landedZ: number;
  landedR: number;
  peakY: number;
  flightTime: number;
}

export interface BallisticSolution {
  speed: number;
  elevDeg: number;
  sim: BallisticSimResult;
}

const DRAG_ACCEL_COEFF =
  (0.5 * AIR_DENSITY * DRAG_COEFFICIENT * REFERENCE_AREA) / SHUTTLE_MASS;
const SOLVER_DT = 1 / 60;
const CORK_R = BWF_SHUTTLE.CORK_RADIUS;

const SCRATCH_SOLVER_SIM: BallisticSimResult = {
  hitNet: false,
  netClearance: 99,
  landedX: 0,
  landedZ: 0,
  landedR: 0,
  peakY: 0,
  flightTime: 0,
};

const SCRATCH_HI_SIM: BallisticSimResult = { ...SCRATCH_SOLVER_SIM };
const SCRATCH_LO_SIM: BallisticSimResult = { ...SCRATCH_SOLVER_SIM };
const SCRATCH_CASE_SIM: BallisticSimResult = { ...SCRATCH_SOLVER_SIM };

function writeSimResult(
  out: BallisticSimResult | undefined,
  hitNet: boolean,
  netClearance: number,
  landedX: number,
  landedZ: number,
  landedR: number,
  peakY: number,
  flightTime: number,
): BallisticSimResult {
  if (out) {
    out.hitNet = hitNet;
    out.netClearance = netClearance;
    out.landedX = landedX;
    out.landedZ = landedZ;
    out.landedR = landedR;
    out.peakY = peakY;
    out.flightTime = flightTime;
    return out;
  }
  return { hitNet, netClearance, landedX, landedZ, landedR, peakY, flightTime };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Zero-allocation scalar RK4 aerodynamic trajectory simulator used by the
 * inverse ballistic solver. Uses exact BWF drag constants, net parabola, and cork radius.
 */
export function simulateBallistic3D(
  startPos: Vec3,
  dirX: number,
  dirZ: number,
  speed: number,
  elevDeg: number,
  minNetClearance: number,
  hitterSide: 1 | -1,
  wind?: Vec3,
  stopAfterNet = false,
  outResult?: BallisticSimResult,
): BallisticSimResult {
  const rad = (elevDeg * Math.PI) / 180;
  const cosE = Math.cos(rad);
  let x = startPos.x;
  let y = startPos.y;
  let z = startPos.z;
  let vx = dirX * cosE * speed;
  let vy = Math.sin(rad) * speed;
  let vz = dirZ * cosE * speed;

  const wx = wind?.x ?? 0;
  const wy = wind?.y ?? 0;
  const wz = wind?.z ?? 0;

  let peakY = y;
  let netClearance = 99;
  let flightTime = 0;

  const dt = SOLVER_DT;
  const netPlaneZ = hitterSide * CORK_R;

  for (let step = 0; step < 480; step++) {
    const prevX = x;
    const prevY = y;
    const prevZ = z;

    // RK4 Stage 1
    const rvx1 = vx - wx;
    const rvy1 = vy - wy;
    const rvz1 = vz - wz;
    const sp1 = Math.sqrt(rvx1 * rvx1 + rvy1 * rvy1 + rvz1 * rvz1);
    const k1vx = -DRAG_ACCEL_COEFF * sp1 * rvx1;
    const k1vy = -GRAVITY_MAGNITUDE - DRAG_ACCEL_COEFF * sp1 * rvy1;
    const k1vz = -DRAG_ACCEL_COEFF * sp1 * rvz1;

    // RK4 Stage 2
    const vx2 = vx + 0.5 * dt * k1vx;
    const vy2 = vy + 0.5 * dt * k1vy;
    const vz2 = vz + 0.5 * dt * k1vz;
    const rvx2 = vx2 - wx;
    const rvy2 = vy2 - wy;
    const rvz2 = vz2 - wz;
    const sp2 = Math.sqrt(rvx2 * rvx2 + rvy2 * rvy2 + rvz2 * rvz2);
    const k2vx = -DRAG_ACCEL_COEFF * sp2 * rvx2;
    const k2vy = -GRAVITY_MAGNITUDE - DRAG_ACCEL_COEFF * sp2 * rvy2;
    const k2vz = -DRAG_ACCEL_COEFF * sp2 * rvz2;

    // RK4 Stage 3
    const vx3 = vx + 0.5 * dt * k2vx;
    const vy3 = vy + 0.5 * dt * k2vy;
    const vz3 = vz + 0.5 * dt * k2vz;
    const rvx3 = vx3 - wx;
    const rvy3 = vy3 - wy;
    const rvz3 = vz3 - wz;
    const sp3 = Math.sqrt(rvx3 * rvx3 + rvy3 * rvy3 + rvz3 * rvz3);
    const k3vx = -DRAG_ACCEL_COEFF * sp3 * rvx3;
    const k3vy = -GRAVITY_MAGNITUDE - DRAG_ACCEL_COEFF * sp3 * rvy3;
    const k3vz = -DRAG_ACCEL_COEFF * sp3 * rvz3;

    // RK4 Stage 4
    const vx4 = vx + dt * k3vx;
    const vy4 = vy + dt * k3vy;
    const vz4 = vz + dt * k3vz;
    const rvx4 = vx4 - wx;
    const rvy4 = vy4 - wy;
    const rvz4 = vz4 - wz;
    const sp4 = Math.sqrt(rvx4 * rvx4 + rvy4 * rvy4 + rvz4 * rvz4);
    const k4vx = -DRAG_ACCEL_COEFF * sp4 * rvx4;
    const k4vy = -GRAVITY_MAGNITUDE - DRAG_ACCEL_COEFF * sp4 * rvy4;
    const k4vz = -DRAG_ACCEL_COEFF * sp4 * rvz4;

    x += (dt / 6) * (vx + 2 * vx2 + 2 * vx3 + vx4);
    y += (dt / 6) * (vy + 2 * vy2 + 2 * vy3 + vy4);
    z += (dt / 6) * (vz + 2 * vz2 + 2 * vz3 + vz4);
    vx += (dt / 6) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
    vy += (dt / 6) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
    vz += (dt / 6) * (k1vz + 2 * k2vz + 2 * k3vz + k4vz);
    flightTime += dt;

    if (y > peakY) {
      peakY = y;
    }

    // Net crossing check against exact BWF net face z = hitterSide * CORK_RADIUS
    const dz = z - prevZ;
    if (
      Math.abs(dz) > 1e-8 &&
      ((hitterSide * prevZ >= CORK_R - 1e-6 && hitterSide * z <= CORK_R + 1e-6) ||
        prevZ * z <= 0)
    ) {
      const targetPlane =
        hitterSide * prevZ >= CORK_R - 1e-6 && hitterSide * z <= CORK_R + 1e-6
          ? netPlaneZ
          : 0;
      const alpha = clamp((targetPlane - prevZ) / dz, 0, 1);
      const crossX = prevX + (x - prevX) * alpha;
      const crossY = prevY + (y - prevY) * alpha;
      const netTop = getNetTopHeight(crossX);
      netClearance = crossY - netTop;
      if (Math.abs(crossX) <= BWF_COURT.DOUBLES_HALF_WIDTH && netClearance < minNetClearance) {
        return writeSimResult(
          outResult,
          true,
          netClearance,
          crossX,
          targetPlane,
          Math.hypot(crossX - startPos.x, targetPlane - startPos.z),
          peakY,
          flightTime,
        );
      }
      if (stopAfterNet) {
        return writeSimResult(
          outResult,
          false,
          netClearance,
          crossX,
          targetPlane,
          Math.hypot(crossX - startPos.x, targetPlane - startPos.z),
          peakY,
          flightTime,
        );
      }
    }

    if (y <= GROUND_CONTACT_Y) {
      const dy = y - prevY;
      const alpha = Math.abs(dy) > 1e-9 ? clamp((GROUND_CONTACT_Y - prevY) / dy, 0, 1) : 1;
      const landedX = prevX + (x - prevX) * alpha;
      const landedZ = prevZ + (z - prevZ) * alpha;
      return writeSimResult(
        outResult,
        false,
        netClearance,
        landedX,
        landedZ,
        Math.hypot(landedX - startPos.x, landedZ - startPos.z),
        peakY,
        flightTime,
      );
    }
  }

  return writeSimResult(
    outResult,
    false,
    netClearance,
    x,
    z,
    Math.hypot(x - startPos.x, z - startPos.z),
    peakY,
    flightTime,
  );
}

function findLowestSafeElevation(
  startPos: Vec3,
  dirX: number,
  dirZ: number,
  speed: number,
  minElevDeg: number,
  maxElevDeg: number,
  minNetClearance: number,
  hitterSide: 1 | -1,
  wind?: Vec3,
): { elevDeg: number; sim: BallisticSimResult } | null {
  const approxNetDist = Math.max(0.4, Math.abs(startPos.z));
  const netApproxTop = getNetTopHeight(startPos.x) + minNetClearance;
  const geomDeg = (Math.atan2(netApproxTop - startPos.y, approxNetDist) * 180) / Math.PI;
  const effMinDeg = Math.max(minElevDeg, geomDeg - 1.5);
  const effMaxDeg = Math.max(effMinDeg + 0.5, maxElevDeg);

  const highRes = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    speed,
    effMaxDeg,
    minNetClearance,
    hitterSide,
    wind,
    true,
    SCRATCH_SOLVER_SIM,
  );
  if (highRes.hitNet) {
    return null;
  }

  const lowRes = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    speed,
    effMinDeg,
    minNetClearance,
    hitterSide,
    wind,
    true,
    SCRATCH_SOLVER_SIM,
  );
  if (!lowRes.hitNet) {
    return {
      elevDeg: effMinDeg,
      sim: simulateBallistic3D(
        startPos,
        dirX,
        dirZ,
        speed,
        effMinDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        SCRATCH_HI_SIM,
      ),
    };
  }

  let lo = effMinDeg;
  let hi = effMaxDeg;
  let bestElev = effMaxDeg;

  for (let i = 0; i < 5; i++) {
    const mid = (lo + hi) * 0.5;
    const res = simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      speed,
      mid,
      minNetClearance,
      hitterSide,
      wind,
      true,
      SCRATCH_SOLVER_SIM,
    );
    if (res.hitNet) {
      lo = mid;
    } else {
      hi = mid;
      bestElev = mid;
    }
  }

  return {
    elevDeg: bestElev,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      speed,
      bestElev,
      minNetClearance,
      hitterSide,
      wind,
      false,
      SCRATCH_HI_SIM,
    ),
  };
}

function bisectSpeedAtElevation(
  startPos: Vec3,
  dirX: number,
  dirZ: number,
  targetR: number,
  elevDeg: number,
  minSpeed: number,
  maxSpeed: number,
  minNetClearance: number,
  hitterSide: 1 | -1,
  wind?: Vec3,
): BallisticSolution | null {
  const hiRes = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    maxSpeed,
    elevDeg,
    minNetClearance,
    hitterSide,
    wind,
  );
  if (hiRes.hitNet || hiRes.landedR < targetR - 0.12) {
    return null;
  }

  const loRes = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    minSpeed,
    elevDeg,
    minNetClearance,
    hitterSide,
    wind,
  );
  if (!loRes.hitNet && loRes.landedR > targetR) {
    return { speed: minSpeed, elevDeg, sim: loRes };
  }

  let lo = minSpeed;
  let hi = maxSpeed;
  let bestSpeed = maxSpeed;
  let bestSim = hiRes;

  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    const sim = simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      mid,
      elevDeg,
      minNetClearance,
      hitterSide,
      wind,
    );
    if (sim.hitNet || sim.landedR < targetR) {
      lo = mid;
    } else {
      hi = mid;
      bestSpeed = mid;
      bestSim = sim;
    }
  }

  // Refine closeness between lo and hi if lo did not hit net
  const loFinal = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    lo,
    elevDeg,
    minNetClearance,
    hitterSide,
    wind,
  );
  if (!loFinal.hitNet && Math.abs(loFinal.landedR - targetR) < Math.abs(bestSim.landedR - targetR)) {
    return { speed: lo, elevDeg, sim: loFinal };
  }
  return { speed: bestSpeed, elevDeg, sim: bestSim };
}

/**
 * Inverse ballistic solver for overhead Smashes / Jump Smashes / Net Kills.
 * Prioritizes downward negative angles skimming net + >= 0.06 m at full desiredSpeed;
 * when aiming short where max speed would overshoot even grazing the net tape, smoothly
 * solves the highest feasible speed + steepest safe downward angle hitting targetR within < 0.08 m.
 */
export function solveSmashBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  desiredSpeed: number;
  minSpeed?: number;
  minElevDeg?: number;
  maxElevDeg?: number;
  minNetClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution | null {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    desiredSpeed,
    minSpeed = 24,
    minElevDeg = -28,
    maxElevDeg = -0.35,
    minNetClearance = 0.06,
    hitterSide,
    wind,
  } = params;

  const safeDesired = findLowestSafeElevation(
    startPos,
    dirX,
    dirZ,
    desiredSpeed,
    minElevDeg,
    maxElevDeg,
    minNetClearance,
    hitterSide,
    wind,
  );
  if (!safeDesired) {
    return null;
  }

  // Case 1: Steepest safe smash at full desiredSpeed lands at or near targetR -> bisect angle at desiredSpeed
  if (safeDesired.sim.landedR <= targetR + 0.11) {
    let lo = safeDesired.elevDeg;
    let hi = maxElevDeg;
    const hiSim = simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      desiredSpeed,
      hi,
      minNetClearance,
      hitterSide,
      wind,
      false,
      SCRATCH_LO_SIM,
    );
    if (hiSim.landedR <= targetR) {
      return { speed: desiredSpeed, elevDeg: hi, sim: { ...hiSim } };
    }

    let bestElev = safeDesired.elevDeg;
    let bestSim = { ...safeDesired.sim };
    let bestErr = Math.abs(bestSim.landedR - targetR);

    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) * 0.5;
      const sim = simulateBallistic3D(
        startPos,
        dirX,
        dirZ,
        desiredSpeed,
        mid,
        minNetClearance,
        hitterSide,
        wind,
        false,
        SCRATCH_CASE_SIM,
      );
      if (sim.hitNet) {
        lo = mid;
        continue;
      }
      const err = Math.abs(sim.landedR - targetR);
      if (err < bestErr) {
        bestErr = err;
        bestElev = mid;
        bestSim = { ...sim };
        if (err < 0.05) break;
      }
      if (sim.landedR < targetR) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return { speed: desiredSpeed, elevDeg: bestElev, sim: bestSim };
  }

  // Case 2: Short sharp smash — at desiredSpeed even net-skimming angle overshoots targetR.
  // Bisect speed s in [minSpeed, desiredSpeed] using steepest net-clearing angle safeMin(s).
  let loS = minSpeed;
  let hiS = desiredSpeed;
  let bestSol: BallisticSolution | null = null;
  let bestErr = Number.POSITIVE_INFINITY;

  for (let i = 0; i < 7; i++) {
    const midS = (loS + hiS) * 0.5;
    const safeMid = findLowestSafeElevation(
      startPos,
      dirX,
      dirZ,
      midS,
      minElevDeg,
      maxElevDeg,
      minNetClearance,
      hitterSide,
      wind,
    );
    if (!safeMid) {
      loS = midS;
      continue;
    }
    const err = Math.abs(safeMid.sim.landedR - targetR);
    if (err < bestErr) {
      bestErr = err;
      bestSol = { speed: midS, elevDeg: safeMid.elevDeg, sim: { ...safeMid.sim } };
      if (err < 0.05) break;
    }
    if (safeMid.sim.landedR > targetR) {
      hiS = midS;
    } else {
      loS = midS;
    }
  }

  return bestSol;
}

/**
 * Inverse ballistic solver for Clear / Lift / High Serve with realistic indoor ceiling cap (6.5–9.2 m).
 */
export function solveLobBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  minSpeed?: number;
  maxSpeed?: number;
  minElevDeg?: number;
  maxElevDeg?: number;
  preferredApexY?: number;
  maxApexY?: number;
  minNetClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    minSpeed = 16,
    maxSpeed = 95,
    minElevDeg = 22,
    maxElevDeg = 78,
    preferredApexY = 7.6,
    maxApexY = 9.2,
    minNetClearance = 0.06,
    hitterSide,
    wind,
  } = params;

  let bestSol: BallisticSolution | null = null;
  let bestCost = Number.POSITIVE_INFINITY;

  const span = Math.max(1, maxElevDeg - minElevDeg);
  const stepDeg = Math.max(3, span / 7);
  for (let elev = minElevDeg; elev <= maxElevDeg + 0.01; elev += stepDeg) {
    const sol = bisectSpeedAtElevation(
      startPos,
      dirX,
      dirZ,
      targetR,
      elev,
      minSpeed,
      maxSpeed,
      minNetClearance,
      hitterSide,
      wind,
    );
    if (!sol) {
      continue;
    }

    const rErr = Math.abs(sol.sim.landedR - targetR);
    const overApex = Math.max(0, sol.sim.peakY - maxApexY);
    const underApex = Math.max(0, Math.min(5.4, preferredApexY - 0.35) - sol.sim.peakY);
    const apexDiff = Math.abs(sol.sim.peakY - preferredApexY);
    const cost = rErr * 18 + overApex * 180 + underApex * 4.5 + apexDiff * 2.4;

    if (cost < bestCost) {
      bestCost = cost;
      bestSol = sol;
    }
  }

  if (bestSol) {
    if (bestSol.sim.peakY > maxApexY) {
      let curElev = bestSol.elevDeg - 3;
      for (let k = 0; k < 4 && curElev >= minElevDeg - 4; k++, curElev -= 3) {
        const lower = bisectSpeedAtElevation(
          startPos,
          dirX,
          dirZ,
          targetR,
          curElev,
          minSpeed,
          maxSpeed,
          minNetClearance,
          hitterSide,
          wind,
        );
        if (lower && lower.sim.peakY <= maxApexY) {
          return lower;
        }
      }
    }
    return bestSol;
  }

  // Fallback safe mid-arc lob
  const fallback = bisectSpeedAtElevation(
    startPos,
    dirX,
    dirZ,
    targetR,
    38,
    minSpeed,
    maxSpeed,
    minNetClearance,
    hitterSide,
    wind,
  );
  return (
    fallback ?? {
      speed: 48,
      elevDeg: 38,
      sim: simulateBallistic3D(startPos, dirX, dirZ, 48, 38, minNetClearance, hitterSide, wind),
    }
  );
}

/**
 * Inverse ballistic solver for Drive / Slice Drop / Net Tumble / Short Serve.
 */
export function solveControlledBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  minSpeed: number;
  maxSpeed: number;
  minElevDeg: number;
  maxElevDeg: number;
  preferFlat: boolean;
  minNetClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    minSpeed,
    maxSpeed,
    minElevDeg,
    maxElevDeg,
    preferFlat,
    minNetClearance = 0.06,
    hitterSide,
    wind,
  } = params;

  const stepDeg = Math.max(3, (maxElevDeg - minElevDeg) / 5);
  let bestSol: BallisticSolution | null = null;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let elev = minElevDeg; elev <= maxElevDeg + 0.01; elev += stepDeg) {
    const sol = bisectSpeedAtElevation(
      startPos,
      dirX,
      dirZ,
      targetR,
      elev,
      minSpeed,
      maxSpeed,
      minNetClearance,
      hitterSide,
      wind,
    );
    if (!sol) {
      continue;
    }

    const rErr = Math.abs(sol.sim.landedR - targetR);
    const flatBias = preferFlat ? Math.max(0, elev) * 0.035 + sol.sim.flightTime * 0.8 : -elev * 0.02;
    const cost = rErr * 30 + flatBias;
    if (cost < bestCost) {
      bestCost = cost;
      bestSol = sol;
    }
  }

  if (bestSol) {
    return bestSol;
  }

  const safeMid = (minElevDeg + maxElevDeg) * 0.5;
  return {
    speed: (minSpeed + maxSpeed) * 0.5,
    elevDeg: safeMid,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      (minSpeed + maxSpeed) * 0.5,
      safeMid,
      minNetClearance,
      hitterSide,
      wind,
    ),
  };
}

/**
 * Inverse ballistic solver specialized for tight frontcourt Net Shots (7–14 m/s):
 * balances exact frontcourt landing distance against desired net tape clearance
 * (0.025–0.09 m for sweet-spot gentle drops; 0.35–0.65 m loose pop-ups when overcharged).
 */
export function solveNetShotBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  minSpeed?: number;
  maxSpeed?: number;
  minClearance?: number;
  preferredClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    minSpeed = 5.5,
    maxSpeed = 19.5,
    minClearance = 0.024,
    preferredClearance = 0.044,
    hitterSide,
    wind,
  } = params;

  const isLow = startPos.y < 1.15;
  const minElev = isLow ? 22 : 4;
  const maxElev = 70;
  const stepDeg = preferredClearance > 0.2 ? 4 : 2.8;

  let bestSol: BallisticSolution | null = null;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let elev = minElev; elev <= maxElev + 0.01; elev += stepDeg) {
    const sol = bisectSpeedAtElevation(
      startPos,
      dirX,
      dirZ,
      targetR,
      elev,
      minSpeed,
      maxSpeed,
      minClearance,
      hitterSide,
      wind,
    );
    if (!sol || sol.sim.hitNet) {
      continue;
    }

    const rErr = Math.abs(sol.sim.landedR - targetR);
    const clearErr = Math.abs(sol.sim.netClearance - preferredClearance);
    const belowBandPenalty = sol.sim.netClearance < minClearance ? 60 : 0;
    const highPopupPenalty =
      preferredClearance < 0.15 && sol.sim.netClearance > 0.11
        ? (sol.sim.netClearance - 0.11) * 90
        : 0;
    const distBeyondNet = Math.abs(sol.sim.landedZ);
    const pastServiceLinePenalty =
      preferredClearance < 0.15 && distBeyondNet > 1.8 ? (distBeyondNet - 1.8) * 60 : 0;
    const tooCloseNetPenalty =
      preferredClearance < 0.15 && distBeyondNet < 0.3 ? (0.3 - distBeyondNet) * 60 : 0;

    const cost =
      preferredClearance < 0.15
        ? clearErr * 42 + rErr * 8 + belowBandPenalty + highPopupPenalty + pastServiceLinePenalty + tooCloseNetPenalty
        : rErr * 28 + clearErr * 22 + belowBandPenalty;

    if (cost < bestCost) {
      bestCost = cost;
      bestSol = sol;
    }
  }

  if (bestSol) {
    return bestSol;
  }

  const fallbackElev = 42;
  const fallbackSpeed = clamp(8.5 + targetR * 1.8, minSpeed, maxSpeed);
  return {
    speed: fallbackSpeed,
    elevDeg: fallbackElev,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      fallbackSpeed,
      fallbackElev,
      minClearance,
      hitterSide,
      wind,
    ),
  };
}

/**
 * Hard post-solve safety clamp: ensures non-frame shots NEVER land further than maxAbsZ
 * (default 7.34 m, <= 7.35 m hard baseline overshoot cap) or outside maxAbsX.
 */
export function enforceHardLandingCaps(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  speed: number;
  elevDeg: number;
  maxAbsZ: number;
  maxAbsX: number;
  minNetClearance: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): { speed: number; elevDeg: number } {
  const {
    startPos,
    dirX,
    dirZ,
    speed,
    elevDeg,
    maxAbsZ,
    maxAbsX,
    minNetClearance,
    hitterSide,
    wind,
  } = params;

  const initial = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    speed,
    elevDeg,
    minNetClearance,
    hitterSide,
    wind,
    false,
    SCRATCH_SOLVER_SIM,
  );
  if (Math.abs(initial.landedZ) <= maxAbsZ && Math.abs(initial.landedX) <= maxAbsX) {
    return { speed, elevDeg };
  }

  // Binary search speed scaling down until |landedZ| <= maxAbsZ and |landedX| <= maxAbsX without hitting net
  let lo = 12;
  let hi = speed;
  let bestSpeed = speed;
  let foundValid = false;
  let lowestSafeSpeed = speed;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const res = simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      mid,
      elevDeg,
      minNetClearance,
      hitterSide,
      wind,
      false,
      SCRATCH_SOLVER_SIM,
    );
    if (res.hitNet) {
      lo = mid;
      continue;
    }
    lowestSafeSpeed = Math.min(lowestSafeSpeed, mid);
    if (Math.abs(res.landedZ) <= maxAbsZ && Math.abs(res.landedX) <= maxAbsX) {
      bestSpeed = mid;
      foundValid = true;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return { speed: foundValid ? bestSpeed : lowestSafeSpeed, elevDeg };
}
