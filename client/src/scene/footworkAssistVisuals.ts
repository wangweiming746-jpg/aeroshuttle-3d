import type { Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';
import type { FootworkAssistOutput, ReachZone } from '../assist/footworkAssist.js';

const ZONE_HEX: Record<ReachZone, number> = {
  sweet: 0x22c55e,
  stretch: 0xfacc15,
  extreme: 0xef4444,
};

export class FootworkAssistVisuals {
  private readonly root = new THREE.Group();

  // 1. Dual lookahead rings (inner exact landing, outer optimal stance ring)
  private readonly landingInnerMesh: THREE.Mesh;
  private readonly optimalRingMesh: THREE.Mesh;
  private readonly optimalRingMat: THREE.MeshBasicMaterial;

  // 2. Dynamic Base Recovery ground target + chevron arrow under player
  private readonly baseTargetMesh: THREE.Mesh;
  private readonly recoveryArrowGroup = new THREE.Group();

  // 3. Split-Step 220 ms contracting timing cue ring
  private readonly splitCueMesh: THREE.Mesh;
  private readonly splitCueMat: THREE.MeshBasicMaterial;

  // 4. High-Altitude Drop Guide (> 3.5 m)
  private readonly altitudeLine: THREE.Line;
  private readonly altitudeLineGeo: THREE.BufferGeometry;
  private readonly altitudeLineMat: THREE.LineBasicMaterial;
  private readonly altitudeFloorRing: THREE.Mesh;
  private readonly altitudeFloorMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    // Inner exact landing spot
    const innerGeo = new THREE.CircleGeometry(0.16, 28);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.landingInnerMesh = new THREE.Mesh(innerGeo, innerMat);
    this.landingInnerMesh.rotation.x = -Math.PI / 2;
    this.landingInnerMesh.position.y = 0.009;
    this.landingInnerMesh.visible = false;

    // Outer optimal overhead contact ring
    const outerGeo = new THREE.RingGeometry(0.5, 0.62, 36);
    this.optimalRingMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.optimalRingMesh = new THREE.Mesh(outerGeo, this.optimalRingMat);
    this.optimalRingMesh.rotation.x = -Math.PI / 2;
    this.optimalRingMesh.position.y = 0.011;
    this.optimalRingMesh.visible = false;

    // Base recovery marker
    const baseGeo = new THREE.RingGeometry(0.24, 0.32, 24);
    const baseMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.baseTargetMesh = new THREE.Mesh(baseGeo, baseMat);
    this.baseTargetMesh.rotation.x = -Math.PI / 2;
    this.baseTargetMesh.position.y = 0.007;
    this.baseTargetMesh.visible = false;

    // Recovery chevron pointing forward (+Z in local space before Y rotation)
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.42);
    arrowShape.lineTo(0.16, 0.14);
    arrowShape.lineTo(0.06, 0.18);
    arrowShape.lineTo(0.06, -0.06);
    arrowShape.lineTo(-0.06, -0.06);
    arrowShape.lineTo(-0.06, 0.18);
    arrowShape.lineTo(-0.16, 0.14);
    arrowShape.closePath();

    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    arrowMesh.rotation.x = Math.PI / 2;
    this.recoveryArrowGroup.add(arrowMesh);
    this.recoveryArrowGroup.position.y = 0.013;
    this.recoveryArrowGroup.visible = false;

    // Split-Step contracting halo around player feet
    const splitGeo = new THREE.RingGeometry(0.86, 0.96, 36);
    this.splitCueMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.splitCueMesh = new THREE.Mesh(splitGeo, this.splitCueMat);
    this.splitCueMesh.rotation.x = -Math.PI / 2;
    this.splitCueMesh.position.y = 0.015;
    this.splitCueMesh.visible = false;

    // High-Altitude vertical drop beam (> 3.5 m)
    this.altitudeLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.01, 0),
      new THREE.Vector3(0, 4, 0),
    ]);
    this.altitudeLineMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.38,
    });
    this.altitudeLine = new THREE.Line(this.altitudeLineGeo, this.altitudeLineMat);
    this.altitudeLine.visible = false;

    this.altitudeFloorMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.altitudeFloorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.25, 24),
      this.altitudeFloorMat,
    );
    this.altitudeFloorRing.rotation.x = -Math.PI / 2;
    this.altitudeFloorRing.position.y = 0.008;
    this.altitudeFloorRing.visible = false;

    this.root.add(
      this.landingInnerMesh,
      this.optimalRingMesh,
      this.baseTargetMesh,
      this.recoveryArrowGroup,
      this.splitCueMesh,
      this.altitudeLine,
      this.altitudeFloorRing,
    );
    scene.add(this.root);
  }

  public hideAll(): void {
    this.landingInnerMesh.visible = false;
    this.optimalRingMesh.visible = false;
    this.baseTargetMesh.visible = false;
    this.recoveryArrowGroup.visible = false;
    this.splitCueMesh.visible = false;
    this.altitudeLine.visible = false;
    this.altitudeFloorRing.visible = false;
  }

  public update(params: {
    shuttlePos: Vec3;
    playerPos?: Vec3;
    assist?: FootworkAssistOutput | null;
    myTeamHitLast?: boolean;
    isRallyActive?: boolean;
    overrideLandingPos?: Vec3 | null;
  }): void {
    const { shuttlePos, playerPos, assist, myTeamHitLast, isRallyActive, overrideLandingPos } = params;

    // High-Altitude Drop Guide (active in ALL modes whenever shuttle height > 3.5 m)
    if (shuttlePos.y > 3.5) {
      this.altitudeLine.visible = true;
      this.altitudeFloorRing.visible = true;
      const positions = this.altitudeLineGeo.attributes.position as THREE.BufferAttribute;
      positions.setXYZ(0, shuttlePos.x, 0.01, shuttlePos.z);
      positions.setXYZ(1, shuttlePos.x, shuttlePos.y, shuttlePos.z);
      positions.needsUpdate = true;

      this.altitudeFloorRing.position.set(shuttlePos.x, 0.008, shuttlePos.z);
      const scale = Math.max(0.75, Math.min(2.2, 0.75 + (shuttlePos.y - 3.5) * 0.14));
      this.altitudeFloorRing.scale.setScalar(scale);
      this.altitudeFloorMat.opacity = Math.max(0.24, Math.min(0.55, 0.6 - (shuttlePos.y - 3.5) * 0.03));
    } else {
      this.altitudeLine.visible = false;
      this.altitudeFloorRing.visible = false;
    }

    // Lookahead landing + optimal zone ring (dimmed cyan when partner owns the shot in 2v2)
    if (assist && assist.showVisuals && assist.prediction && assist.prediction.isIncoming) {
      const lp = assist.prediction.landingPos;
      const op = assist.prediction.optimalHitPos;
      this.landingInnerMesh.position.set(lp.x, 0.009, lp.z);
      this.landingInnerMesh.visible = true;

      this.optimalRingMesh.position.set(op.x, 0.011, op.z);
      this.optimalRingMesh.visible = true;
      if (assist.doublesOwnership === 'partner') {
        this.optimalRingMat.color.setHex(0x38bdf8);
        this.optimalRingMat.opacity = 0.35;
      } else if (assist.reachZone) {
        this.optimalRingMat.color.setHex(ZONE_HEX[assist.reachZone]);
        this.optimalRingMat.opacity = 0.72;
      }
    } else if (overrideLandingPos && (!assist || assist.showVisuals)) {
      this.landingInnerMesh.position.set(overrideLandingPos.x, 0.009, overrideLandingPos.z);
      this.landingInnerMesh.visible = true;
      this.optimalRingMesh.visible = false;
    } else {
      this.landingInnerMesh.visible = false;
      this.optimalRingMesh.visible = false;
    }

    // Dynamic base recovery indicator (also active when yielding shot to partner in 2v2)
    if (
      assist &&
      assist.showVisuals &&
      isRallyActive &&
      (myTeamHitLast || assist.doublesOwnership === 'partner') &&
      playerPos
    ) {
      const bp = assist.baseRecoveryPos;
      const dx = bp.x - playerPos.x;
      const dz = bp.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      this.baseTargetMesh.position.set(bp.x, 0.007, bp.z);
      this.baseTargetMesh.visible = true;

      if (dist > 0.25) {
        this.recoveryArrowGroup.visible = true;
        const nx = dx / dist;
        const nz = dz / dist;
        this.recoveryArrowGroup.position.set(
          playerPos.x + nx * 0.55,
          0.013,
          playerPos.z + nz * 0.55,
        );
        this.recoveryArrowGroup.rotation.y = Math.atan2(nx, nz);
      } else {
        this.recoveryArrowGroup.visible = false;
      }
    } else {
      this.baseTargetMesh.visible = false;
      this.recoveryArrowGroup.visible = false;
    }

    // Split-Step 220 ms contracting halo
    if (assist && assist.showVisuals && assist.splitCueProgress !== null && playerPos) {
      const p = assist.splitCueProgress;
      const scale = 1.0 - p * 0.65;
      this.splitCueMesh.visible = true;
      this.splitCueMesh.position.set(playerPos.x, 0.015, playerPos.z);
      this.splitCueMesh.scale.setScalar(scale);
      this.splitCueMat.color.setHex(p > 0.72 ? 0x4ade80 : 0xfef08a);
      this.splitCueMat.opacity = 0.5 + p * 0.45;
    } else {
      this.splitCueMesh.visible = false;
    }
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.root.removeFromParent();
  }
}
