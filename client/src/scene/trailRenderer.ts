import * as THREE from 'three';
import type { GhostSnapshot, TrailSample } from '../sandbox/sandboxController.js';
import { disposeObject3D } from './objectPool.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';

const MAX_TRAIL_POINTS = 3000;
const MAX_GHOSTS = 40;
const MAX_HISTORY_LINES = 3;

export type TrailShotTint = 'smash' | 'clear' | 'net' | 'default';

export interface TrailRenderOptions {
  showTrail: boolean;
  showAfterimages: boolean;
  showHistory: boolean;
  shuttleScale: number;
  maxGhosts?: number;
  trailDensity?: number;
  shotTint?: TrailShotTint;
}

function resolveTrailRgb(speed: number, tint: TrailShotTint): [number, number, number] {
  if (tint === 'smash') {
    return speed >= 45 ? [1.0, 0.78, 0.14] : [1.0, 0.48, 0.12];
  }
  if (tint === 'clear') {
    return [0.26, 0.82, 1.0];
  }
  if (tint === 'net') {
    return [0.95, 0.98, 1.0];
  }
  if (speed >= 60) {
    return [0.98, 0.32, 0.25];
  }
  if (speed >= 25) {
    return [0.98, 0.72, 0.18];
  }
  if (speed >= 12) {
    return [0.2, 0.88, 0.56];
  }
  return [0.22, 0.82, 0.98];
}

export class TrailRenderer {
  private readonly group = new THREE.Group();
  private readonly trailPositions = new Float32Array(MAX_TRAIL_POINTS * 3);
  private readonly trailColors = new Float32Array(MAX_TRAIL_POINTS * 3);
  private readonly trailGeo = new THREE.BufferGeometry();
  private readonly trailLine: THREE.Line;

  private readonly historyLines: THREE.Line[] = [];
  private readonly ghostPool: THREE.Group[] = [];

  constructor(scene: THREE.Scene) {
    const posAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.trailColors, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);

    this.trailGeo.setAttribute('position', posAttr);
    this.trailGeo.setAttribute('color', colAttr);
    this.trailGeo.setDrawRange(0, 0);

    const trailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
    });
    this.trailLine = new THREE.Line(this.trailGeo, trailMat);
    this.trailLine.frustumCulled = false;
    this.group.add(this.trailLine);

    for (let i = 0; i < MAX_HISTORY_LINES; i++) {
      const geo = new THREE.BufferGeometry();
      const buf = new Float32Array(MAX_TRAIL_POINTS * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(buf, 3));
      geo.setDrawRange(0, 0);
      const mat = new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.32,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.historyLines.push(line);
      this.group.add(line);
    }

    for (let i = 0; i < MAX_GHOSTS; i++) {
      const ghost = createShuttlecockGroup({ ghost: true, opacity: 0.32 });
      ghost.visible = false;
      this.ghostPool.push(ghost);
      this.group.add(ghost);
    }

    scene.add(this.group);
  }

  public sync(
    trailPoints: readonly TrailSample[],
    previousTrails: readonly (readonly TrailSample[])[],
    ghosts: readonly GhostSnapshot[],
    opts: TrailRenderOptions,
  ): void {
    // 1. Primary speed-colored trajectory line (subsampled by trailDensity on mobile GPU presets)
    this.trailLine.visible = opts.showTrail && trailPoints.length >= 2;
    if (this.trailLine.visible) {
      const density = opts.trailDensity ?? 1;
      const tint = opts.shotTint ?? 'default';
      const stride = density <= 0.45 ? 3 : density <= 0.75 ? 2 : 1;
      let writeIdx = 0;
      for (let i = 0; i < trailPoints.length && writeIdx < MAX_TRAIL_POINTS; i += stride) {
        const pt = trailPoints[i];
        const i3 = writeIdx * 3;
        this.trailPositions[i3] = pt.position.x;
        this.trailPositions[i3 + 1] = pt.position.y;
        this.trailPositions[i3 + 2] = pt.position.z;

        const [r, g, b] = resolveTrailRgb(pt.speed, tint);
        this.trailColors[i3] = r;
        this.trailColors[i3 + 1] = g;
        this.trailColors[i3 + 2] = b;
        writeIdx += 1;
      }
      if (stride > 1 && writeIdx < MAX_TRAIL_POINTS && trailPoints.length > 0) {
        const lastPt = trailPoints[trailPoints.length - 1];
        const i3 = writeIdx * 3;
        this.trailPositions[i3] = lastPt.position.x;
        this.trailPositions[i3 + 1] = lastPt.position.y;
        this.trailPositions[i3 + 2] = lastPt.position.z;
        const [r, g, b] = resolveTrailRgb(lastPt.speed, tint);
        this.trailColors[i3] = r;
        this.trailColors[i3 + 1] = g;
        this.trailColors[i3 + 2] = b;
        writeIdx += 1;
      }
      (this.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.trailGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
      this.trailGeo.setDrawRange(0, writeIdx);
    }

    // 2. Archived previous trails for wind/parameter comparison
    for (let h = 0; h < MAX_HISTORY_LINES; h++) {
      const line = this.historyLines[h];
      const samples = previousTrails[h];
      if (!opts.showHistory || !samples || samples.length < 2) {
        line.visible = false;
        continue;
      }
      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = Math.min(samples.length, MAX_TRAIL_POINTS);
      for (let i = 0; i < count; i++) {
        const p = samples[i].position;
        arr[i * 3] = p.x;
        arr[i * 3 + 1] = p.y;
        arr[i * 3 + 2] = p.z;
      }
      posAttr.needsUpdate = true;
      line.geometry.setDrawRange(0, count);
      line.visible = true;
    }

    // 3. 3D Shuttlecock Pose Afterimages (showing 180° flip & steep drop orientation)
    const ghostCap = Math.min(MAX_GHOSTS, opts.maxGhosts ?? MAX_GHOSTS);
    for (let i = 0; i < MAX_GHOSTS; i++) {
      const mesh = this.ghostPool[i];
      const snap = opts.showAfterimages && i < ghostCap ? ghosts[i] : undefined;
      if (!snap) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.position.set(snap.position.x, snap.position.y, snap.position.z);
      mesh.scale.setScalar(opts.shuttleScale);
      applyShuttleOrientation(mesh, snap.noseAxis, snap.axialSpinAngle);
    }
  }

  public dispose(): void {
    this.trailGeo.dispose();
    (this.trailLine.material as THREE.Material).dispose();
    for (const line of this.historyLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    for (const ghost of this.ghostPool) {
      disposeObject3D(ghost);
    }
    this.group.parent?.remove(this.group);
  }
}
