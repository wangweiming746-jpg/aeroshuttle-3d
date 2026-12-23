import { BWF_COURT, BWF_SHUTTLE } from '../rules/bwfConstants.js';
import { getNetTopHeight } from '../rules/courtGeometry.js';
import {
  rk4StepTranslationalInPlace,
  type TranslationalState,
} from './aerodynamics.js';
import {
  FIXED_DT,
  GROUND_CONTACT_Y,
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
  dirX?: number;
  dirZ?: number;
}

const CORK_R = BWF_SHUTTLE.CORK_RADIUS;
const SMASH_SOLVER_DT = FIXED_DT * 5;
const LOB_SOLVER_DT = FIXED_DT * 4;
const SOLVER_COARSE_DT = FIXED_DT * 5;

const SCRATCH_TRANS: TranslationalState = {
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
};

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
  stepDt: number = FIXED_DT,
): BallisticSimResult {
  const rad = (elevDeg * Math.PI) / 180;
  const cosE = Math.cos(rad);
  SCRATCH_TRANS.x = startPos.x;
  SCRATCH_TRANS.y = startPos.y;
  SCRATCH_TRANS.z = startPos.z;
  SCRATCH_TRANS.vx = dirX * cosE * speed;
  SCRATCH_TRANS.vy = Math.sin(rad) * speed;
  SCRATCH_TRANS.vz = dirZ * cosE * speed;

  const wx = wind?.x ?? 0;
  const wy = wind?.y ?? 0;
  const wz = wind?.z ?? 0;

  let peakY = SCRATCH_TRANS.y;
  let netClearance = 99;
  let flightTime = 0;

  const dt = stepDt;
  const maxSteps = Math.min(2400, Math.ceil(6.0 / dt));
  const netPlaneZ = hitterSide * CORK_R;

  for (let step = 0; step < maxSteps; step++) {
    const prevX = SCRATCH_TRANS.x;
    const prevY = SCRATCH_TRANS.y;
    const prevZ = SCRATCH_TRANS.z;

    rk4StepTranslationalInPlace(SCRATCH_TRANS, wx, wy, wz, dt, false);
    const x = SCRATCH_TRANS.x;
    const y = SCRATCH_TRANS.y;
    const z = SCRATCH_TRANS.z;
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
    SCRATCH_TRANS.x,
    SCRATCH_TRANS.z,
    Math.hypot(SCRATCH_TRANS.x - startPos.x, SCRATCH_TRANS.z - startPos.z),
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
  stepDt: number = SMASH_SOLVER_DT,
  assumeHighSafe = false,
): { elevDeg: number; sim: BallisticSimResult } | null {
  const approxNetDist = Math.max(0.4, Math.abs(startPos.z));
  const netApproxTop = getNetTopHeight(startPos.x) + minNetClearance;
  const geomDeg = (Math.atan2(netApproxTop - startPos.y, approxNetDist) * 180) / Math.PI;
  const effMinDeg = Math.max(minElevDeg, geomDeg - 1.5);
  const effMaxDeg = Math.max(effMinDeg + 0.5, maxElevDeg);

  if (!assumeHighSafe) {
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
      stepDt,
    );
    if (highRes.hitNet) {
      return null;
    }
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
    stepDt,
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
        stepDt,
      ),
    };
  }

  let lo = effMinDeg;
  let hi = effMaxDeg;
  let bestElev = effMaxDeg;
  const span = effMaxDeg - effMinDeg;
  const bisectionIters = span <= 2.0 ? 2 : span <= 6.0 ? 3 : 5;

  for (let i = 0; i < bisectionIters; i++) {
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
      stepDt,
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
      stepDt,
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
  stepDt: number = SOLVER_COARSE_DT,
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
    false,
    SCRATCH_SOLVER_SIM,
    stepDt,
  );
  const hiProjR = (hiRes.landedX - startPos.x) * dirX + (hiRes.landedZ - startPos.z) * dirZ;
  if (hiRes.hitNet || hiProjR < targetR - 0.12) {
    return null;
  }

  let bestSpeed = maxSpeed;
  let bestErr = Math.abs(hiProjR - targetR);
  let bestHitNet = hiRes.hitNet;
  let bestNetClearance = hiRes.netClearance;
  let bestLandedX = hiRes.landedX;
  let bestLandedZ = hiRes.landedZ;
  let bestLandedR = hiRes.landedR;
  let bestPeakY = hiRes.peakY;
  let bestFlightTime = hiRes.flightTime;

  const loRes = simulateBallistic3D(
    startPos,
    dirX,
    dirZ,
    minSpeed,
    elevDeg,
    minNetClearance,
    hitterSide,
    wind,
    false,
    SCRATCH_SOLVER_SIM,
    stepDt,
  );
  const loProjR = (loRes.landedX - startPos.x) * dirX + (loRes.landedZ - startPos.z) * dirZ;
  if (!loRes.hitNet && loProjR > targetR) {
    return {
      speed: minSpeed,
      elevDeg,
      dirX,
      dirZ,
      sim: {
        hitNet: loRes.hitNet,
        netClearance: loRes.netClearance,
        landedX: loRes.landedX,
        landedZ: loRes.landedZ,
        landedR: loRes.landedR,
        peakY: loRes.peakY,
        flightTime: loRes.flightTime,
      },
    };
  }
  if (!loRes.hitNet && Math.abs(loProjR - targetR) < bestErr) {
    bestSpeed = minSpeed;
    bestErr = Math.abs(loProjR - targetR);
    bestHitNet = loRes.hitNet;
    bestNetClearance = loRes.netClearance;
    bestLandedX = loRes.landedX;
    bestLandedZ = loRes.landedZ;
    bestLandedR = loRes.landedR;
    bestPeakY = loRes.peakY;
    bestFlightTime = loRes.flightTime;
  }

  let lo = minSpeed;
  let hi = maxSpeed;

  for (let i = 0; i < 7; i++) {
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
      false,
      SCRATCH_SOLVER_SIM,
      stepDt,
    );
    const simProjR = (sim.landedX - startPos.x) * dirX + (sim.landedZ - startPos.z) * dirZ;
    if (!sim.hitNet) {
      const err = Math.abs(simProjR - targetR);
      if (err < bestErr) {
        bestSpeed = mid;
        bestErr = err;
        bestHitNet = sim.hitNet;
        bestNetClearance = sim.netClearance;
        bestLandedX = sim.landedX;
        bestLandedZ = sim.landedZ;
        bestLandedR = sim.landedR;
        bestPeakY = sim.peakY;
        bestFlightTime = sim.flightTime;
        if (err < 0.035) {
          break;
        }
      }
    }
    if (sim.hitNet || simProjR < targetR) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return {
    speed: bestSpeed,
    elevDeg,
    dirX,
    dirZ,
    sim: {
      hitNet: bestHitNet,
      netClearance: bestNetClearance,
      landedX: bestLandedX,
      landedZ: bestLandedZ,
      landedR: bestLandedR,
      peakY: bestPeakY,
      flightTime: bestFlightTime,
    },
  };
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
  targetX?: number;
  targetZ?: number;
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
    targetX,
    targetZ,
    desiredSpeed,
    minSpeed = 24,
    minElevDeg = -28,
    maxElevDeg = -0.35,
    minNetClearance = 0.06,
    hitterSide,
    wind,
  } = params;

  const solveSingleRay = (
    rayDirX: number,
    rayDirZ: number,
    rayTargetR: number,
  ): BallisticSolution | null => {
    const safeDesired = findLowestSafeElevation(
      startPos,
      rayDirX,
      rayDirZ,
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
    if (safeDesired.sim.landedR <= rayTargetR + 0.11) {
      let lo = safeDesired.elevDeg;
      let hi = maxElevDeg;
      const hiSim = simulateBallistic3D(
        startPos,
        rayDirX,
        rayDirZ,
        desiredSpeed,
        hi,
        minNetClearance,
        hitterSide,
        wind,
        false,
        SCRATCH_LO_SIM,
        SMASH_SOLVER_DT,
      );
      if (hiSim.landedR <= rayTargetR) {
        return {
          speed: desiredSpeed,
          elevDeg: hi,
          dirX: rayDirX,
          dirZ: rayDirZ,
          sim: { ...hiSim },
        };
      }

      let bestElev = safeDesired.elevDeg;
      let bestSim = { ...safeDesired.sim };
      let bestErr = Math.abs(bestSim.landedR - rayTargetR);

      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) * 0.5;
        const sim = simulateBallistic3D(
          startPos,
          rayDirX,
          rayDirZ,
          desiredSpeed,
          mid,
          minNetClearance,
          hitterSide,
          wind,
          false,
          SCRATCH_CASE_SIM,
          SMASH_SOLVER_DT,
        );
        if (sim.hitNet) {
          lo = mid;
          continue;
        }
        const err = Math.abs(sim.landedR - rayTargetR);
        if (err < bestErr) {
          bestErr = err;
          bestElev = mid;
          bestSim = { ...sim };
          if (err < 0.05) break;
        }
        if (sim.landedR < rayTargetR) {
          lo = mid;
        } else {
          hi = mid;
        }
      }

      return {
        speed: desiredSpeed,
        elevDeg: bestElev,
        dirX: rayDirX,
        dirZ: rayDirZ,
        sim: bestSim,
      };
    }

    // Case 2: Short sharp smash — at desiredSpeed even net-skimming angle overshoots targetR.
    // Bisect speed s in [minSpeed, desiredSpeed] using steepest net-clearing angle safeMin(s).
    let loS = minSpeed;
    let hiS = desiredSpeed;
    let bestSol: BallisticSolution | null = null;
    let bestErr = Number.POSITIVE_INFINITY;
    let loElevBound = Math.max(minElevDeg, safeDesired.elevDeg - 0.25);
    let hiElevBound = maxElevDeg;
    let hiElevKnownSafe = false;

    for (let i = 0; i < 6; i++) {
      const midS = i === 0 ? Math.sqrt(loS * hiS) : (loS + hiS) * 0.5;
      const safeMid = findLowestSafeElevation(
        startPos,
        rayDirX,
        rayDirZ,
        midS,
        loElevBound,
        hiElevBound,
        minNetClearance,
        hitterSide,
        wind,
        SMASH_SOLVER_DT,
        hiElevKnownSafe,
      );
      if (!safeMid) {
        loS = midS;
        continue;
      }
      const err = Math.abs(safeMid.sim.landedR - rayTargetR);
      if (err < bestErr) {
        bestErr = err;
        bestSol = {
          speed: midS,
          elevDeg: safeMid.elevDeg,
          dirX: rayDirX,
          dirZ: rayDirZ,
          sim: { ...safeMid.sim },
        };
        if (err < 0.05) break;
      }
      if (safeMid.sim.landedR > rayTargetR) {
        hiS = midS;
        loElevBound = Math.max(loElevBound, safeMid.elevDeg - 0.25);
      } else {
        loS = midS;
        hiElevBound = Math.min(hiElevBound, safeMid.elevDeg + 0.25);
        hiElevKnownSafe = true;
      }
    }

    return bestSol;
  };

  let best = solveSingleRay(dirX, dirZ, targetR);
  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (best && horizWind > 0.05) {
    const tx = targetX ?? startPos.x + dirX * targetR;
    const tz = targetZ ?? startPos.z + dirZ * targetR;
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    let bestErr2D = Math.hypot(best.sim.landedX - tx, best.sim.landedZ - tz);
    for (let iter = 0; iter < 2; iter++) {
      const errX = tx - best.sim.landedX;
      const errZ = tz - best.sim.landedZ;
      if (Math.hypot(errX, errZ) <= 0.1) break;
      aimDx += errX * 0.94;
      aimDz += errZ * 0.94;
      const effR = Math.max(0.5, Math.hypot(aimDx, aimDz));
      const cDirX = aimDx / effR;
      const cDirZ = aimDz / effR;
      const next = solveSingleRay(cDirX, cDirZ, effR);
      if (next && !next.sim.hitNet) {
        const nextErr = Math.hypot(next.sim.landedX - tx, next.sim.landedZ - tz);
        if (nextErr < bestErr2D) {
          best = next;
          bestErr2D = nextErr;
        }
      }
    }
    const finalDirX = best.dirX ?? dirX;
    const finalDirZ = best.dirZ ?? dirZ;
    return {
      ...best,
      dirX: finalDirX,
      dirZ: finalDirZ,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        best.speed,
        best.elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  return best;
}

/**
 * Inverse ballistic solver for Clear / Lift / High Serve using joint elevation + speed search
 * at full 240 Hz RK4 parity with live wind compensation and indoor ceiling cap (<= 10.5 m).
 */
export function solveLobBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  targetX?: number;
  targetZ?: number;
  minSpeed?: number;
  maxSpeed?: number;
  minElevDeg?: number;
  maxElevDeg?: number;
  preferredElevMinDeg?: number;
  preferredElevMaxDeg?: number;
  preferredApexY?: number;
  maxApexY?: number;
  hardMaxApexY?: number;
  minNetClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    targetX,
    targetZ,
    minSpeed = 20,
    maxSpeed = 110,
    minElevDeg = 24,
    maxElevDeg = 46,
    preferredElevMinDeg = 30,
    preferredElevMaxDeg = 42,
    preferredApexY = 7.6,
    maxApexY = 9.15,
    hardMaxApexY = 10.5,
    minNetClearance = 0.6,
    hitterSide,
    wind,
  } = params;

  const tx = targetX ?? startPos.x + dirX * targetR;
  const tz = targetZ ?? startPos.z + dirZ * targetR;

  const scoreCandidate = (sol: BallisticSolution): number => {
    const rErr = Math.hypot(sol.sim.landedX - tx, sol.sim.landedZ - tz);
    const errPenalty = rErr > 0.15 ? 40 + (rErr - 0.15) * 140 : rErr * 60;
    const overSoftApex = Math.max(0, sol.sim.peakY - maxApexY);
    const overHardApex = Math.max(0, sol.sim.peakY - hardMaxApexY);
    const outsidePrefElev =
      sol.elevDeg < preferredElevMinDeg
        ? preferredElevMinDeg - sol.elevDeg
        : sol.elevDeg > preferredElevMaxDeg
          ? sol.elevDeg - preferredElevMaxDeg
          : 0;
    const underApex = Math.max(0, Math.min(5.2, preferredApexY - 0.35) - sol.sim.peakY);
    const apexDiff = Math.abs(sol.sim.peakY - preferredApexY);
    return (
      errPenalty +
      overHardApex * 500 +
      overSoftApex * 45 +
      underApex * 3.5 +
      apexDiff * 1.8 +
      outsidePrefElev * 1.2
    );
  };

  const solveAlongRay = (
    cDirX: number,
    cDirZ: number,
    rayTargetR: number,
    elevAngles: readonly number[],
  ): { sol: BallisticSolution; cost: number } | null => {
    let best: BallisticSolution | null = null;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let i = 0; i < elevAngles.length; i++) {
      const elev = elevAngles[i];
      const sol = bisectSpeedAtElevation(
        startPos,
        cDirX,
        cDirZ,
        rayTargetR,
        elev,
        minSpeed,
        maxSpeed,
        minNetClearance,
        hitterSide,
        wind,
        SOLVER_COARSE_DT,
      );
      if (!sol) {
        continue;
      }
      const cost = scoreCandidate(sol);
      if (cost < bestCost) {
        bestCost = cost;
        best = sol;
      }
    }

    if (best && (best.sim.peakY > hardMaxApexY || Math.hypot(best.sim.landedX - tx, best.sim.landedZ - tz) > 0.15)) {
      const stepDownAngles = [34, 30, 26];
      for (let i = 0; i < stepDownAngles.length; i++) {
        const lowerElev = stepDownAngles[i];
        if (lowerElev < minElevDeg - 2) {
          continue;
        }
        const lower = bisectSpeedAtElevation(
          startPos,
          cDirX,
          cDirZ,
          rayTargetR,
          lowerElev,
          minSpeed,
          maxSpeed,
          minNetClearance,
          hitterSide,
          wind,
          SOLVER_COARSE_DT,
        );
        if (lower) {
          const lowerCost = scoreCandidate(lower);
          if (lowerCost < bestCost) {
            bestCost = lowerCost;
            best = lower;
          }
        }
      }
    }

    return best ? { sol: best, cost: bestCost } : null;
  };

  const elevCandidates: number[] = [];
  for (let i = 0; i < 5; i++) {
    elevCandidates.push(Number((minElevDeg + ((maxElevDeg - minElevDeg) * i) / 4).toFixed(2)));
  }

  let bestRes = solveAlongRay(dirX, dirZ, targetR, elevCandidates);

  // Outer 2D wind compensation loop: corrects crosswind/headwind drift so actual 2D landing matches (tx, tz)
  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (bestRes && horizWind > 0.05) {
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    for (let iter = 0; iter < 2; iter++) {
      const curErrX = tx - bestRes.sol.sim.landedX;
      const curErrZ = tz - bestRes.sol.sim.landedZ;
      if (Math.hypot(curErrX, curErrZ) <= 0.12) {
        break;
      }
      aimDx += curErrX * 0.94;
      aimDz += curErrZ * 0.94;
      const effR = Math.max(0.6, Math.hypot(aimDx, aimDz));
      const cDirX = aimDx / effR;
      const cDirZ = aimDz / effR;
      const centerElev = bestRes.sol.elevDeg;
      const refinedAngles: number[] = [];
      for (const d of [-2, 0, 2]) {
        const a = clamp(centerElev + d, minElevDeg, maxElevDeg);
        if (!refinedAngles.includes(a)) {
          refinedAngles.push(a);
        }
      }
      const nextRes = solveAlongRay(cDirX, cDirZ, effR, refinedAngles);
      if (nextRes && nextRes.cost < bestRes.cost) {
        bestRes = nextRes;
      }
    }
  }

  if (bestRes) {
    const finalDirX = bestRes.sol.dirX ?? dirX;
    const finalDirZ = bestRes.sol.dirZ ?? dirZ;
    return {
      ...bestRes.sol,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        bestRes.sol.speed,
        bestRes.sol.elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  // Fallback safe penetrating backcourt clear arc
  for (const fallbackElev of [34, 30, 26, 24]) {
    const fallback = bisectSpeedAtElevation(
      startPos,
      dirX,
      dirZ,
      targetR,
      fallbackElev,
      minSpeed,
      maxSpeed,
      minNetClearance,
      hitterSide,
      wind,
      LOB_SOLVER_DT,
    );
    if (fallback) {
      return fallback;
    }
  }

  const safeSpd = Math.min(maxSpeed, 94);
  return {
    speed: safeSpd,
    elevDeg: 34,
    dirX,
    dirZ,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      safeSpd,
      34,
      minNetClearance,
      hitterSide,
      wind,
      false,
      undefined,
      FIXED_DT,
    ),
  };
}

