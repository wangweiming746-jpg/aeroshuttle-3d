import { Vec3Math, type Vec3 } from '@aeroshuttle/shared';

export interface TwoBoneIKResult {
  midPos: Vec3;
  endPos: Vec3;
}

export interface BoneQuatDTO {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Compute shortest-arc unit quaternion aligning local +Y axis (0, 1, 0) to bone segment (end - start).
 * Guaranteed finite even for degenerate/zero-length or anti-parallel vectors.
 */
export function computeBoneQuaternion(start: Vec3, end: Vec3): BoneQuatDTO {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len < 1e-6) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  const vx = dx / len;
  const vy = dy / len;
  const vz = dz / len;

  if (vy <= -0.999999) {
    return { x: 1, y: 0, z: 0, w: 0 };
  }

  const qx = vz;
  const qy = 0;
  const qz = -vx;
  const qw = 1 + vy;
  const qLen = Math.hypot(qx, qy, qz, qw);
  if (!Number.isFinite(qLen) || qLen < 1e-8) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  return {
    x: qx / qLen,
    y: qy / qLen,
    z: qz / qLen,
    w: qw / qLen,
  };
}

/**
 * Analytic 2-bone Inverse Kinematics solver using the Law of Cosines.
 * Guarantees exact segment lengths (upperLen, lowerLen) and smooth pole bending
 * for knee (Foot IK) and elbow (Arm/Hand IK) joints.
 */
export function solveTwoBoneIK(
  root: Vec3,
  target: Vec3,
  upperLen: number,
  lowerLen: number,
  poleDir: Vec3,
): TwoBoneIKResult {
  const toTarget = Vec3Math.sub(target, root);
  const rawDist = Vec3Math.length(toTarget);
  const minDist = Math.abs(upperLen - lowerLen) + 1e-4;
  const maxDist = upperLen + lowerLen - 1e-4;
  const dist = Math.max(minDist, Math.min(maxDist, rawDist));

  const dir =
    rawDist > 1e-7
      ? Vec3Math.scale(toTarget, 1 / rawDist)
      : Vec3Math.normalize(poleDir, { x: 0, y: -1, z: 0 });

  // Law of cosines: distance along `dir` from root to joint projection & perpendicular height
  const cosAngle = Math.max(
    -1,
    Math.min(1, (upperLen * upperLen + dist * dist - lowerLen * lowerLen) / (2 * upperLen * dist)),
  );
  const along = upperLen * cosAngle;
  const perp = Math.sqrt(Math.max(0, upperLen * upperLen - along * along));

  // Orthogonalize pole vector against dir
  const poleProj = Vec3Math.dot(poleDir, dir);
  let bendAxis = Vec3Math.sub(poleDir, Vec3Math.scale(dir, poleProj));
  if (Vec3Math.length(bendAxis) < 1e-6) {
    const fallback: Vec3 = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    bendAxis = Vec3Math.cross(dir, fallback);
  }
  bendAxis = Vec3Math.normalize(bendAxis);

  const midPos = Vec3Math.add(
    Vec3Math.addScaled(root, dir, along),
    Vec3Math.scale(bendAxis, perp),
  );
  const endPos = Vec3Math.addScaled(root, dir, dist);

  return { midPos, endPos };
}
