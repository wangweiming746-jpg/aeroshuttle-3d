import { BWF_SHUTTLE } from '../rules/bwfConstants.js';
import { isPointInCourt } from '../rules/courtGeometry.js';
import { rk4StepFreeFlight } from './aerodynamics.js';
import { GROUND_CONTACT_Y } from './constants.js';
import type { GroundImpactEvent, ShuttleSimOptions, ShuttleState } from './types.js';
import { clone } from './vec3.js';

export interface GroundCollisionCheckResult {
  hit: boolean;
  state: ShuttleState;
  event: GroundImpactEvent | null;
}

/**
 * Continuous ground contact detection against court surface Y = GROUND_CONTACT_Y (cork radius).
 * Evaluates both BWF singles and doubles line calls using the cork contact footprint radius.
 */
export function detectAndResolveGroundCollision(
  prev: ShuttleState,
  next: ShuttleState,
  dt: number,
  options?: ShuttleSimOptions,
): GroundCollisionCheckResult {
  if (prev.isGrounded || next.position.y > GROUND_CONTACT_Y) {
    return { hit: false, state: next, event: null };
  }

  const dy = next.position.y - prev.position.y;
  let alpha = 1;
  if (Math.abs(dy) > 1e-12) {
    alpha = Math.max(0, Math.min(1, (GROUND_CONTACT_Y - prev.position.y) / dy));
  }

  const hitDt = alpha * dt;
  const hitState = hitDt > 1e-12 ? rk4StepFreeFlight(prev, hitDt, options) : prev;
  const impactPos = {
    x: hitState.position.x,
    y: GROUND_CONTACT_Y,
    z: hitState.position.z,
  };

  // Cork base radius touches floor; use exact BWF cork radius for Hawk-Eye contact footprint
  const contactRadius = BWF_SHUTTLE.CORK_RADIUS;
  const singlesCall = isPointInCourt(impactPos.x, impactPos.z, 'singles', contactRadius);
  const doublesCall = isPointInCourt(impactPos.x, impactPos.z, 'doubles', contactRadius);

  const event: GroundImpactEvent = {
    time: hitState.time,
    position: clone(impactPos),
    impactVelocity: clone(hitState.velocity),
    singlesCall,
    doublesCall,
  };

  const stopOnGround = options?.stopOnGround !== false;

  const finalState: ShuttleState = stopOnGround
    ? {
        ...hitState,
        position: impactPos,
        velocity: { x: 0, y: 0, z: 0 },
        angularVelocity: { x: 0, y: 0, z: 0 },
        isGrounded: true,
      }
    : {
        ...hitState,
        position: impactPos,
        isGrounded: true,
      };

  return {
    hit: true,
    state: finalState,
    event,
  };
}