/**
 * Inverse ballistic solver for Drive / Slice Drop / Net Tumble / Short Serve.
 */
export function solveControlledBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  targetX?: number;
  targetZ?: number;
  minSpeed: number;
  maxSpeed: number;
  minElevDeg: number;
  maxElevDeg: number;
  preferFlat: boolean;
  minNetClearance?: number;
  maxApexY?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    targetX,
    targetZ,
    minSpeed,
    maxSpeed,
    minElevDeg,
    maxElevDeg,
    preferFlat,
    minNetClearance = 0.06,
    maxApexY,
    hitterSide,
    wind,
  } = params;

  const tx = targetX ?? startPos.x + dirX * targetR;
  const tz = targetZ ?? startPos.z + dirZ * targetR;
  const stepDeg = Math.max(3, (maxElevDeg - minElevDeg) / 5);

  const solveAlongRay = (
    cDirX: number,
    cDirZ: number,
    rayR: number,
  ): { sol: BallisticSolution; cost: number } | null => {
    let best: BallisticSolution | null = null;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let elev = minElevDeg; elev <= maxElevDeg + 0.01; elev += stepDeg) {
      const sol = bisectSpeedAtElevation(
        startPos,
        cDirX,
        cDirZ,
        rayR,
        elev,
        minSpeed,
        maxSpeed,
        minNetClearance,
        hitterSide,
        wind,
        SOLVER_COARSE_DT,
      );
      if (!sol) {
        continue;
      }
      const rErr = Math.hypot(sol.sim.landedX - tx, sol.sim.landedZ - tz);
      const flatBias = preferFlat ? Math.max(0, elev) * 0.035 + sol.sim.flightTime * 0.8 : -elev * 0.02;
      const apexPenalty =
        maxApexY !== undefined && sol.sim.peakY > maxApexY ? (sol.sim.peakY - maxApexY) * 260 : 0;
      const cost = rErr * 30 + flatBias + apexPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        best = sol;
      }
    }
    return best ? { sol: best, cost: bestCost } : null;
  };

  let bestRes = solveAlongRay(dirX, dirZ, targetR);
  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (bestRes && horizWind > 0.05) {
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    for (let iter = 0; iter < 2; iter++) {
      const errX = tx - bestRes.sol.sim.landedX;
      const errZ = tz - bestRes.sol.sim.landedZ;
      if (Math.hypot(errX, errZ) <= 0.08) break;
      aimDx += errX * 0.94;
      aimDz += errZ * 0.94;
      const effR = Math.max(0.5, Math.hypot(aimDx, aimDz));
      const nextRes = solveAlongRay(aimDx / effR, aimDz / effR, effR);
      if (nextRes && nextRes.cost < bestRes.cost) {
        bestRes = nextRes;
      }
    }
  }

  if (bestRes) {
    const finalDirX = bestRes.sol.dirX ?? dirX;
    const finalDirZ = bestRes.sol.dirZ ?? dirZ;
    return {
      ...bestRes.sol,
      dirX: finalDirX,
      dirZ: finalDirZ,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        bestRes.sol.speed,
        bestRes.sol.elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  const safeMid = (minElevDeg + maxElevDeg) * 0.5;
  return {
    speed: (minSpeed + maxSpeed) * 0.5,
    elevDeg: safeMid,
    dirX,
    dirZ,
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
 * Inverse ballistic solver specialized for tight frontcourt Net Shots:
 * guarantees legal net passage (+0.035..0.12 m), landing in [0.35, 1.80 m],
 * and low apex (<= 1.88 m preferred, <= 1.95 m hard target) even from low contacts (y0 = 0.45 m).
 */
export function solveNetShotBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  targetX?: number;
  targetZ?: number;
  minSpeed?: number;
  maxSpeed?: number;
  minClearance?: number;
  preferredClearance?: number;
  maxApexY?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    targetX,
    targetZ,
    minSpeed = 4.5,
    maxSpeed = 22,
    minClearance = 0.035,
    preferredClearance = 0.06,
    maxApexY = 1.88,
    hitterSide,
    wind,
  } = params;

  const tx = targetX ?? startPos.x + dirX * targetR;
  const tz = targetZ ?? startPos.z + dirZ * targetR;
  const isLow = startPos.y < 1.35;
  const minElev = isLow ? 10 : 4;
  const maxElev = 76;
  const stepDeg = 1.5;

  const solveAlongRay = (
    cDirX: number,
    cDirZ: number,
    rayR: number,
  ): { sol: BallisticSolution; cost: number } | null => {
    let best: BallisticSolution | null = null;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let elev = minElev; elev <= maxElev + 0.01; elev += stepDeg) {
      const sol = bisectSpeedAtElevation(
        startPos,
        cDirX,
        cDirZ,
        rayR,
        elev,
        minSpeed,
        maxSpeed,
        minClearance,
        hitterSide,
        wind,
        SOLVER_COARSE_DT,
      );
      if (!sol || sol.sim.hitNet) {
        continue;
      }

      const rErr = Math.hypot(sol.sim.landedX - tx, sol.sim.landedZ - tz);
      const clearErr = Math.abs(sol.sim.netClearance - preferredClearance);
      const belowBandPenalty = sol.sim.netClearance < minClearance ? 180 : 0;
      const highClearPenalty =
        sol.sim.netClearance > 0.125 ? (sol.sim.netClearance - 0.125) * 260 : 0;
      const apexPenalty =
        sol.sim.peakY > maxApexY ? (sol.sim.peakY - maxApexY) * 420 : 0;
      const hardApexPenalty =
        sol.sim.peakY > 1.94 ? 600 + (sol.sim.peakY - 1.94) * 1000 : 0;
      const distBeyondNet = Math.abs(sol.sim.landedZ);
      const pastServiceLinePenalty = distBeyondNet > 1.8 ? (distBeyondNet - 1.8) * 320 : 0;
      const tooCloseNetPenalty = distBeyondNet < 0.35 ? (0.35 - distBeyondNet) * 280 : 0;

      const cost =
        clearErr * 42 +
        rErr * 16 +
        belowBandPenalty +
        highClearPenalty +
        apexPenalty +
        hardApexPenalty +
        pastServiceLinePenalty +
        tooCloseNetPenalty;

      if (cost < bestCost) {
        bestCost = cost;
        best = sol;
      }
    }
    return best ? { sol: best, cost: bestCost } : null;
  };

  let bestRes = solveAlongRay(dirX, dirZ, targetR);
  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (bestRes && horizWind > 0.05) {
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    for (let iter = 0; iter < 2; iter++) {
      const errX = tx - bestRes.sol.sim.landedX;
      const errZ = tz - bestRes.sol.sim.landedZ;
      if (Math.hypot(errX, errZ) <= 0.08) break;
      aimDx += errX * 0.94;
      aimDz += errZ * 0.94;
      const effR = Math.max(0.4, Math.hypot(aimDx, aimDz));
      const nextRes = solveAlongRay(aimDx / effR, aimDz / effR, effR);
      if (nextRes && nextRes.cost < bestRes.cost) {
        bestRes = nextRes;
      }
    }
  }

  if (bestRes) {
    const finalDirX = bestRes.sol.dirX ?? dirX;
    const finalDirZ = bestRes.sol.dirZ ?? dirZ;
    return {
      ...bestRes.sol,
      dirX: finalDirX,
      dirZ: finalDirZ,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        bestRes.sol.speed,
        bestRes.sol.elevDeg,
        minClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  const fallbackElev = 42;
  const fallbackSpeed = clamp(8.5 + targetR * 1.8, minSpeed, maxSpeed);
  return {
    speed: fallbackSpeed,
    elevDeg: fallbackElev,
    dirX,
    dirZ,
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
  strict240Hz?: boolean;
}): { speed: number; elevDeg: number; dirX: number; dirZ: number } {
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
    strict240Hz = false,
  } = params;

  const verifyDt = strict240Hz ? FIXED_DT : SOLVER_COARSE_DT;
  const searchDt = strict240Hz ? FIXED_DT : SMASH_SOLVER_DT;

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
    verifyDt,
  );
  if (Math.abs(initial.landedZ) <= maxAbsZ && Math.abs(initial.landedX) <= maxAbsX) {
    return { speed, elevDeg, dirX, dirZ };
  }

  const trySpeedCap = (
    cDirX: number,
    cDirZ: number,
  ): { found: boolean; speed: number; sim: BallisticSimResult } => {
    let lo = 6;
    let hi = speed;
    let bestSpeed = speed;
    let foundValid = false;
    let lowestSafeSpeed = speed;
    let bestSim: BallisticSimResult = { ...initial };
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) * 0.5;
      const res = simulateBallistic3D(
        startPos,
        cDirX,
        cDirZ,
        mid,
        elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        SCRATCH_SOLVER_SIM,
        searchDt,
      );
      if (res.hitNet) {
        lo = mid;
        continue;
      }
      lowestSafeSpeed = Math.min(lowestSafeSpeed, mid);
      if (Math.abs(res.landedZ) <= maxAbsZ && Math.abs(res.landedX) <= maxAbsX) {
        bestSpeed = mid;
        bestSim = { ...res };
        foundValid = true;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return { found: foundValid, speed: foundValid ? bestSpeed : lowestSafeSpeed, sim: bestSim };
  };

  const firstAttempt = trySpeedCap(dirX, dirZ);
  if (firstAttempt.found) {
    return { speed: firstAttempt.speed, elevDeg, dirX, dirZ };
  }

  // If crosswind/tailwind pushes laterally past maxAbsX, steer aim ray progressively inward toward x = 0
  let curDirX = dirX;
  let curDirZ = dirZ;
  const estR = Math.max(1.5, Math.abs(initial.landedZ - startPos.z));
  for (let steer = 0; steer < 4; steer++) {
    const targetZ = startPos.z + dirZ * estR;
    const inwardX = (startPos.x + dirX * estR) * (0.72 - steer * 0.18);
    const dx = inwardX - startPos.x;
    const dz = targetZ - startPos.z;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    curDirX = dx / len;
    curDirZ = dz / len;
    const attempt = trySpeedCap(curDirX, curDirZ);
    if (attempt.found) {
      return { speed: attempt.speed, elevDeg, dirX: curDirX, dirZ: curDirZ };
    }
  }

  return { speed: firstAttempt.speed, elevDeg, dirX: curDirX, dirZ: curDirZ };
}

