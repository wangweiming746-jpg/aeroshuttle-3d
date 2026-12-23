import { BWF_COURT, type HawkEyeChallengeOutcome, type Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';
import { lockCameraHorizonZeroRoll } from './cameraRig.js';

const MAX_REPLAY_TRAIL_POINTS = 256;

export interface HawkEyeMacroFraming {
  macroPos: THREE.Vector3;
  macroLook: THREE.Vector3;
  lineRefPoint: Vec3;
}

/**
 * Compute top-down Hawk-Eye macro framing centered strictly on the midpoint of P_ball
 * and the closest foot on the real 40 mm white court line (P_line), dynamically scaling
 * altitude so BOTH cork & white line remain safely inside the central viewport.
 */
export function computeHawkEyeMacroCamera(
  outcome: Pick<HawkEyeChallengeOutcome, 'impactPosition' | 'closestLineAxis' | 'closestLineCoord'>,
  fovDeg = 52,
  aspect = 16 / 9,
): HawkEyeMacroFraming {
  const impact = outcome.impactPosition;
  const sign = outcome.closestLineCoord >= 0 ? 1 : -1;
  const lineCenterCoord = outcome.closestLineCoord - sign * BWF_COURT.LINE_WIDTH * 0.5;
  const lineRefPoint: Vec3 =
    outcome.closestLineAxis === 'x'
      ? { x: lineCenterCoord, y: 0, z: impact.z }
      : { x: impact.x, y: 0, z: lineCenterCoord };

  const midX = (impact.x + lineRefPoint.x) * 0.5;
  const midZ = (impact.z + lineRefPoint.z) * 0.5;
  const spanM = Math.hypot(impact.x - lineRefPoint.x, impact.z - lineRefPoint.z);

  const halfRadY = THREE.MathUtils.degToRad(Math.max(20, fovDeg) * 0.5);
  const tanY = Math.tan(halfRadY);
  const tanX = tanY * Math.max(0.5, aspect);
  const halfNeed = Math.max(0.14, spanM * 0.5 + 0.14);
  const reqHeightY = halfNeed / (tanY * 0.65);
  const reqHeightX = halfNeed / (tanX * 0.65);
  const macroH = Math.max(0.42, Math.min(2.6, Math.max(reqHeightY, reqHeightX)));

  return {
    macroPos: new THREE.Vector3(midX, macroH, midZ + 0.04),
    macroLook: new THREE.Vector3(midX, 0.005, midZ),
    lineRefPoint,
  };
}

export class HawkEyeReplayVisuals {
  private readonly group = new THREE.Group();
  private readonly trailPositions = new Float32Array(MAX_REPLAY_TRAIL_POINTS * 3);
  private readonly trailGeo = new THREE.BufferGeometry();
  private readonly trailLine: THREE.Line;

  private readonly corkShadowDisc: THREE.Mesh;
  private readonly corkShadowMat: THREE.MeshBasicMaterial;
  private readonly corkRimRing: THREE.Mesh;
  private readonly lineEdgeStrip: THREE.Mesh;
  private readonly lineEdgeMat: THREE.MeshBasicMaterial;

  private activeOutcome: HawkEyeChallengeOutcome | null = null;
  private hasSnappedInitialCamera = false;
  private readonly camTargetPos = new THREE.Vector3();
  private readonly camLookAt = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.visible = false;

    const posAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailGeo.setAttribute('position', posAttr);
    this.trailGeo.setDrawRange(0, 0);

    const trailMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
    });
    this.trailLine = new THREE.Line(this.trailGeo, trailMat);
    this.trailLine.frustumCulled = false;
    this.group.add(this.trailLine);

    // Cork projection ellipse/circle (13.5 mm radius)
    const corkGeo = new THREE.CircleGeometry(1, 36);
    corkGeo.rotateX(-Math.PI / 2);
    this.corkShadowMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    this.corkShadowDisc = new THREE.Mesh(corkGeo, this.corkShadowMat);
    this.corkShadowDisc.position.y = 0.005;
    this.group.add(this.corkShadowDisc);

    const rimGeo = new THREE.RingGeometry(0.95, 1.18, 36);
    rimGeo.rotateX(-Math.PI / 2);
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    });
    this.corkRimRing = new THREE.Mesh(rimGeo, rimMat);
    this.corkRimRing.position.y = 0.006;
    this.group.add(this.corkRimRing);

    // Ultra-subtle 2 mm outer-edge guide (never hides real 40 mm white court line with big cyan block)
    const stripGeo = new THREE.PlaneGeometry(1, 1);
    stripGeo.rotateX(-Math.PI / 2);
    this.lineEdgeMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    this.lineEdgeStrip = new THREE.Mesh(stripGeo, this.lineEdgeMat);
    this.lineEdgeStrip.position.y = 0.004;
    this.lineEdgeStrip.visible = false;
    this.group.add(this.lineEdgeStrip);

    scene.add(this.group);
  }

  public showOutcome(outcome: HawkEyeChallengeOutcome): void {
    const rawFrames = outcome.replayFrames;
    const trimmedFrames =
      rawFrames.length > 1
        ? (() => {
            const cutoffT = rawFrames[rawFrames.length - 1].time - 0.4;
            const sliced = rawFrames.filter((f) => f.time >= cutoffT);
            return sliced.length >= 2 ? sliced : rawFrames;
          })()
        : rawFrames;
    this.activeOutcome =
      trimmedFrames === rawFrames ? outcome : { ...outcome, replayFrames: trimmedFrames };
    this.hasSnappedInitialCamera = false;
    this.group.visible = true;

    const r = outcome.corkRadiusMeters;
    const impact = outcome.impactPosition;
    this.corkShadowDisc.position.set(impact.x, 0.005, impact.z);
    this.corkShadowDisc.scale.setScalar(r);
    this.corkShadowMat.color.setHex(outcome.trueInBounds ? 0x22c55e : 0xef4444);

    this.corkRimRing.position.set(impact.x, 0.006, impact.z);
    this.corkRimRing.scale.setScalar(r);

    // Subtle thin 2 mm outer edge hairline tick along the real 40 mm white court line (zero cyan block)
    if (outcome.closestLineAxis === 'x') {
      this.lineEdgeStrip.scale.set(0.002, 0.36, 1);
      this.lineEdgeStrip.position.set(outcome.closestLineCoord, 0.004, impact.z);
    } else {
      this.lineEdgeStrip.scale.set(0.36, 0.002, 1);
      this.lineEdgeStrip.position.set(impact.x, 0.004, outcome.closestLineCoord);
    }
    this.lineEdgeStrip.visible = true;
  }

  public hide(): void {
    this.activeOutcome = null;
    this.hasSnappedInitialCamera = false;
    this.group.visible = false;
  }

  /**
   * Drive the 3-stage Hawk-Eye broadcast replay:
   *  - Stage 1 (0.0 - 1.5 s): Slow-motion replay of final 0.4 s 240 Hz trajectory + shuttle pose
   *  - Stage 2 (1.5 - 3.7 s): Smooth zoom into top-down millimeter macro view over white line
   *  - Stage 3 (3.7 - 5.4 s): Hold macro verdict view
   */
  public updateReplay(
    camera: THREE.PerspectiveCamera,
    shuttleMesh: THREE.Object3D,
    elapsedSec: number,
  ): void {
    const outcome = this.activeOutcome;
    if (!outcome) {
      return;
    }

    // Strict 1.0x real-world BWF size during Hawk-Eye millimeter macro verification (27 mm cork vs 40 mm line)
    shuttleMesh.scale.setScalar(1.0);

    const frames = outcome.replayFrames;
    const impact = outcome.impactPosition;

    // Stage 1: interpolate shuttle along recorded 240 Hz trajectory
    const stage1Frac = Math.max(0, Math.min(1, elapsedSec / 1.5));
    if (frames.length > 0) {
      const idxFloat = stage1Frac * (frames.length - 1);
      const idx0 = Math.floor(idxFloat);
      const idx1 = Math.min(frames.length - 1, idx0 + 1);
      const frac = idxFloat - idx0;

      const f0 = frames[idx0];
      const f1 = frames[idx1];
      shuttleMesh.position.set(
        f0.position.x + (f1.position.x - f0.position.x) * frac,
        f0.position.y + (f1.position.y - f0.position.y) * frac,
        f0.position.z + (f1.position.z - f0.position.z) * frac,
      );
      shuttleMesh.quaternion.set(
        f0.orientation.x,
        f0.orientation.y,
        f0.orientation.z,
        f0.orientation.w,
      );

      // Update glowing trajectory trail up to current replay frame
      const drawCount = Math.min(MAX_REPLAY_TRAIL_POINTS, idx1 + 1);
      for (let i = 0; i < drawCount; i++) {
        const p = frames[i].position;
        this.trailPositions[i * 3] = p.x;
        this.trailPositions[i * 3 + 1] = p.y;
        this.trailPositions[i * 3 + 2] = p.z;
      }
      (this.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.trailGeo.setDrawRange(0, drawCount);
    }

    // Reveal cork projection disc upon impact (~end of stage 1)
    const showCork = elapsedSec >= 1.35;
    this.corkShadowDisc.visible = showCork;
    this.corkRimRing.visible = showCork;

    // Camera choreography (always locked with roll === 0 and framing midpoint of ball & white line)
    const lowAngleOffset = outcome.closestLineAxis === 'x' ? { x: 0.72, z: -0.95 } : { x: 0.95, z: -0.72 };
    const stage1Pos = new THREE.Vector3(
      impact.x + lowAngleOffset.x,
      0.55,
      impact.z + lowAngleOffset.z,
    );
    const stage1Look = new THREE.Vector3(
      shuttleMesh.position.x * 0.5 + impact.x * 0.5,
      shuttleMesh.position.y * 0.45 + 0.04,
      shuttleMesh.position.z * 0.5 + impact.z * 0.5,
    );

    const { macroPos, macroLook } = computeHawkEyeMacroCamera(outcome, camera.fov, camera.aspect);

    camera.up.set(0, 1, 0);
    if (elapsedSec < 1.5) {
      if (!this.hasSnappedInitialCamera || elapsedSec <= 0.02) {
        // M8.1: Snap directly into the 0.4 s pre-landing close-up on frame 0
        camera.position.copy(stage1Pos);
        this.hasSnappedInitialCamera = true;
      } else {
        camera.position.lerp(stage1Pos, 0.16);
      }
      camera.lookAt(stage1Look);
    } else if (elapsedSec < 3.7) {
      const zoomT = Math.max(0, Math.min(1, (elapsedSec - 1.5) / 1.4));
      const smoothT = zoomT * zoomT * (3 - 2 * zoomT);
      this.camTargetPos.lerpVectors(stage1Pos, macroPos, smoothT);
      this.camLookAt.lerpVectors(stage1Look, macroLook, smoothT);
      camera.position.copy(this.camTargetPos);
      camera.lookAt(this.camLookAt);
    } else {
      camera.position.copy(macroPos);
      camera.lookAt(macroLook);
    }
    lockCameraHorizonZeroRoll(camera);
  }

  public dispose(): void {
    this.trailGeo.dispose();
    (this.trailLine.material as THREE.Material).dispose();
    this.corkShadowDisc.geometry.dispose();
    this.corkShadowMat.dispose();
    this.corkRimRing.geometry.dispose();
    (this.corkRimRing.material as THREE.Material).dispose();
    this.lineEdgeStrip.geometry.dispose();
    this.lineEdgeMat.dispose();
    this.group.parent?.remove(this.group);
  }
}
