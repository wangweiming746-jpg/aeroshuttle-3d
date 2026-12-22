import * as THREE from 'three';
import type { GhostSnapshot, TrailSample } from '../sandbox/sandboxController.js';
import { disposeObject3D } from './objectPool.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';

const MAX_RIBBON_SAMPLES = 28;
const MAX_RIBBON_VERTS = MAX_RIBBON_SAMPLES * 2;
const RIBBON_WINDOW_SEC = 0.24;
const MAX_GHOSTS = 40;
const MAX_HISTORY_LINES = 3;
const MAX_SANDBOX_POINTS = 1200;
const SPEED_LINE_COUNT = 4;

export type TrailShotTint = 'smash' | 'clear' | 'net' | 'default';

export interface TrailRenderOptions {
  showTrail: boolean;
  showAfterimages: boolean;
  showHistory: boolean;
  shuttleScale: number;
  maxGhosts?: number;
  trailDensity?: number;
  shotTint?: TrailShotTint;
  isSweetSmash?: boolean;
  isMeteorUltimate?: boolean;
  isUltraHeavySmash?: boolean;
}

function resolveTrailRgb(
  _speed: number,
  tint: TrailShotTint,
  isSweetSmash: boolean,
  isMeteorMode: boolean,
): [number, number, number] {
  if (isMeteorMode) {
    // High-energy dual-layer flame-orange outer aura (molten violet-gold core blended in fragment shader)
    return [1.0, 0.42, 0.1];
  }
  if (isSweetSmash && tint === 'smash') {
    // Crisp restrained Pro-Tour warm-gold outer edge tint (white inner core computed in fragment shader)
    return [1.0, 0.72, 0.28];
  }
  return [0.9, 0.97, 1.0];
}

const _segTangent = new THREE.Vector3();
const _segSide = new THREE.Vector3();
const _fallbackUp = new THREE.Vector3(0, 1, 0);

export class TrailRenderer {
  private readonly group = new THREE.Group();

  // Single pre-allocated fading ribbon mesh (<= 28 samples, Zero-GC, depthWrite: false)
  private readonly ribbonPositions = new Float32Array(MAX_RIBBON_VERTS * 3);
  private readonly ribbonColors = new Float32Array(MAX_RIBBON_VERTS * 4);
  private readonly ribbonAcross = new Float32Array(MAX_RIBBON_VERTS);
  private readonly ribbonIndices = new Uint16Array((MAX_RIBBON_SAMPLES - 1) * 6);
  private readonly ribbonGeo = new THREE.BufferGeometry();
  private readonly ribbonMat: THREE.ShaderMaterial;
  private readonly ribbonMesh: THREE.Mesh;

  // Pre-allocated pooled 4 airflow speed lines for sweet-spot heavy smashes (fade within 180 ms)
  private readonly speedLinePositions = new Float32Array(SPEED_LINE_COUNT * 2 * 3);
  private readonly speedLineGeo = new THREE.BufferGeometry();
  private readonly speedLineMat: THREE.LineBasicMaterial;
  private readonly speedLines: THREE.LineSegments;
  private speedLineFadeSec = 0;
  private activeSpeedLineCount = 0;
  private dualLayerSmashActive = false;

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

    for (let i = 0; i < MAX_RIBBON_SAMPLES; i++) {
      this.ribbonAcross[i * 2] = -1.0;
      this.ribbonAcross[i * 2 + 1] = 1.0;
    }

    const posAttr = new THREE.BufferAttribute(this.ribbonPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.ribbonColors, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);

    this.ribbonGeo.setAttribute('position', posAttr);
    this.ribbonGeo.setAttribute('color', colAttr);
    this.ribbonGeo.setAttribute('aAcross', new THREE.BufferAttribute(this.ribbonAcross, 1));
    this.ribbonGeo.setIndex(new THREE.BufferAttribute(this.ribbonIndices, 1));
    this.ribbonGeo.setDrawRange(0, 0);