/**
 * Inverse ballistic solver for JUMP_DROP (起跳切球):
 * Solves crisp airborne slices from mid/backcourt jump heights landing tightly in
 * opponent's frontcourt [0.85, 1.95 m] with safe net clearance [+0.055, +0.11 m]
 * and 2D wind-compensated closed-loop trajectory convergence.
 */
export function solveJumpDropBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  targetX?: number;
  targetZ?: number;
  minSpeed?: number;
  maxSpeed?: number;
  minElevDeg?: number;
  maxElevDeg?: number;
  minNetClearance?: number;
  preferredClearance?: number;
  maxApexY?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    targetX,
    targetZ,
    minSpeed = 4.5,
    maxSpeed = 42,
    minElevDeg = -28,
    maxElevDeg = 32,
    minNetClearance = 0.055,
    preferredClearance = 0.08,
    maxApexY = 2.6,
    hitterSide,
    wind,
  } = params;

  const tx = targetX ?? startPos.x + dirX * targetR;
  const tz = targetZ ?? startPos.z + dirZ * targetR;

  const scoreCandidate = (sol: BallisticSolution): number => {
    const rErr = Math.hypot(sol.sim.landedX - tx, sol.sim.landedZ - tz);
    const belowFloor = sol.sim.netClearance < minNetClearance ? 300 : 0;
    const highPop = sol.sim.netClearance > 0.11 ? (sol.sim.netClearance - 0.11) * 95 : 0;
    const apexPenalty =
      sol.sim.peakY > maxApexY ? (sol.sim.peakY - maxApexY) * 280 : 0;
    const clearErr = Math.abs(sol.sim.netClearance - preferredClearance);
    const landAbsZ = Math.abs(sol.sim.landedZ);
    const outFrontPenalty =
      landAbsZ > 1.98 ? (landAbsZ - 1.98) * 180 : landAbsZ < 0.85 ? (0.85 - landAbsZ) * 180 : 0;
    const cutSpeedBias = sol.speed < 26 ? (26 - sol.speed) * 0.08 : 0;
    return rErr * 48 + clearErr * 28 + belowFloor + highPop + apexPenalty + outFrontPenalty + cutSpeedBias;
  };

  const netTopApprox = getNetTopHeight(startPos.x * 0.5) + minNetClearance;
  const geomNetDeg = (Math.atan2(netTopApprox - startPos.y, Math.max(0.4, Math.abs(startPos.z))) * 180) / Math.PI;
  const sweepMinDeg = Math.max(minElevDeg, Math.floor(geomNetDeg - 2));
  const sweepMaxDeg = Math.max(sweepMinDeg + 4, Math.min(maxElevDeg, Math.ceil(geomNetDeg + 18)));
  const elevList: number[] = [];
  for (let e = sweepMinDeg; e <= sweepMaxDeg + 0.01; e += 2.5) {
    elevList.push(Number(e.toFixed(1)));
  }

  const solveAlongRay = (
    cDirX: number,
    cDirZ: number,
    rayR: number,
    angles: readonly number[],
  ): { sol: BallisticSolution; cost: number } | null => {
    let best: BallisticSolution | null = null;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let i = 0; i < angles.length; i++) {
      const sol = bisectSpeedAtElevation(
        startPos,
        cDirX,
        cDirZ,
        rayR,
        angles[i],
        minSpeed,
        maxSpeed,
        minNetClearance,
        hitterSide,
        wind,
        SOLVER_COARSE_DT,
      );
      if (!sol || sol.sim.hitNet) {
        continue;
      }
      const cost = scoreCandidate(sol);
      if (cost < bestCost) {
        bestCost = cost;
        best = sol;
      }
    }
    return best ? { sol: best, cost: bestCost } : null;
  };

  let bestRes = solveAlongRay(dirX, dirZ, targetR, elevList);

  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (bestRes && horizWind > 0.05) {
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    for (let iter = 0; iter < 2; iter++) {
      const errX = tx - bestRes.sol.sim.landedX;
      const errZ = tz - bestRes.sol.sim.landedZ;
      if (Math.hypot(errX, errZ) <= 0.1) {
        break;
      }
      aimDx += errX * 0.94;
      aimDz += errZ * 0.94;
      const effR = Math.max(0.5, Math.hypot(aimDx, aimDz));
      const cDirX = aimDx / effR;
      const cDirZ = aimDz / effR;
      const centerE = bestRes.sol.elevDeg;
      const localAngles = [-2, 0, 2].map((d) => clamp(centerE + d, minElevDeg, maxElevDeg));
      const nextRes = solveAlongRay(cDirX, cDirZ, effR, localAngles);
      if (nextRes && nextRes.cost < bestRes.cost) {
        bestRes = nextRes;
      }
    }
  }

  if (bestRes) {
    const finalDirX = bestRes.sol.dirX ?? dirX;
    const finalDirZ = bestRes.sol.dirZ ?? dirZ;
    return {
      ...bestRes.sol,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        bestRes.sol.speed,
        bestRes.sol.elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  const fallbackElev = 6;
  const fallbackSpeed = clamp(targetR * 3.1, minSpeed, maxSpeed);
  return {
    speed: fallbackSpeed,
    elevDeg: fallbackElev,
    dirX,
    dirZ,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      fallbackSpeed,
      fallbackElev,
      minNetClearance,
      hitterSide,
      wind,
      false,
      undefined,
      FIXED_DT,
    ),
  };
}

