import * as THREE from 'three';
import type { GhostSnapshot, TrailSample } from '../sandbox/sandboxController.js';
import { disposeObject3D } from './objectPool.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';

const MAX_RIBBON_SAMPLES = 28;
const MAX_RIBBON_VERTS = MAX_RIBBON_SAMPLES * 2;
const RIBBON_WINDOW_SEC = 0.28;
const MAX_GHOSTS = 40;
const MAX_HISTORY_LINES = 3;
const MAX_SANDBOX_POINTS = 1200;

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

const _segTangent = new THREE.Vector3();
const _segSide = new THREE.Vector3();
const _fallbackUp = new THREE.Vector3(0, 1, 0);

export class TrailRenderer {
  private readonly group = new THREE.Group();

  // Single pre-allocated fading ribbon mesh (<= 28 samples, Zero-GC, depthWrite: false)
  private readonly ribbonPositions = new Float32Array(MAX_RIBBON_VERTS * 3);
  private readonly ribbonColors = new Float32Array(MAX_RIBBON_VERTS * 4);
  private readonly ribbonIndices = new Uint16Array((MAX_RIBBON_SAMPLES - 1) * 6);
  private readonly ribbonGeo = new THREE.BufferGeometry();
  private readonly ribbonMat: THREE.ShaderMaterial;
  private readonly ribbonMesh: THREE.Mesh;

  // Sandbox optional archival & ghost poses (strictly hidden in match mode)
  private readonly historyLines: THREE.Line[] = [];
  private readonly ghostPool: THREE.Group[] = [];

