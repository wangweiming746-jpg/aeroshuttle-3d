import {
  FIXED_DT,
  GROUND_CONTACT_Y,
  createShuttleState,
  noseAxisAndSpinToQuat,
  stepShuttle,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BWF_SHUTTLE_GEOM, ShuttlecockMesh } from '../scene/ShuttlecockMesh.js';

describe('M4.9 BWF Law 2 Procedural ShuttlecockMesh, Box3 Dimensions & Axis Alignment', () => {
  it('constructs 16 feathers, 2 binding rings, opaque PBR materials, and exact circular Box3 BWF dimensions', () => {
    const shuttle = new ShuttlecockMesh({ ghost: false });

    expect(shuttle.feathers.length).toBe(16);
    expect(shuttle.bindingRings.length).toBe(2);
    expect(shuttle.corkMesh).toBeTruthy();
    expect(shuttle.collarMesh).toBeTruthy();

    // Every match mesh material must be solid opaque PBR (no alpha-sorting artifacts)
    shuttle.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        const mats = Array.isArray(mat) ? mat : [mat];
        for (const m of mats) {
          expect(m.transparent).toBe(false);
          expect(m.depthWrite).toBe(true);
        }
      }
    });

    // Strict uniform scaling only
    expect(shuttle.root.scale.x).toBe(1);
    expect(shuttle.root.scale.y).toBe(1);
    expect(shuttle.root.scale.z).toBe(1);
    shuttle.setUniformScale(1.5);
    expect(shuttle.root.scale.x).toBe(1.5);
    expect(shuttle.root.scale.y).toBe(1.5);
    expect(shuttle.root.scale.z).toBe(1.5);
    shuttle.setUniformScale(1.0);

    shuttle.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(shuttle.root);
    const size = new THREE.Vector3();
    box.getSize(size);

    // Axial length along Z: 0.084–0.090 m (target 0.08674 m)
    expect(size.z).toBeGreaterThanOrEqual(0.084);
    expect(size.z).toBeLessThanOrEqual(0.09);

    // Cross section X and Y strictly equal & circular in 0.060–0.068 m (target ~0.064 m)
    expect(Math.abs(size.x - size.y)).toBeLessThan(0.0005);
    expect(size.x).toBeGreaterThanOrEqual(0.06);
    expect(size.x).toBeLessThanOrEqual(0.068);
    expect(size.y).toBeGreaterThanOrEqual(0.06);
    expect(size.y).toBeLessThanOrEqual(0.068);

    // Ground contact test: nose straight down at y = GROUND_CONTACT_Y -> cork dome bottom sits at y = 0
    shuttle.root.position.set(0, GROUND_CONTACT_Y, 0);
    shuttle.applyOrientation({ x: 0, y: -1, z: 0 }, 0);
    shuttle.root.updateMatrixWorld(true);
    const landedBox = new THREE.Box3().setFromObject(shuttle.root);
    expect(Math.abs(landedBox.min.y)).toBeLessThan(0.0005);

    // Steep 85° terminal descent contact also touches y = 0 cleanly without sinking
    const deg85 = (85 * Math.PI) / 180;
    shuttle.applyOrientation({ x: 0, y: -Math.sin(deg85), z: Math.cos(deg85) }, 0.4);
    shuttle.root.updateMatrixWorld(true);
    const steepBox = new THREE.Box3().setFromObject(shuttle.root, true);
    expect(Math.abs(steepBox.min.y)).toBeLessThan(0.0008);

    console.info(
      `[M4.9 Shuttle Geometry Metrics] scale=1.0x Box3: lengthZ=${(size.z * 1000).toFixed(2)}mm (spec ${(BWF_SHUTTLE_GEOM.TOTAL_LENGTH * 1000).toFixed(2)}mm), widthX=${(size.x * 1000).toFixed(2)}mm, heightY=${(size.y * 1000).toFixed(2)}mm, feathers=${shuttle.feathers.length}, rings=${shuttle.bindingRings.length}, groundMinY=${(landedBox.min.y * 1000).toFixed(3)}mm`,
    );

    shuttle.dispose();
  });

  it('aligns cork world forward vector within < 1.0 deg of velocity direction during steady aerodynamic flight', () => {
    const shuttleMesh = new ShuttlecockMesh({ ghost: false });

    // 1. High clear starting 170° reversed -> settle into steady terminal descent (t = 1.8 s = 432 steps)
    let state = createShuttleState({
      position: { x: 0, y: 2.1, z: -5.4 },
      velocity: {
        x: 0,
        y: 65 * Math.sin(Math.PI / 4),
        z: 65 * Math.cos(Math.PI / 4),
      },
      noseAxis: { x: 0, y: -0.55, z: -0.83 },
      angularVelocity: { x: 0, y: 0, z: 12 },
    });

    let spinAngle = 0;
    for (let i = 0; i < 432; i++) {
      const res = stepShuttle(state, { stopOnGround: true }, FIXED_DT);
      state = res.state;
      const axialRate =
        state.angularVelocity.x * state.noseAxis.x +
        state.angularVelocity.y * state.noseAxis.y +
        state.angularVelocity.z * state.noseAxis.z;
      spinAngle += axialRate * FIXED_DT;
    }

    shuttleMesh.applyOrientation(state.noseAxis, spinAngle);
    const meshFwd = shuttleMesh.getWorldForward();
    const physicsNoseUnit = new THREE.Vector3(
      state.noseAxis.x,
      state.noseAxis.y,
      state.noseAxis.z,
    ).normalize();
    const velUnit = new THREE.Vector3(state.velocity.x, state.velocity.y, state.velocity.z).normalize();

    const meshToNoseDeg = THREE.MathUtils.radToDeg(meshFwd.angleTo(physicsNoseUnit));
    const clearAngleDeg = THREE.MathUtils.radToDeg(meshFwd.angleTo(velUnit));
    expect(meshToNoseDeg).toBeLessThan(0.01);
    expect(clearAngleDeg).toBeLessThan(1.0);

    // 2. Hawk-Eye quaternion parity (noseAxisAndSpinToQuat)
    const dto = noseAxisAndSpinToQuat(state.noseAxis, spinAngle);
    const hawkFwd = new THREE.Vector3(0, 0, 1)
      .applyQuaternion(new THREE.Quaternion(dto.x, dto.y, dto.z, dto.w))
      .normalize();
    const hawkAngleDeg = THREE.MathUtils.radToDeg(hawkFwd.angleTo(velUnit));
    expect(hawkAngleDeg).toBeLessThan(1.0);

    // 3. Fast smash nose-forward flight
    let smashState = createShuttleState({
      position: { x: 0, y: 2.8, z: -3.5 },
      velocity: { x: 0, y: -14, z: 88 },
      noseAxis: new THREE.Vector3(0, -14, 88).normalize(),
      angularVelocity: { x: 0, y: 0, z: 8 },
    });
    for (let i = 0; i < 30; i++) {
      smashState = stepShuttle(smashState, { stopOnGround: true }, FIXED_DT).state;
    }
    shuttleMesh.applyOrientation(smashState.noseAxis, 0.75);
    const smashMeshFwd = shuttleMesh.getWorldForward();
    const smashVelUnit = new THREE.Vector3(
      smashState.velocity.x,
      smashState.velocity.y,
      smashState.velocity.z,
    ).normalize();
    const smashAngleDeg = THREE.MathUtils.radToDeg(smashMeshFwd.angleTo(smashVelUnit));
    expect(smashAngleDeg).toBeLessThan(1.0);

    console.info(
      `[M4.9 Forward Alignment Metrics] meshToNose=${meshToNoseDeg.toFixed(4)}deg, clearSteadyAngle=${clearAngleDeg.toFixed(4)}deg, hawkEyeQuatAngle=${hawkAngleDeg.toFixed(4)}deg, smashSteadyAngle=${smashAngleDeg.toFixed(4)}deg`,
    );

    shuttleMesh.dispose();
  });
});
