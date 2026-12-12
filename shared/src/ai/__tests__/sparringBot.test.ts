import { describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  createPlayerState,
  createShuttleState,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
} from '../../physics/index.js';
import { SparringAI } from '../index.js';

describe('State-Machine AI Sparring Bot', () => {
  it('reacts with Split-Step, tracks incoming clear via real footwork, and returns over the net', () => {
    const human = createPlayerState('human', -1, { x: 0, y: 0, z: -4.5 });
    let ai = createPlayerState('ai', 1, { x: 0, y: 0, z: 3.7 });
    const bot = new SparringAI('normal');

    // Human hits a high clear toward AI's right backcourt (+X? actually -X is AI's right, either works)
    const initialHit = resolveRacketHit({
      player: human,
      shuttle: createShuttleState({
        position: { x: 0, y: 1.9, z: -4.2 },
        velocity: { x: 0, y: -1, z: -5 },
      }),
      intent: 'defense',
      aimTarget: { x: 1.6, y: 0, z: 5.4 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.1,
      sweetSpotOffset: 0.15,
    });

    let shuttle = initialHit.shuttle;
    bot.onOpponentHit(0, initialHit.deceptionFactor);

    let aiReturned = false;
    let returnVelocityZ = 0;

    for (let step = 0; step < 600; step++) {
      const simTime = step * FIXED_DT;
      const shuttleRes = stepShuttle(shuttle, undefined, FIXED_DT);
      shuttle = shuttleRes.state;

      const aiOut = bot.update(
        ai,
        human,
        shuttle,
        aiReturned ? 'ai' : 'human',
        0,
        false,
        undefined,
        FIXED_DT,
      );
      ai = stepPlayerFootwork(ai, aiOut.moveInput, simTime, FIXED_DT);

      if (aiOut.hitResult) {
        aiReturned = true;
        shuttle = aiOut.hitResult.shuttle;
        returnVelocityZ = shuttle.velocity.z;
        break;
      }
      if (shuttle.isGrounded) {
        break;
      }
    }

    expect(aiReturned).toBe(true);
    expect(returnVelocityZ).toBeLessThan(-10); // Returned toward human side (-Z)
  });
});
