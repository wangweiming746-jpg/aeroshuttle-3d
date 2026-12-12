import {
  createPlayerState,
  createShuttleState,
  type PlayerSlotId,
  type PlayerState,
  type ShuttleState,
  type Vec3,
} from '@aeroshuttle/shared';

export interface HistoryTickEntry {
  tick: number;
  simTime: number;
  shuttle: ShuttleState;
  roster: Record<PlayerSlotId, PlayerState>;
}

const SLOTS: readonly PlayerSlotId[] = ['playerA1', 'playerA2', 'playerB1', 'playerB2'];

function copyVec(dst: Vec3, src: Vec3): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
}

function copyPlayerInto(dst: PlayerState, src: PlayerState): void {
  dst.id = src.id;
  dst.side = src.side;
  copyVec(dst.position, src.position);
  copyVec(dst.velocity, src.velocity);
  copyVec(dst.facing, src.facing);
  dst.burstStamina = src.burstStamina;
  dst.fatigue = src.fatigue;
  dst.action = src.action;
  dst.splitStepStatus = src.splitStepStatus;
  dst.splitStepHopRemaining = src.splitStepHopRemaining;
  dst.splitStepBoostRemaining = src.splitStepBoostRemaining;
  dst.splitStepFeedbackTimer = src.splitStepFeedbackTimer;
  dst.recoveryRemaining = src.recoveryRemaining;
  dst.recoveryDuration = src.recoveryDuration;
  dst.isAirborne = src.isAirborne;
  dst.holdChargeTime = src.holdChargeTime;
  dst.isHoldingSwing = src.isHoldingSwing;
  dst.swingCooldown = src.swingCooldown;
  dst.swingTimer = src.swingTimer;
  copyVec(dst.lastSwingOrigin, src.lastSwingOrigin);
  copyVec(dst.lastSwingDir, src.lastSwingDir);
}

/**
 * Fixed-capacity pre-allocated ring buffer for hit-window lag compensation.
 * Zero allocations during ticks and clear().
 */
export class HistoryRingBuffer {
  private readonly slots: HistoryTickEntry[];
  private readonly capacity: number;
  private head = 0;
  private count = 0;

  constructor(capacity = 48) {
    this.capacity = Math.max(1, capacity);
    this.slots = new Array<HistoryTickEntry>(this.capacity);
    for (let i = 0; i < this.capacity; i++) {
      this.slots[i] = {
        tick: 0,
        simTime: 0,
        shuttle: createShuttleState({
          position: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 },
        }),
        roster: {
          playerA1: createPlayerState('playerA1', -1, { x: 0, y: 0, z: -3 }),
          playerA2: createPlayerState('playerA2', -1, { x: 0, y: 0, z: -4 }),
          playerB1: createPlayerState('playerB1', 1, { x: 0, y: 0, z: 3 }),
          playerB2: createPlayerState('playerB2', 1, { x: 0, y: 0, z: 4 }),
        },
      };
    }
  }

  public clear(): void {
    this.head = 0;
    this.count = 0;
  }

  public getCapacity(): number {
    return this.capacity;
  }

  public getLength(): number {
    return this.count;
  }

  public pushSnapshot(
    tick: number,
    simTime: number,
    shuttle: ShuttleState,
    players: Record<PlayerSlotId, PlayerState>,
  ): void {
    const idx = (this.head + this.count) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    } else {
      this.head = (this.head + 1) % this.capacity;
    }
    const entry = this.slots[idx];
    entry.tick = tick;
    entry.simTime = simTime;
    copyVec(entry.shuttle.position, shuttle.position);
    copyVec(entry.shuttle.velocity, shuttle.velocity);
    copyVec(entry.shuttle.noseAxis, shuttle.noseAxis);
    copyVec(entry.shuttle.angularVelocity, shuttle.angularVelocity);
    entry.shuttle.time = shuttle.time;
    entry.shuttle.isGrounded = shuttle.isGrounded;
    entry.shuttle.lastNetContact = shuttle.lastNetContact;

    for (const s of SLOTS) {
      copyPlayerInto(entry.roster[s], players[s]);
    }
  }

  public findAtTick(targetTick: number): HistoryTickEntry | null {
    if (this.count === 0) {
      return null;
    }
    for (let i = this.count - 1; i >= 0; i--) {
      const idx = (this.head + i) % this.capacity;
      if (this.slots[idx].tick <= targetTick) {
        return this.slots[idx];
      }
    }
    return this.slots[this.head];
  }

  /**
   * Scan the lag-compensation history window for the closest reachable sample around targetTick.
   */
  public findClosestNearTick(
    targetTick: number,
    windowRadiusTicks: number,
    slotId: PlayerSlotId,
  ): HistoryTickEntry | null {
    if (this.count === 0) {
      return null;
    }
    let best: HistoryTickEntry | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = this.count - 1; i >= 0; i--) {
      const entry = this.slots[(this.head + i) % this.capacity];
      if (Math.abs(entry.tick - targetTick) > windowRadiusTicks || entry.shuttle.isGrounded) {
        continue;
      }
      const p = entry.roster[slotId];
      const d = Math.hypot(entry.shuttle.position.x - p.position.x, entry.shuttle.position.z - p.position.z);
      if (d < bestDist) {
        bestDist = d;
        best = entry;
      }
    }
    return best;
  }
}
