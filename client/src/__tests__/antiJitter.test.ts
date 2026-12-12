import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  stepPlayerFootwork,
} from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { FootworkAssistEngine } from '../assist/footworkAssist.js';
import { CameraRig } from '../scene/cameraRig.js';

describe('M4.6 Footwork Assist Anti-Oscillation & Decoupled SmoothDamp Camera', () => {
  for (const mode of ['standard', 'assisted'] as const) {
    it(`settles cleanly with 0 direction reversals, < 0.0005 m steady step variance, and smooth camera pitch in ${mode} mode`, () => {
      const engine = new FootworkAssistEngine(mode, true);
      const rig = new CameraRig(null, 16 / 9);
      rig.setMode('chase');

      let player = createPlayerState('playerA1', -1, { x: 2.3, y: 0, z: -5.8 });
      const shuttleAway = createShuttleState({
        position: { x: -1.1, y: 2.2, z: 4.4 },
        velocity: { x: 0, y: -1, z: 10 },
      });

      const dirSignsX: number[] = [];
      const dirSignsZ: number[] = [];
      const stepDeltasAfterArrival: number[] = [];
      const camPitchDeltasAfterArrival: number[] = [];
      const camPosDeltasAfterArrival: number[] = [];

      let arrivedAtBase = false;
      let prevPlayerPos = { ...player.position };
      let prevPitchDeg: number | null = null;
      let prevCamPos: { x: number; y: number; z: number } | null = null;

      // Simulate 3.0 seconds (720 ticks at 240 Hz, updating CameraRig at 60 Hz every 4 physics ticks)
      let currentAssistOut = engine.evaluate({
        player,
        shuttle: shuttleAway,
        simTime: 0,
        dtSec: 1 / 60,
        isRallyActive: true,
        myTeamHitLast: true,
        lastOurShotTarget: { x: -1.1, y: 0, z: 4.5 },
        matchMode: 'singles',
        rawMoveX: 0,
        rawMoveZ: 0,
        rawSplitStepPressed: false,
      });

      for (let tick = 0; tick < 720; tick++) {
        const simTime = tick * FIXED_DT;
        if (tick % 4 === 0) {
          currentAssistOut = engine.evaluate({
            player,
            shuttle: shuttleAway,
            simTime,
            dtSec: 1 / 60,
            isRallyActive: true,
            myTeamHitLast: true,
            lastOurShotTarget: { x: -1.1, y: 0, z: 4.5 },
            matchMode: 'singles',
            rawMoveX: 0,
            rawMoveZ: 0,
            rawSplitStepPressed: false,
          });
        }

        player = stepPlayerFootwork(
          player,
          {
            moveX: currentAssistOut.moveX,
            moveZ: currentAssistOut.moveZ,
            splitStepPressed: false,
            lungePressed: false,
            divePressed: false,
            jumpPressed: false,
            isDeadBall: false,
          },
          simTime,
          FIXED_DT,
        );

        const dxStep = player.position.x - prevPlayerPos.x;
        const dzStep = player.position.z - prevPlayerPos.z;
        const stepDist = Math.hypot(dxStep, dzStep);

        const distToBase = Math.hypot(
          currentAssistOut.baseRecoveryPos.x - player.position.x,
          currentAssistOut.baseRecoveryPos.z - player.position.z,
        );
        const speed = Math.hypot(player.velocity.x, player.velocity.z);

        // Track velocity signs during the approach + settle window
        if (Math.abs(player.velocity.x) > 0.08) {
          dirSignsX.push(Math.sign(player.velocity.x));
        }
        if (Math.abs(player.velocity.z) > 0.08) {
          dirSignsZ.push(Math.sign(player.velocity.z));
        }

        if (!arrivedAtBase && distToBase < 0.25 && speed < 0.03) {
          arrivedAtBase = true;
        }
        if (arrivedAtBase) {
          stepDeltasAfterArrival.push(stepDist);
        }
        prevPlayerPos = { ...player.position };

        if (tick % 4 === 3) {
          rig.updateSmart(1 / 60, {
            shuttlePos: shuttleAway.position,
            shuttleVelY: shuttleAway.velocity.y,
            playerPos: player.position,
            isDeadBall: false,
          });

          const tel = rig.getTelemetry();
          const curCamPos = {
            x: rig.camera.position.x,
            y: rig.camera.position.y,
            z: rig.camera.position.z,
          };

          if (arrivedAtBase && prevPitchDeg !== null && prevCamPos !== null) {
            camPitchDeltasAfterArrival.push(Math.abs(tel.pitchDeg - prevPitchDeg));
            camPosDeltasAfterArrival.push(
              Math.hypot(
                curCamPos.x - prevCamPos.x,
                curCamPos.y - prevCamPos.y,
                curCamPos.z - prevCamPos.z,
              ),
            );
          }
          prevPitchDeg = tel.pitchDeg;
          prevCamPos = curCamPos;
        }
      }

      const countReversals = (signs: number[]): number => {
        let rev = 0;
        for (let i = 1; i < signs.length; i++) {
          if (signs[i] !== signs[i - 1]) rev += 1;
        }
        return rev;
      };

      const xReversals = countReversals(dirSignsX);
      const zReversals = countReversals(dirSignsZ);
      const maxSettledStepDelta = Math.max(0, ...stepDeltasAfterArrival);
      const maxCamPitchDelta = Math.max(0, ...camPitchDeltasAfterArrival);
      const maxCamPosDelta = Math.max(0, ...camPosDeltasAfterArrival);

      expect(arrivedAtBase).toBe(true);
      expect(xReversals).toBe(0);
      expect(zReversals).toBe(0);
      expect(stepDeltasAfterArrival.length).toBeGreaterThan(200);
      expect(maxSettledStepDelta).toBeLessThan(0.0005);
      expect(maxCamPitchDelta).toBeLessThan(0.15);
      expect(maxCamPosDelta).toBeLessThan(0.05);

      console.info(
        `[M4.6 Anti-Jitter Metrics (${mode})] xRev=${xReversals}, zRev=${zReversals}, maxSettledStepDelta=${maxSettledStepDelta.toFixed(6)}m, maxCamPitchDelta=${maxCamPitchDelta.toFixed(4)}deg, maxCamPosDelta=${maxCamPosDelta.toFixed(5)}m`,
      );
      rig.dispose();
    });
  }
});
