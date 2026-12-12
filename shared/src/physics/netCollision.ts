import { BWF_COURT, BWF_SHUTTLE } from '../rules/bwfConstants.js';
import { getNetBottomHeight, getNetTopHeight } from '../rules/courtGeometry.js';
import { rk4StepFreeFlight } from './aerodynamics.js';
import {
  NET_CORD_GRAZE_BAND,
  NET_MESH_RESTITUTION,
  NET_MESH_TANGENTIAL_DAMPING,
  NET_POST_RESTITUTION,
  NET_TAPE_LOWER_BAND,
  NET_TAPE_RESTITUTION,
} from './constants.js';
import type { NetCollisionEvent, ShuttleSimOptions, ShuttleState, Vec3 } from './types.js';
import { clone, dot, normalize, scale, sub } from './vec3.js';

export interface NetCollisionCheckResult {
  hit: boolean;
  state: ShuttleState;
  event: NetCollisionEvent | null;
  remainingDt: number;
}

const EPS = 1e-7;

/**
 * Continuous collision detection (CCD) between the shuttlecock's swept path [prev -> next]
 * and the BWF parabolic net (top tape/cord, mesh, and side posts).
 */
export function detectAndResolveNetCollision(
  prev: ShuttleState,
  next: ShuttleState,
  dt: number,
  options?: ShuttleSimOptions,
): NetCollisionCheckResult {
  const r = BWF_SHUTTLE.CORK_RADIUS;
  const dz = next.position.z - prev.position.z;

  // Must be moving toward the net plane z = 0
  if (Math.abs(dz) < 1e-12) {
    return { hit: false, state: next, event: null, remainingDt: 0 };
  }

  const side = prev.position.z >= 0 ? 1 : -1;
  // Moving away from net plane
  if (side * dz >= 0 && Math.abs(prev.position.z) > r) {
    return { hit: false, state: next, event: null, remainingDt: 0 };
  }

  const zPlane = side * r;
  let alpha = -1;

  // Check if shuttle crosses the incoming net face z = ±r
  if (side * prev.position.z >= r - EPS && side * next.position.z <= r + EPS) {
    alpha = (zPlane - prev.position.z) / dz;
  } else if (prev.position.z * next.position.z <= 0) {
    // Fallback if shuttle started inside slab |z| < r and crosses z = 0
    alpha = (0 - prev.position.z) / dz;
  }

  if (alpha < 0 || alpha > 1) {
    return { hit: false, state: next, event: null, remainingDt: 0 };
  }

  const hitDt = alpha * dt;
  const hitState = hitDt > 1e-12 ? rk4StepFreeFlight(prev, hitDt, options) : prev;
  const pHit = hitState.position;
  const vHit = hitState.velocity;

  const halfW = BWF_COURT.DOUBLES_HALF_WIDTH;
  const postRadius = BWF_COURT.NET_POST_RADIUS;

  // 1. Check net posts at X = ±3.05 m
  const absX = Math.abs(pHit.x);
  if (
    Math.abs(absX - halfW) <= postRadius + r &&
    pHit.y >= 0 &&
    pHit.y <= BWF_COURT.NET_POST_HEIGHT + r
  ) {
    const postCenterX = Math.sign(pHit.x || 1) * halfW;
    const radial = normalize({ x: pHit.x - postCenterX, y: 0, z: pHit.z }, { x: 0, y: 0, z: side });
    const vn = dot(vHit, radial);
    const postVel: Vec3 =
      vn < 0
        ? {
            x: vHit.x - (1 + NET_POST_RESTITUTION) * vn * radial.x,
            y: vHit.y * 0.75,
            z: vHit.z - (1 + NET_POST_RESTITUTION) * vn * radial.z,
          }
        : clone(vHit);

    const pushDist = postRadius + r + 1e-4;
    const resolvedPos: Vec3 = {
      x: postCenterX + radial.x * pushDist,
      y: pHit.y,
      z: radial.z * pushDist,
    };

    const event: NetCollisionEvent = {
      kind: 'post',
      time: hitState.time,
      position: clone(resolvedPos),
      preVelocity: clone(vHit),
      postVelocity: clone(postVel),
      crossedOver: false,
    };

    return {
      hit: true,
      state: {
        ...hitState,
        position: resolvedPos,
        velocity: postVel,
        angularVelocity: {
          x: hitState.angularVelocity.x + 12,
          y: hitState.angularVelocity.y - 18,
          z: hitState.angularVelocity.z,
        },
        lastNetContact: event,
      },
      event,
      remainingDt: (1 - alpha) * dt,
    };
  }

  // Must be within net span [-3.05, +3.05]
  if (absX > halfW + r) {
    return { hit: false, state: next, event: null, remainingDt: 0 };
  }

  const hTop = getNetTopHeight(pHit.x);
  const hBottom = getNetBottomHeight(pHit.x);

  // Above top cord or below net mesh -> clean pass
  if (pHit.y > hTop + r || pHit.y < hBottom - r) {
    return { hit: false, state: next, event: null, remainingDt: 0 };
  }

  // 2. Net cord / top white tape collision
  if (pHit.y >= hTop - NET_TAPE_LOWER_BAND) {
    const grazingTop = pHit.y >= hTop - NET_CORD_GRAZE_BAND;
    const forwardSpeed = Math.abs(vHit.z);

    if (grazingTop && forwardSpeed > 2.5) {
      // Clip top cord and tumble over onto opponent's side
      const clearanceRatio = Math.max(0, Math.min(1, (pHit.y - (hTop - NET_CORD_GRAZE_BAND)) / (NET_CORD_GRAZE_BAND + r)));
      const speedRetention = 0.28 + 0.32 * clearanceRatio;
      const postVel: Vec3 = {
        x: vHit.x * 0.65,
        y: Math.max(0.45, Math.abs(vHit.y) * 0.25 + 0.85),
        z: vHit.z * speedRetention,
      };
      const resolvedPos: Vec3 = {
        x: pHit.x,
        y: Math.max(pHit.y, hTop + r + 1e-4),
        z: -side * (r + 1e-3),
      };
      const tumbleImpulse: Vec3 = {
        x: -side * 35,
        y: hitState.angularVelocity.y * 0.5,
        z: hitState.angularVelocity.z * 0.5,
      };
      const event: NetCollisionEvent = {
        kind: 'net_cord',
        time: hitState.time,
        position: clone(resolvedPos),
        preVelocity: clone(vHit),
        postVelocity: clone(postVel),
        crossedOver: true,
      };
      return {
        hit: true,
        state: {
          ...hitState,
          position: resolvedPos,
          velocity: postVel,
          angularVelocity: tumbleImpulse,
          lastNetContact: event,
        },
        event,
        remainingDt: (1 - alpha) * dt,
      };
    }

    // Lower tape bounce back onto incoming side
    const postVel: Vec3 = {
      x: vHit.x * 0.45,
      y: Math.min(vHit.y * 0.4, 0.7),
      z: -vHit.z * NET_TAPE_RESTITUTION,
    };
    const resolvedPos: Vec3 = {
      x: pHit.x,
      y: pHit.y,
      z: side * (r + 1e-4),
    };
    const event: NetCollisionEvent = {
      kind: 'net_cord',
      time: hitState.time,
      position: clone(resolvedPos),
      preVelocity: clone(vHit),
      postVelocity: clone(postVel),
      crossedOver: false,
    };
    return {
      hit: true,
      state: {
        ...hitState,
        position: resolvedPos,
        velocity: postVel,
        angularVelocity: {
          x: side * 28,
          y: hitState.angularVelocity.y * 0.4,
          z: hitState.angularVelocity.z * 0.4,
        },
        lastNetContact: event,
      },
      event,
      remainingDt: (1 - alpha) * dt,
    };
  }

  // 3. Net mesh collision (hBottom - r <= y < hTop - NET_TAPE_LOWER_BAND)
  const postVel: Vec3 = {
    x: vHit.x * NET_MESH_TANGENTIAL_DAMPING,
    y: Math.min(vHit.y * NET_MESH_TANGENTIAL_DAMPING, 0.4),
    z: -vHit.z * NET_MESH_RESTITUTION,
  };
  const resolvedPos: Vec3 = {
    x: pHit.x,
    y: pHit.y,
    z: side * (r + 1e-4),
  };
  const impulse = sub(postVel, vHit);
  const event: NetCollisionEvent = {
    kind: 'mesh',
    time: hitState.time,
    position: clone(resolvedPos),
    preVelocity: clone(vHit),
    postVelocity: clone(postVel),
    crossedOver: false,
  };

  return {
    hit: true,
    state: {
      ...hitState,
      position: resolvedPos,
      velocity: postVel,
      angularVelocity: scale(
        {
          x: side * 22 + Math.sign(impulse.z || 1) * 5,
          y: hitState.angularVelocity.y * 0.3,
          z: hitState.angularVelocity.z * 0.3,
        },
        1,
      ),
      lastNetContact: event,
    },
    event,
    remainingDt: (1 - alpha) * dt,
  };
}
