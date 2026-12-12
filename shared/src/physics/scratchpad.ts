import type { ShuttleState, Vec3 } from './types.js';

/** Mutable in-place Vec3 factory */
export function makeVec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function setVec3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copyVec3(out: Vec3, src: Vec3): Vec3 {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  return out;
}

export function subInto(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function addInto(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function addScaledInto(out: Vec3, a: Vec3, b: Vec3, s: number): Vec3 {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

export function scaleInto(out: Vec3, a: Vec3, s: number): Vec3 {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}

export function crossInto(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function normalizeInto(out: Vec3, v: Vec3, fallbackX = 0, fallbackY = 0, fallbackZ = 1): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-12) {
    out.x = fallbackX;
    out.y = fallbackY;
    out.z = fallbackZ;
    return out;
  }
  const inv = 1 / len;
  out.x = v.x * inv;
  out.y = v.y * inv;
  out.z = v.z * inv;
  return out;
}

/**
 * Pre-allocated fixed-capacity pool of Vec3 instances for zero-GC hot-path helpers.
 */
export class Vec3Pool {
  private readonly items: Vec3[];
  private cursor = 0;

  constructor(capacity = 64) {
    this.items = new Array<Vec3>(capacity);
    for (let i = 0; i < capacity; i++) {
      this.items[i] = { x: 0, y: 0, z: 0 };
    }
  }

  public acquire(x = 0, y = 0, z = 0): Vec3 {
    const v = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    v.x = x;
    v.y = y;
    v.z = z;
    return v;
  }

  public reset(): void {
    this.cursor = 0;
  }

  public getCapacity(): number {
    return this.items.length;
  }
}

export interface DerivativeRegisters {
  dPos: Vec3;
  dVel: Vec3;
  dNose: Vec3;
  dOmega: Vec3;
}

function makeDeriv(): DerivativeRegisters {
  return {
    dPos: { x: 0, y: 0, z: 0 },
    dVel: { x: 0, y: 0, z: 0 },
    dNose: { x: 0, y: 0, z: 0 },
    dOmega: { x: 0, y: 0, z: 0 },
  };
}

export function createMutableShuttleState(): ShuttleState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    noseAxis: { x: 0, y: 0, z: 1 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    time: 0,
    isGrounded: false,
  };
}

export function copyShuttleStateInto(out: ShuttleState, src: ShuttleState): ShuttleState {
  copyVec3(out.position, src.position);
  copyVec3(out.velocity, src.velocity);
  copyVec3(out.noseAxis, src.noseAxis);
  copyVec3(out.angularVelocity, src.angularVelocity);
  out.time = src.time;
  out.isGrounded = src.isGrounded;
  out.lastNetContact = src.lastNetContact;
  return out;
}

/**
 * Reusable RK4 & aerodynamic derivative scratchpad eliminating per-240Hz-step allocations.
 */
export class PhysicsScratchpad {
  public readonly k1 = makeDeriv();
  public readonly k2 = makeDeriv();
  public readonly k3 = makeDeriv();
  public readonly k4 = makeDeriv();

  public readonly p2 = makeVec3();
  public readonly v2 = makeVec3();
  public readonly n2 = makeVec3();
  public readonly w2 = makeVec3();

  public readonly p3 = makeVec3();
  public readonly v3 = makeVec3();
  public readonly n3 = makeVec3();
  public readonly w3 = makeVec3();

  public readonly p4 = makeVec3();
  public readonly v4 = makeVec3();
  public readonly n4 = makeVec3();
  public readonly w4 = makeVec3();

  public readonly n0 = makeVec3();
  public readonly noseRaw = makeVec3();

  // Derivative evaluation registers
  public readonly vRel = makeVec3();
  public readonly dragForce = makeVec3();
  public readonly unitNose = makeVec3();
  public readonly rCpMinusCm = makeVec3();
  public readonly tauAero = makeVec3();
  public readonly vHat = makeVec3();
  public readonly omegaAxial = makeVec3();
  public readonly omegaTrans = makeVec3();
  public readonly refUp = makeVec3();
  public readonly crossTmp = makeVec3();
  public readonly perturbAxis = makeVec3();
  public readonly tauNetTrans = makeVec3();
  public readonly dOmegaTrans = makeVec3();
  public readonly dOmegaAxial = makeVec3();

  // Substep Ping-Pong buffers for 2x / 4x high-speed smash RK4 substeps
  public readonly subStateA = createMutableShuttleState();
  public readonly subStateB = createMutableShuttleState();

  public readonly vecPool = new Vec3Pool(64);
}

export const GLOBAL_PHYSICS_SCRATCHPAD = new PhysicsScratchpad();
