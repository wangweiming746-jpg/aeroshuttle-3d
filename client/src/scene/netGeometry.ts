import {
  BWF_COURT,
  getNetBottomHeight,
  getNetTopHeight,
} from '@aeroshuttle/shared';

export interface NetSurfaceGeometryData {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  columns: number;
}

export interface ParabolicNetMeshData {
  mesh: NetSurfaceGeometryData;
  tape: NetSurfaceGeometryData;
}

function buildParabolicStrip(
  segments: number,
  getTopY: (x: number) => number,
  getBottomY: (x: number) => number,
  zOffset: number,
): NetSurfaceGeometryData {
  const columns = segments + 1;
  const vertexCount = columns * 2;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint16Array(segments * 6);

  const halfW = BWF_COURT.DOUBLES_HALF_WIDTH;

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const x = -halfW + u * BWF_COURT.DOUBLES_WIDTH;
    const yBottom = getBottomY(x);
    const yTop = getTopY(x);

    const botIdx = i * 2;
    const topIdx = botIdx + 1;

    positions[botIdx * 3] = x;
    positions[botIdx * 3 + 1] = yBottom;
    positions[botIdx * 3 + 2] = zOffset;

    positions[topIdx * 3] = x;
    positions[topIdx * 3 + 1] = yTop;
    positions[topIdx * 3 + 2] = zOffset;

    uvs[botIdx * 2] = u;
    uvs[botIdx * 2 + 1] = 0;
    uvs[topIdx * 2] = u;
    uvs[topIdx * 2 + 1] = 1;
  }

  let ptr = 0;
  for (let i = 0; i < segments; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;

    indices[ptr++] = b0;
    indices[ptr++] = b1;
    indices[ptr++] = t0;

    indices[ptr++] = t0;
    indices[ptr++] = b1;
    indices[ptr++] = t1;
  }

  return { positions, uvs, indices, columns };
}

/**
 * Compute exact BWF parabolic net mesh and folded white top tape geometry data
 * using shared BWF_COURT constants and getNetTopHeight / getNetBottomHeight.
 */
export function computeParabolicNetMeshData(segments = 64): ParabolicNetMeshData {
  const tapeHalfDrop = BWF_COURT.NET_TAPE_HEIGHT * 0.5;
  const mesh = buildParabolicStrip(
    segments,
    (x) => getNetTopHeight(x) - tapeHalfDrop,
    (x) => getNetBottomHeight(x),
    0,
  );

  const tape = buildParabolicStrip(
    segments,
    (x) => getNetTopHeight(x),
    (x) => getNetTopHeight(x) - tapeHalfDrop,
    0,
  );

  return { mesh, tape };
}