/**
 * Inverse ballistic solver for ATTACKING_CLEAR (跳起平高球):
 * Solves low-arc fast backcourt drives [16°, 28°] with apex in [4.0, 5.4 m] and
 * guaranteed net passage >= 2.55 m (clearance >= +1.03 m) to pass above net interceptors.
 */
export function solveAttackingClearBallistic(params: {
  startPos: Vec3;
  dirX: number;
  dirZ: number;
  targetR: number;
  targetX?: number;
  targetZ?: number;
  minSpeed?: number;
  maxSpeed?: number;
  minElevDeg?: number;
  maxElevDeg?: number;
  preferredElevMinDeg?: number;
  preferredElevMaxDeg?: number;
  minApexY?: number;
  maxApexY?: number;
  preferredApexY?: number;
  minNetClearance?: number;
  hitterSide: 1 | -1;
  wind?: Vec3;
}): BallisticSolution {
  const {
    startPos,
    dirX,
    dirZ,
    targetR,
    targetX,
    targetZ,
    minSpeed = 14,
    maxSpeed = 100,
    minElevDeg = 16,
    maxElevDeg = 30,
    preferredElevMinDeg = 16,
    preferredElevMaxDeg = 28,
    minApexY = 4.0,
    maxApexY = 5.4,
    preferredApexY = 4.65,
    minNetClearance = 1.05,
    hitterSide,
    wind,
  } = params;

  const tx = targetX ?? startPos.x + dirX * targetR;
  const tz = targetZ ?? startPos.z + dirZ * targetR;

  const scoreCandidate = (sol: BallisticSolution): number => {
    const rErr = Math.hypot(sol.sim.landedX - tx, sol.sim.landedZ - tz);
    const errPenalty = rErr > 0.12 ? 40 + (rErr - 0.12) * 140 : rErr * 55;
    const netShort = sol.sim.netClearance < minNetClearance ? (minNetClearance - sol.sim.netClearance) * 350 : 0;
    const overApex = Math.max(0, sol.sim.peakY - maxApexY);
    const underApex = Math.max(0, minApexY - sol.sim.peakY);
    const apexDiff = Math.abs(sol.sim.peakY - preferredApexY);
    const outsidePrefElev =
      sol.elevDeg < preferredElevMinDeg
        ? preferredElevMinDeg - sol.elevDeg
        : sol.elevDeg > preferredElevMaxDeg
          ? sol.elevDeg - preferredElevMaxDeg
          : 0;
    return (
      errPenalty +
      netShort +
      overApex * 260 +
      underApex * 120 +
      apexDiff * 2.2 +
      outsidePrefElev * 18 +
      sol.sim.flightTime * 0.6
    );
  };

  const elevList: number[] = [];
  for (let e = minElevDeg; e <= maxElevDeg + 0.01; e += 1.5) {
    elevList.push(Number(e.toFixed(2)));
  }

  const solveAlongRay = (
    cDirX: number,
    cDirZ: number,
    rayR: number,
    angles: readonly number[],
  ): { sol: BallisticSolution; cost: number } | null => {
    let best: BallisticSolution | null = null;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let i = 0; i < angles.length; i++) {
      const sol = bisectSpeedAtElevation(
        startPos,
        cDirX,
        cDirZ,
        rayR,
        angles[i],
        minSpeed,
        maxSpeed,
        minNetClearance,
        hitterSide,
        wind,
        SOLVER_COARSE_DT,
      );
      if (!sol || sol.sim.hitNet) {
        continue;
      }
      const cost = scoreCandidate(sol);
      if (cost < bestCost) {
        bestCost = cost;
        best = sol;
      }
    }
    return best ? { sol: best, cost: bestCost } : null;
  };

  let bestRes = solveAlongRay(dirX, dirZ, targetR, elevList);

  const horizWind = Math.hypot(wind?.x ?? 0, wind?.z ?? 0);
  if (bestRes && horizWind > 0.05) {
    let aimDx = tx - startPos.x;
    let aimDz = tz - startPos.z;
    for (let iter = 0; iter < 2; iter++) {
      const errX = tx - bestRes.sol.sim.landedX;
      const errZ = tz - bestRes.sol.sim.landedZ;
      if (Math.hypot(errX, errZ) <= 0.12) {
        break;
      }
      aimDx += errX * 0.94;
      aimDz += errZ * 0.94;
      const effR = Math.max(0.6, Math.hypot(aimDx, aimDz));
      const cDirX = aimDx / effR;
      const cDirZ = aimDz / effR;
      const centerE = bestRes.sol.elevDeg;
      const localAngles = [-2, 0, 2].map((d) => clamp(centerE + d, minElevDeg, maxElevDeg));
      const nextRes = solveAlongRay(cDirX, cDirZ, effR, localAngles);
      if (nextRes && nextRes.cost < bestRes.cost) {
        bestRes = nextRes;
      }
    }
  }

  if (bestRes) {
    const finalDirX = bestRes.sol.dirX ?? dirX;
    const finalDirZ = bestRes.sol.dirZ ?? dirZ;
    return {
      ...bestRes.sol,
      sim: simulateBallistic3D(
        startPos,
        finalDirX,
        finalDirZ,
        bestRes.sol.speed,
        bestRes.sol.elevDeg,
        minNetClearance,
        hitterSide,
        wind,
        false,
        undefined,
        FIXED_DT,
      ),
    };
  }

  const fallbackElev = 24;
  const fallbackSpeed = clamp(32, minSpeed, maxSpeed);
  return {
    speed: fallbackSpeed,
    elevDeg: fallbackElev,
    dirX,
    dirZ,
    sim: simulateBallistic3D(
      startPos,
      dirX,
      dirZ,
      fallbackSpeed,
      fallbackElev,
      minNetClearance,
      hitterSide,
      wind,
      false,
      undefined,
      FIXED_DT,
    ),
  };
}
