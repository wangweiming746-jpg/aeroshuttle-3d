import { rk4StepFreeFlight } from './aerodynamics.js';
import { FIXED_DT } from './constants.js';
import { detectAndResolveGroundCollision } from './courtCollision.js';
import { detectAndResolveNetCollision } from './netCollision.js';
import type {
  GroundImpactEvent,
  NetCollisionEvent,
  PhysicsStepResult,
  ShuttleSimOptions,
  ShuttleState,
  TrajectorySimulationResult,
  Vec3,
} from './types.js';
import { clone, normalize } from './vec3.js';

export interface CreateShuttleStateParams {
  position: Vec3;
  velocity: Vec3;
  noseAxis?: Vec3;
  angularVelocity?: Vec3;
  time?: number;
  isGrounded?: boolean;
}

/**
 * Create a normalized initial ShuttleState.
 * Defaults noseAxis to align with initial velocity (or +Z if velocity is zero).
 */
export function createShuttleState(params: CreateShuttleStateParams): ShuttleState {
  const defaultNose = normalize(params.velocity, { x: 0, y: 0, z: 1 });
  return {
    position: clone(params.position),
    velocity: clone(params.velocity),
    noseAxis: params.noseAxis ? normalize(params.noseAxis, defaultNose) : defaultNose,
    angularVelocity: params.angularVelocity ? clone(params.angularVelocity) : { x: 0, y: 0, z: 0 },
    time: params.time ?? 0,
    isGrounded: params.isGrounded ?? false,
  };
}

/**
 * Advance shuttlecock by a single fixed physics step (default 1/240 s):
 *  1. RK4 aerodynamic free-flight step
 *  2. Continuous collision detection against parabolic BWF net (cord/tape/mesh/posts)
 *  3. Continuous ground impact detection + BWF line call
 */
export function stepShuttle(
  state: ShuttleState,
  options?: ShuttleSimOptions,
  dt: number = FIXED_DT,
): PhysicsStepResult {
  if (state.isGrounded) {
    return { state, netCollision: null, groundImpact: null };
  }

  let nextState = rk4StepFreeFlight(state, dt, options);
  let netCollision: NetCollisionEvent | null = null;

  const netResult = detectAndResolveNetCollision(state, nextState, dt, options);
  if (netResult.hit) {
    netCollision = netResult.event;
    nextState = netResult.state;
    if (netResult.remainingDt > 1e-9) {
      nextState = rk4StepFreeFlight(nextState, netResult.remainingDt, options);
    }
  }

  const groundResult = detectAndResolveGroundCollision(state, nextState, dt, options);
  if (groundResult.hit) {
    return {
      state: groundResult.state,
      netCollision,
      groundImpact: groundResult.event,
    };
  }

  return {
    state: nextState,
    netCollision,
    groundImpact: null,
  };
}

/**
 * Deterministic fixed-timestep physics engine (240 Hz accumulator) and trajectory simulator.
 */
export class ShuttlePhysicsEngine {
  private accumulator = 0;
  public readonly fixedDt: number;

  constructor(fixedDt: number = FIXED_DT) {
    this.fixedDt = fixedDt;
  }

  public resetAccumulator(): void {
    this.accumulator = 0;
  }

  /**
   * Advance shuttle state across variable frame deltaTime using fixed 240 Hz substeps.
   */
  public advance(
    initialState: ShuttleState,
    deltaTime: number,
    options?: ShuttleSimOptions,
  ): {
    state: ShuttleState;
    stepsExecuted: number;
    netCollisions: NetCollisionEvent[];
    groundImpact: GroundImpactEvent | null;
  } {
    this.accumulator += Math.max(0, deltaTime);
    let current = initialState;
    let stepsExecuted = 0;
    const netCollisions: NetCollisionEvent[] = [];
    let groundImpact: GroundImpactEvent | null = null;

    while (this.accumulator + 1e-12 >= this.fixedDt) {
      this.accumulator -= this.fixedDt;
      if (!current.isGrounded) {
        const res = stepShuttle(current, options, this.fixedDt);
        current = res.state;
        if (res.netCollision) {
          netCollisions.push(res.netCollision);
        }
        if (res.groundImpact) {
          groundImpact = res.groundImpact;
        }
      }
      stepsExecuted += 1;
    }

    return {
      state: current,
      stepsExecuted,
      netCollisions,
      groundImpact,
    };
  }

  /**
   * Simulate a complete shuttle trajectory up to maxDuration seconds or until ground impact.
   */
  public simulateTrajectory(
    initialState: ShuttleState,
    maxDuration: number,
    options?: ShuttleSimOptions,
  ): TrajectorySimulationResult {
    const totalSteps = Math.max(0, Math.round(maxDuration / this.fixedDt));
    const states: ShuttleState[] = [initialState];
    const netCollisions: NetCollisionEvent[] = [];
    let groundImpact: GroundImpactEvent | null = null;
    let current = initialState;

    for (let i = 0; i < totalSteps; i++) {
      if (current.isGrounded) {
        break;
      }
      const res = stepShuttle(current, options, this.fixedDt);
      current = res.state;
      states.push(current);
      if (res.netCollision) {
        netCollisions.push(res.netCollision);
      }
      if (res.groundImpact) {
        groundImpact = res.groundImpact;
        break;
      }
    }

    return {
      states,
      netCollisions,
      groundImpact,
    };
  }
}