    this.ribbonMat = new THREE.ShaderMaterial({
      uniforms: {
        uFade: { value: 1.0 },
        uDualLayer: { value: 0.0 },
        uMeteorMode: { value: 0.0 },
      },
      vertexShader: `
        attribute vec4 color;
        attribute float aAcross;
        varying vec4 vColor;
        varying float vAcross;
        void main() {
          vColor = color;
          vAcross = aAcross;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uFade;
        uniform float uDualLayer;
        uniform float uMeteorMode;
        varying vec4 vColor;
        varying float vAcross;
        void main() {
          float dist = abs(vAcross);
          if (uMeteorMode > 0.5) {
            // Dual-layer flame-orange / violet-gold energy ribbon with molten white-gold inner core
            float outerBand = smoothstep(1.0, 0.52, dist);
            float coreMask = smoothstep(0.42, 0.12, dist);
            vec3 violetEdge = vec3(0.66, 0.33, 0.97);
            vec3 flameMid = vec3(0.98, 0.45, 0.09);
            vec3 moltenCore = vec3(1.0, 0.96, 0.78);
            vec3 finalRgb = mix(violetEdge, flameMid, outerBand);
            finalRgb = mix(finalRgb, moltenCore, coreMask);
            float edgeAlpha = mix(0.75, 1.0, coreMask);
            gl_FragColor = vec4(finalRgb, vColor.a * edgeAlpha * uFade);
          } else if (uDualLayer > 0.5) {
            // Dual-layer kinetic smash ribbon: bright crisp white inner core + restrained gold-amber outer edge
            float coreMask = smoothstep(0.46, 0.16, dist);
            vec3 finalRgb = mix(vColor.rgb, vec3(1.0, 1.0, 1.0), coreMask);
            float edgeAlpha = mix(0.68, 1.0, coreMask);
            gl_FragColor = vec4(finalRgb, vColor.a * edgeAlpha * uFade);
          } else {
            float softEdge = smoothstep(1.0, 0.25, dist);
            gl_FragColor = vec4(vColor.rgb, vColor.a * mix(0.45, 1.0, softEdge) * uFade);
          }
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

    const slPosAttr = new THREE.BufferAttribute(this.speedLinePositions, 3);
    slPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.speedLineGeo.setAttribute('position', slPosAttr);
    this.speedLineGeo.setDrawRange(0, 0);
    this.speedLineMat = new THREE.LineBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.speedLines = new THREE.LineSegments(this.speedLineGeo, this.speedLineMat);
    this.speedLines.frustumCulled = false;
    this.speedLines.visible = false;
    this.group.add(this.speedLines);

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
    this.speedLineFadeSec = 0.18;
    this.activeSpeedLineCount = 0;
    this.ribbonGeo.setDrawRange(0, 0);
    this.ribbonMesh.visible = false;
    this.speedLineGeo.setDrawRange(0, 0);
    this.speedLines.visible = false;
  }

  /**
   * Immediately wipes active ribbon vertices (on ground contact, dead ball, serve, camera change, restart).
   */
  public clearImmediate(): void {
    this.activeSampleCount = 0;
    this.lastSampleCountSeen = 0;
    this.strikeFadeTimerSec = 0;
    this.speedLineFadeSec = 0;
    this.activeSpeedLineCount = 0;
    this.dualLayerSmashActive = false;
    this.ribbonGeo.setDrawRange(0, 0);
    this.ribbonMesh.visible = false;
    this.speedLineGeo.setDrawRange(0, 0);
    this.speedLines.visible = false;
  }

  public getActiveTrailMetrics(): { activeTrailCount: number; vertexSampleCount: number } {
    return {
      activeTrailCount: 1,
      vertexSampleCount: this.activeSampleCount,
    };
  }

  public isDualLayerSmashActive(): boolean {
    return this.dualLayerSmashActive;
  }

  public getActiveSpeedLineCount(): number {
    return this.activeSpeedLineCount;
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
      const isMeteorMode = Boolean(opts.isMeteorUltimate || opts.isUltraHeavySmash);
      const isSweetSmash = Boolean((opts.isSweetSmash && tint === 'smash') || isMeteorMode);
      this.dualLayerSmashActive = isSweetSmash;
      this.ribbonMat.uniforms.uDualLayer.value = isSweetSmash ? 1.0 : 0.0;
      this.ribbonMat.uniforms.uMeteorMode.value = isMeteorMode ? 1.0 : 0.0;
      this.speedLineMat.color.setHex(isMeteorMode ? 0xfbbf24 : 0xe0f2fe);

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
        const maxWidth = isMeteorMode ? 0.072 : isSweetSmash ? 0.044 : 0.015;
        const halfWidth = (0.002 + (maxWidth - 0.002) * tHead) * 0.5;
        const alpha = (isMeteorMode ? 0.9 : isSweetSmash ? 0.68 : 0.36) * tHead;
        const [r, g, b] = resolveTrailRgb(pt.speed, tint, isSweetSmash, isMeteorMode);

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

      // Pooled 3–4 slim airflow speed lines during sweet-spot smash (fade within 180 ms)
      if (isSweetSmash && count >= 2) {
        const latest = trailPoints[trailPoints.length - 1];
        const prev = trailPoints[Math.max(startIdx, trailPoints.length - 3)];
        _segTangent.set(
          latest.position.x - prev.position.x,
          latest.position.y - prev.position.y,
          latest.position.z - prev.position.z,
        );
        if (_segTangent.lengthSq() < 1e-6) _segTangent.set(0, -0.2, 1);
        _segTangent.normalize();
        _segSide.crossVectors(_segTangent, _fallbackUp);
        if (_segSide.lengthSq() < 1e-6) _segSide.set(1, 0, 0);
        _segSide.normalize();

        const offsets: Array<[number, number, number]> = [
          [-0.12, 0.09, 0.55],
          [0.12, 0.07, 0.62],
          [-0.1, -0.09, 0.48],
          [0.11, -0.08, 0.52],
        ];
        for (let l = 0; l < SPEED_LINE_COUNT; l++) {
          const [ox, oy, len] = offsets[l];
          const hx = latest.position.x + _segSide.x * ox;
          const hy = latest.position.y + oy;
          const hz = latest.position.z + _segSide.z * ox;
          const base = l * 6;
          this.speedLinePositions[base] = hx;
          this.speedLinePositions[base + 1] = hy;
          this.speedLinePositions[base + 2] = hz;
          this.speedLinePositions[base + 3] = hx - _segTangent.x * len;
          this.speedLinePositions[base + 4] = hy - _segTangent.y * len;
          this.speedLinePositions[base + 5] = hz - _segTangent.z * len;
        }
        (this.speedLineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        this.speedLineGeo.setDrawRange(0, SPEED_LINE_COUNT * 2);
        this.speedLineMat.opacity = 0.44 * (this.speedLineFadeSec > 0 ? Math.max(0.2, this.speedLineFadeSec / 0.18) : 1.0);
        this.speedLines.visible = true;
        this.activeSpeedLineCount = SPEED_LINE_COUNT;
      } else {
        this.speedLineGeo.setDrawRange(0, 0);
        this.speedLines.visible = false;
        this.activeSpeedLineCount = 0;
      }
      if (this.speedLineFadeSec > 0) {
        this.speedLineFadeSec = Math.max(0, this.speedLineFadeSec - deltaSec);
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
    this.speedLineGeo.dispose();
    this.speedLineMat.dispose();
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
