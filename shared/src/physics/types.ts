import type { LineCallResult } from '../rules/courtGeometry.js';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type WindField = Vec3 | ((position: Vec3, time: number) => Vec3);

export interface NetCollisionEvent {
  kind: 'mesh' | 'net_cord' | 'post';
  time: number;
  position: Vec3;
  preVelocity: Vec3;
  postVelocity: Vec3;
  crossedOver: boolean;
}

export interface GroundImpactEvent {
  time: number;
  position: Vec3;
  impactVelocity: Vec3;
  singlesCall: LineCallResult;
  doublesCall: LineCallResult;
}

export interface ShuttleState {
  position: Vec3;
  velocity: Vec3;
  /** Unit vector pointing from CoM toward the cork nose tip */
  noseAxis: Vec3;
  /** 3D angular velocity in world frame (rad/s) */
  angularVelocity: Vec3;
  /** Simulation timestamp (s) */
  time: number;
  /** Whether the shuttle has impacted the floor */
  isGrounded: boolean;
  /** Most recent net collision event if any */
  lastNetContact?: NetCollisionEvent;
}

export interface ShuttleSimOptions {
  /** Optional arena HVAC wind velocity field (default: zero wind) */
  wind?: WindField;
  /** Optional high-speed feather skirt compression Cd modulation (default: false for exact baseline Cd=0.60) */
  enableSkirtCompression?: boolean;
  /** Whether to stop shuttle motion upon hitting floor (default: true) */
  stopOnGround?: boolean;
}

export interface PhysicsStepResult {
  state: ShuttleState;
  netCollision: NetCollisionEvent | null;
  groundImpact: GroundImpactEvent | null;
}

export interface TrajectorySimulationResult {
  states: ShuttleState[];
  netCollisions: NetCollisionEvent[];
  groundImpact: GroundImpactEvent | null;
}
