import { BWF_COURT, ShuttlePhysicsEngine, createShuttleState } from '@aeroshuttle/shared';

export * from './sandbox/index.js';
export * from './scene/netGeometry.js';

export function createClientPhysicsPreview(): {
  courtLength: number;
  engine: ShuttlePhysicsEngine;
  initialShuttle: ReturnType<typeof createShuttleState>;
} {
  return {
    courtLength: BWF_COURT.COURT_LENGTH,
    engine: new ShuttlePhysicsEngine(),
    initialShuttle: createShuttleState({
      position: { x: 0, y: 1.1, z: -2.0 },
      velocity: { x: 0, y: 0, z: 0 },
    }),
  };
}
