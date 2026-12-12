import {
  FIXED_DT,
  createShuttleState,
  stepShuttle,
  type Vec3,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { CameraRig } from '../scene/cameraRig.js';

interface ExtremeTrajectorySpec {
  name: string;
  startPos: Vec3;
  speedMs: number;
  elevationDeg: number;
  azimuthDeg: number;
  playerPos: Vec3;
  minExpectedPeakM: number;
}

const EXTREME_TRAJECTORIES: ExtremeTrajectorySpec[] = [
  {
    name: 'Front-to-Back High Lift (~9.5 m)',
    startPos: { x: -0.6, y: 0.85, z: -1.15 },
    speedMs: 68,
    elevationDeg: 62,
    azimuthDeg: 6,
    playerPos: { x: -0.6, y: 0, z: -1.3 },
    minExpectedPeakM: 9.0,
  },
  {
    name: 'Baseline-to-Baseline Extreme High Clear (~11.5 m)',
    startPos: { x: 0.2, y: 1.9, z: -6.0 },
    speedMs: 92,
    elevationDeg: 62,
    azimuthDeg: -3,
    playerPos: { x: 0.2, y: 0, z: -5.9 },
    minExpectedPeakM: 11.0,
  },
  {
    name: 'Overhead Straight Vertical Lob (~12.5 m)',
    startPos: { x: 0, y: 1.8, z: -3.5 },
    speedMs: 99,
    elevationDeg: 84,
    azimuthDeg: 0,
    playerPos: { x: 0, y: 0, z: -3.6 },
    minExpectedPeakM: 12.0,
  },
];

describe('Smart Frustum-Clamped Camera (Chase & Broadcast)', () => {
  for (const mode of ['chase', 'broadcast'] as const) {
    it(`keeps all 3 extreme high-clear trajectories inside NDC bounds with 0 clipped frames in ${mode} mode`, () => {
      const metricsSummary: string[] = [];

      for (const spec of EXTREME_TRAJECTORIES) {
        const rig = new CameraRig(null, 16 / 9);
        rig.setMode(mode);

        const elev = (spec.elevationDeg * Math.PI) / 180;
        const azim = (spec.azimuthDeg * Math.PI) / 180;
        const vx = spec.speedMs * Math.cos(elev) * Math.sin(azim);
        const vy = spec.speedMs * Math.sin(elev);
        const vz = spec.speedMs * Math.cos(elev) * Math.cos(azim);

        let shuttle = createShuttleState({
          position: spec.startPos,
          velocity: { x: vx, y: vy, z: vz },
          noseAxis: { x: vx / spec.speedMs, y: vy / spec.speedMs, z: vz / spec.speedMs },
        });

        let peakHeight = shuttle.position.y;
        let maxShuttleNdcY = -Infinity;
        let maxAbsNdcX = 0;
        let minFeetNdcY = Infinity;
        let maxFovDeg = 0;
        let clippedFrames = 0;
        let frames = 0;

        // Advance at 60 Hz (4 RK4 240 Hz substeps per render frame)
        while (!shuttle.isGrounded && frames < 420) {
          for (let sub = 0; sub < 4; sub++) {
            const res = stepShuttle(shuttle, { stopOnGround: true }, FIXED_DT);
            shuttle = res.state;
            if (shuttle.position.y > peakHeight) peakHeight = shuttle.position.y;
            if (shuttle.isGrounded) break;
          }

          rig.updateSmart(1 / 60, {
            shuttlePos: shuttle.position,
            shuttleVelY: shuttle.velocity.y,
            playerPos: spec.playerPos,
            isDeadBall: false,
          });

          const tel = rig.getTelemetry();
          frames += 1;
          if (tel.shuttleNdcY > maxShuttleNdcY) maxShuttleNdcY = tel.shuttleNdcY;
          if (Math.abs(tel.shuttleNdcX) > maxAbsNdcX) maxAbsNdcX = Math.abs(tel.shuttleNdcX);
          if (tel.playerFeetNdcY < minFeetNdcY) minFeetNdcY = tel.playerFeetNdcY;
          if (tel.fovDeg > maxFovDeg) maxFovDeg = tel.fovDeg;

          if (
            tel.shuttleNdcY > 0.76001 ||
            Math.abs(tel.shuttleNdcX) > 0.85001 ||
            tel.playerFeetNdcY < -0.90001 ||
            tel.fovDeg > 72.001
          ) {
            clippedFrames += 1;
          }
        }

        expect(peakHeight).toBeGreaterThanOrEqual(spec.minExpectedPeakM);
        expect(clippedFrames).toBe(0);
        expect(maxShuttleNdcY).toBeLessThanOrEqual(0.76 + 1e-4);
        expect(maxAbsNdcX).toBeLessThanOrEqual(0.85 + 1e-4);
        expect(minFeetNdcY).toBeGreaterThanOrEqual(-0.9 - 1e-4);
        expect(maxFovDeg).toBeLessThanOrEqual(72 + 1e-4);

        metricsSummary.push(
          `${spec.name}: peak=${peakHeight.toFixed(2)}m, maxY_NDC=${maxShuttleNdcY.toFixed(3)}, maxAbsX_NDC=${maxAbsNdcX.toFixed(3)}, minFeetY_NDC=${minFeetNdcY.toFixed(3)}, maxFOV=${maxFovDeg.toFixed(1)}°, clipped=${clippedFrames}/${frames}`,
        );
        rig.dispose();
      }

      console.log(`[M4.5 Camera Metrics (${mode})] ${metricsSummary.join(' | ')}`);
    });
  }
});
