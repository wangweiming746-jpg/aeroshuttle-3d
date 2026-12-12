import {
  BWF_COURT,
  FIXED_DT,
  ShuttlePhysicsEngine,
  type ClientInputPacket,
  type ServerStateSnapshot,
} from '@aeroshuttle/shared';

export * from './gameRoom.js';
export * from './roomManager.js';
export * from './server.js';

export interface ServerConfig {
  tickRateHz: number;
  courtLength: number;
}

export function createServerConfig(): ServerConfig {
  return {
    tickRateHz: Math.round(1 / FIXED_DT),
    courtLength: BWF_COURT.COURT_LENGTH,
  };
}

export function createPlaceholderSnapshot(input: ClientInputPacket): ServerStateSnapshot {
  const engine = new ShuttlePhysicsEngine();
  void engine;
  return {
    tick: input.tick,
    serverTimeMs: Date.now(),
    shuttle: {
      tick: input.tick,
      position: { x: 0, y: 1.5, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      noseAxis: { x: 0, y: 0, z: 1 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      isGrounded: false,
    },
    players: [],
  };
}