  private activeSampleCount = 0;
  private strikeFadeTimerSec = 0;
  private lastSampleCountSeen = 0;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < MAX_RIBBON_SAMPLES - 1; i++) {
      const v0 = i * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      const base = i * 6;
      this.ribbonIndices[base] = v0;
      this.ribbonIndices[base + 1] = v2;
      this.ribbonIndices[base + 2] = v1;
      this.ribbonIndices[base + 3] = v1;
      this.ribbonIndices[base + 4] = v2;
      this.ribbonIndices[base + 5] = v3;
    }

    const posAttr = new THREE.BufferAttribute(this.ribbonPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.ribbonColors, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);

    this.ribbonGeo.setAttribute('position', posAttr);
    this.ribbonGeo.setAttribute('color', colAttr);
    this.ribbonGeo.setIndex(new THREE.BufferAttribute(this.ribbonIndices, 1));
    this.ribbonGeo.setDrawRange(0, 0);

    this.ribbonMat = new THREE.ShaderMaterial({
      uniforms: {
        uFade: { value: 1.0 },
      },
      vertexShader: `
        attribute vec4 color;
        varying vec4 vColor;
        void main() {
          vColor = color;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uFade;
        varying vec4 vColor;
        void main() {
          gl_FragColor = vec4(vColor.rgb, vColor.a * uFade);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.visible = false;
    this.group.add(this.ribbonMesh);

    for (let i = 0; i < MAX_HISTORY_LINES; i++) {
      const geo = new THREE.BufferGeometry();
      const buf = new Float32Array(MAX_SANDBOX_POINTS * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(buf, 3));
      geo.setDrawRange(0, 0);
      const mat = new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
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

  /**
   * Called on every racket strike: clears old ribbon vertices cleanly and restarts
   * a quick 180 ms smooth transition so old trajectories never linger across shots.
   */
  public notifyStrike(): void {
    this.activeSampleCount = 0;
    this.lastSampleCountSeen = 0;
    this.strikeFadeTimerSec = 0.18;
    this.ribbonGeo.setDrawRange(0, 0);
    this.ribbonMesh.visible = false;
  }

  /**
   * Immediately wipes active ribbon vertices (on ground contact, dead ball, serve, camera change, restart).
   */
  public clearImmediate(): void {
    this.activeSampleCount = 0;
    this.lastSampleCountSeen = 0;
    this.strikeFadeTimerSec = 0;
    this.ribbonGeo.setDrawRange(0, 0);
    this.ribbonMesh.visible = false;
  }

  public getActiveTrailMetrics(): { activeTrailCount: number; vertexSampleCount: number } {
    return {
      activeTrailCount: 1,
      vertexSampleCount: this.activeSampleCount,
    };
  }

  public sync(
    trailPoints: readonly TrailSample[],
    previousTrails: readonly (readonly TrailSample[])[],
    ghosts: readonly GhostSnapshot[],
    opts: TrailRenderOptions,
    deltaSec = 1 / 60,
  ): void {
    if (!opts.showTrail || trailPoints.length < 2) {
      this.activeSampleCount = 0;
      this.ribbonGeo.setDrawRange(0, 0);
      this.ribbonMesh.visible = false;
    } else {
      // Detect reset/new rally automatically if trail shrank sharply
      if (trailPoints.length < this.lastSampleCountSeen && trailPoints.length <= 2) {
        this.strikeFadeTimerSec = 0.18;
      }
      this.lastSampleCountSeen = trailPoints.length;

      const latestTime = trailPoints[trailPoints.length - 1].time;
      const minTime = latestTime - RIBBON_WINDOW_SEC;
      let startIdx = trailPoints.length - 1;
      while (startIdx > 0 && trailPoints[startIdx - 1].time >= minTime) {
        startIdx -= 1;
      }

      const spanCount = trailPoints.length - startIdx;
      const stride = spanCount > MAX_RIBBON_SAMPLES ? Math.ceil(spanCount / MAX_RIBBON_SAMPLES) : 1;
      const tint = opts.shotTint ?? 'default';

      let count = 0;
      for (let i = startIdx; i < trailPoints.length && count < MAX_RIBBON_SAMPLES; i += stride) {
        const pt = trailPoints[i];
        const nextPt = trailPoints[Math.min(trailPoints.length - 1, i + stride)];
        const prevPt = trailPoints[Math.max(startIdx, i - stride)];

        _segTangent.set(
          nextPt.position.x - prevPt.position.x,
          nextPt.position.y - prevPt.position.y,
          nextPt.position.z - prevPt.position.z,
        );
        if (_segTangent.lengthSq() < 1e-8) {
          _segTangent.set(0, 0, 1);
        } else {
          _segTangent.normalize();
        }
        _segSide.crossVectors(_segTangent, _fallbackUp);
        if (_segSide.lengthSq() < 1e-6) {
          _segSide.set(1, 0, 0);
        } else {
          _segSide.normalize();
        }

        const tHead = count / Math.max(1, Math.min(spanCount, MAX_RIBBON_SAMPLES) - 1);
        const halfWidth = (0.002 + (0.022 - 0.002) * tHead) * 0.5;
        const alpha = 0.55 * tHead;
        const [r, g, b] = resolveTrailRgb(pt.speed, tint);

        const vBasePos = count * 6;
        const vBaseCol = count * 8;
        this.ribbonPositions[vBasePos] = pt.position.x - _segSide.x * halfWidth;
        this.ribbonPositions[vBasePos + 1] = pt.position.y - _segSide.y * halfWidth;
        this.ribbonPositions[vBasePos + 2] = pt.position.z - _segSide.z * halfWidth;

        this.ribbonPositions[vBasePos + 3] = pt.position.x + _segSide.x * halfWidth;
        this.ribbonPositions[vBasePos + 4] = pt.position.y + _segSide.y * halfWidth;
        this.ribbonPositions[vBasePos + 5] = pt.position.z + _segSide.z * halfWidth;

        this.ribbonColors[vBaseCol] = r;
        this.ribbonColors[vBaseCol + 1] = g;
        this.ribbonColors[vBaseCol + 2] = b;
        this.ribbonColors[vBaseCol + 3] = alpha;

        this.ribbonColors[vBaseCol + 4] = r;
        this.ribbonColors[vBaseCol + 5] = g;
        this.ribbonColors[vBaseCol + 6] = b;
        this.ribbonColors[vBaseCol + 7] = alpha;

        count += 1;
      }

      this.activeSampleCount = count;
      if (this.strikeFadeTimerSec > 0) {
        this.strikeFadeTimerSec = Math.max(0, this.strikeFadeTimerSec - deltaSec);
        this.ribbonMat.uniforms.uFade.value = Math.min(1, 0.35 + (1 - this.strikeFadeTimerSec / 0.18) * 0.65);
      } else {
        this.ribbonMat.uniforms.uFade.value = 1.0;
      }

      if (count >= 2) {
        (this.ribbonGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (this.ribbonGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
        this.ribbonGeo.setDrawRange(0, (count - 1) * 6);
        this.ribbonMesh.visible = true;
      } else {
        this.ribbonGeo.setDrawRange(0, 0);
        this.ribbonMesh.visible = false;
      }
    }

    // Optional Sandbox previous-shot overlays (strictly hidden unless opts.showHistory === true)
    for (let h = 0; h < MAX_HISTORY_LINES; h++) {
      const line = this.historyLines[h];
      const samples = previousTrails[h];
      if (!opts.showHistory || !samples || samples.length < 2) {
        line.visible = false;
        continue;
      }
      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = Math.min(samples.length, MAX_SANDBOX_POINTS);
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

    // Optional 3D pose afterimages (Sandbox)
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
    this.ribbonGeo.dispose();
    this.ribbonMat.dispose();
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
