import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const CLIENT_SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { describe, expect, it } from 'vitest';
import {
  AI_DIFFICULTY_ORDER,
  FIXED_DT,
  SparringAI,
  canLocalPlayerChallenge,
  createPlayerState,
  createShuttleState,
  isHawkEyeEligibleCall,
  pickAiClearDepth,
  resolveRacketHit,
  stepShuttle,
} from '@aeroshuttle/shared';
import { computeHitAcousticProfile, buildHallImpulseProfile, computeSpatialWetMix } from '../audio/SpatialAudioEngine.js';
import { computeRelativeWind } from '../components/ArenaWindBadge.js';
import { detectInitialInputDeviceMode } from '../input/TouchInputController.js';
import { OfflineMatchController } from '../match/offlineMatchController.js';
import { CameraRig } from '../scene/cameraRig.js';
import { buildBwfArena, computeFirstPersonNetOpacity } from '../scene/courtBuilder.js';
import { createProceduralCharacterRig } from '../scene/ProceduralCharacterRig.js';
import { ShuttlecockMesh } from '../scene/ShuttlecockMesh.js';
import { canShowOverheadIndicator } from '../utils/hudState.js';

function simulateFlight240Hz(initialShuttle: ReturnType<typeof createShuttleState>) {
  let s = initialShuttle;
  let peakY = s.position.y;
  let netHeightAtCross: number | null = null;
  let prevZ = s.position.z;
  let prevY = s.position.y;
  let hitNetFault = false;

  for (let i = 0; i < 240 * 5; i++) {
    const res = stepShuttle(s, { wind: { x: 0, y: 0, z: 0 }, stopOnGround: true }, FIXED_DT);
    s = res.state;
    if (s.position.y > peakY) peakY = s.position.y;

    if (prevZ * s.position.z <= 0 && netHeightAtCross === null) {
      const t = Math.abs(prevZ) / Math.max(1e-6, Math.abs(prevZ - s.position.z));
      netHeightAtCross = prevY + (s.position.y - prevY) * t;
    }
    prevZ = s.position.z;
    prevY = s.position.y;

    if (res.netCollision && !res.netCollision.crossedOver && res.netCollision.kind === 'mesh') {
      hitNetFault = true;
      break;
    }
    if (s.isGrounded) {
      break;
    }
  }
  return { shuttle: s, peakY, netHeightAtCross, hitNetFault };
}

describe('M7.4 Eleven Real-Device & Screenshot Defect Root Fixes', () => {
  it('Test 1 (Fixes 2, 3, 5): Strictly restricts Hawk-Eye eligibility to losing side on LINE_IN/LINE_OUT with >= 1 challenge and zero duplicate buttons', () => {
    // Non-line faults must NEVER be eligible
    for (const badReason of [
      'NET_HIT',
      'NET_TOUCH',
      'NET_FAULT',
      'SERVICE_FAULT',
      'DOUBLE_HIT',
      'BODY_HIT',
    ] as const) {
      expect(
        isHawkEyeEligibleCall({ reason: badReason, winnerSide: 'playerA', isGroundLineCall: false }),
      ).toBe(false);
      expect(
        canLocalPlayerChallenge(
          {
            phase: 'CHALLENGE_WINDOW',
            lastPoint: { reason: badReason, winnerSide: 'playerA', isGroundLineCall: false },
            challengesRemaining: { playerA: 2, playerB: 2 },
          },
          'playerB',
        ),
      ).toBe(false);
    }

    // LINE_IN / LINE_OUT only eligible for LOSING side with >= 1 remaining challenge
    const lineOutWinB = { reason: 'LINE_OUT' as const, winnerSide: 'playerB' as const, isGroundLineCall: true };
    expect(isHawkEyeEligibleCall(lineOutWinB)).toBe(true);
    expect(
      canLocalPlayerChallenge(
        { phase: 'CHALLENGE_WINDOW', lastPoint: lineOutWinB, challengesRemaining: { playerA: 2, playerB: 2 } },
        'playerB', // winner cannot challenge!
      ),
    ).toBe(false);
    expect(
      canLocalPlayerChallenge(
        { phase: 'CHALLENGE_WINDOW', lastPoint: lineOutWinB, challengesRemaining: { playerA: 0, playerB: 2 } },
        'playerA', // 0 remaining cannot challenge!
      ),
    ).toBe(false);
    expect(
      canLocalPlayerChallenge(
        { phase: 'CHALLENGE_WINDOW', lastPoint: lineOutWinB, challengesRemaining: { playerA: 1, playerB: 2 } },
        'playerA', // loser with >= 1 challenge CAN challenge!
      ),
    ).toBe(true);

    // OfflineMatchController net fault transitions to POINT_SCORED (never CHALLENGE_WINDOW)
    const match = new OfflineMatchController('normal', 'BWF_21', 'exact');
    match.getRuleState(); // sanity
    (match as unknown as { handleNonChallengeableFault: (w: 'playerA' | 'playerB', r: string, c?: string) => void })
      .handleNonChallengeableFault('playerA', '我方觸網失誤！對手得分', 'NET_HIT');
    expect(match.getPhase()).toBe('POINT_SCORED');
    expect(match.getHUDState().canHumanChallenge).toBe(false);

    // Verify zero duplicate challenge buttons across components
    const touchSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'components/TouchControlsOverlay.tsx'),
      'utf8',
    );
    const offlineViewSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'views/OfflineMatchView.tsx'),
      'utf8',
    );
    const onlineViewSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'views/OnlineMatchView.tsx'),
      'utf8',
    );
    const promptBarSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'components/HawkEyePromptBar.tsx'),
      'utf8',
    );
    const cssSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'styles.css'),
      'utf8',
    );

    expect(touchSrc).not.toContain('touch-hawkeye-bar');
    expect(touchSrc).not.toContain('提出鷹眼挑戰');
    expect(offlineViewSrc).toContain('<HawkEyePromptBar');
    expect(onlineViewSrc).toContain('<HawkEyePromptBar');
    expect(promptBarSrc).toContain('data-testid="hawkeye-challenge-btn"');
    expect(promptBarSrc).toContain('data-testid="hawkeye-skip-btn"');
    expect(cssSrc).toContain('width: min(92vw, 520px)');
    expect(cssSrc).toContain('flex-wrap: wrap');
  });

  it('Test 2 (Fixes 4 & 7): Strictly gates OverheadShuttleIndicator and fixes Windows touchscreen laptop vs phone detection', () => {
    for (const deadPhase of [
      'POINT_SCORED',
      'CHALLENGE_WINDOW',
      'INTERVAL',
      'CHANGE_ENDS',
      'SERVE_READY',
      'MATCH_OVER',
    ]) {
      expect(
        canShowOverheadIndicator({
          matchPhase: deadPhase,
          isPaused: false,
          activeModal: null,
          cameraMode: 'first_person',
          shuttleInFlight: true,
          isProjectedAboveViewportTop: true,
          timeToLandSec: 0.85,
        }),
      ).toBe(false);
    }

    expect(
      canShowOverheadIndicator({
        matchPhase: 'IN_RALLY',
        isPaused: false,
        activeModal: null,
        cameraMode: 'first_person',
        shuttleInFlight: true,
        isProjectedAboveViewportTop: true,
        timeToLandSec: 0.01,
      }),
    ).toBe(false);

    expect(
      canShowOverheadIndicator({
        matchPhase: 'IN_RALLY',
        isPaused: false,
        activeModal: null,
        cameraMode: 'first_person',
        shuttleInFlight: true,
        isProjectedAboveViewportTop: true,
        timeToLandSec: 0.55,
      }),
    ).toBe(true);

    // Windows touchscreen laptop: maxTouchPoints = 10, pointer: fine + any-pointer: fine -> DESKTOP
    expect(
      detectInitialInputDeviceMode({
        maxTouchPoints: 10,
        innerWidth: 1440,
        innerHeight: 900,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        matchMedia: (q) => ({ matches: q === '(any-pointer: fine)' }),
      }),
    ).toBe('DESKTOP');

    // Phone landscape: pointer: coarse, NO fine pointer -> TOUCH
    expect(
      detectInitialInputDeviceMode({
        maxTouchPoints: 5,
        innerWidth: 844,
        innerHeight: 390,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
        matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
      }),
    ).toBe('TOUCH');
  });

  it('Test 3 (Fixes 6 & 10): Eliminates Ring/Torus geometry in ShuttlecockMesh, enforces FPV >= 0.42 m net clearance & dynamic net opacity', () => {
    const shuttle = new ShuttlecockMesh({ ghost: false });
    let ringOrTorusCount = 0;
    shuttle.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && (mesh.geometry instanceof THREE.RingGeometry || mesh.geometry instanceof THREE.TorusGeometry)) {
        ringOrTorusCount += 1;
      }
    });
    expect(ringOrTorusCount).toBe(0);
    expect(shuttle.bindingRings.length).toBe(2);

    const box = new THREE.Box3().setFromObject(shuttle.root);
    const size = new THREE.Vector3();
    box.getSize(size);
    expect(size.z * 1000).toBeGreaterThanOrEqual(84);
    expect(size.z * 1000).toBeLessThanOrEqual(90);
    expect(size.x * 1000).toBeGreaterThanOrEqual(60);
    expect(size.x * 1000).toBeLessThanOrEqual(68);
    shuttle.dispose();

    // Ensure no shuttleHaloRing exists in viewports
    const offlineVpSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'scene/OfflineMatchViewport.ts'),
      'utf8',
    );
    const onlineVpSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'scene/OnlineMatchViewport.ts'),
      'utf8',
    );
    expect(offlineVpSrc).not.toContain('shuttleHaloRing');
    expect(onlineVpSrc).not.toContain('shuttleHaloRing');

    // Recursive FPV hide
    const rig = createProceduralCharacterRig({
      jerseyColor: 0x2563eb,
      shortsColor: 0x0f172a,
      accentColor: 0x60a5fa,
    });
    rig.setFirstPersonVisibility?.(true);
    let anyVisibleChild = false;
    rig.root.traverse((o) => {
      if (o.visible) anyVisibleChild = true;
    });
    expect(anyVisibleChild).toBe(false);
    rig.dispose();

    // FPV camera Z clearance >= 0.42 m even near net
    const camRig = new CameraRig(null, 16 / 9);
    camRig.setFacingSign(1);
    camRig.setMode('first_person');
    for (let i = 0; i < 40; i++) {
      camRig.updateSmart(1 / 60, {
        shuttlePos: { x: 0, y: 1.8, z: 1.5 },
        playerPos: { x: 0, y: 0, z: -0.1 },
      });
    }
    expect(Math.abs(camRig.camera.position.z)).toBeGreaterThanOrEqual(0.419);
    camRig.dispose();

    // Near-net opacity curve & ArenaObjects integration
    expect(computeFirstPersonNetOpacity(0.8, true)).toBeLessThanOrEqual(0.22);
    expect(computeFirstPersonNetOpacity(2.5, true)).toBeGreaterThanOrEqual(0.72);
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);
    arena.setLauncherVisible(false);
    arena.setNetMeshOpacity(computeFirstPersonNetOpacity(0.8, true));
    expect(arena.getNetMeshOpacity()).toBeLessThanOrEqual(0.22);
    arena.dispose();
  });

  it('Test 4 (Fixes 8 & 9): Verifies Wind HUD 180 deg change-of-ends flip & Physical 3-band Acoustics (zero sine sweep)', () => {
    const preSwap = computeRelativeWind(0, 0.4, 1);
    expect(preSwap.classification).toBe('TAILWIND');
    expect(preSwap.relativeAngleDeg).toBe(0);
    expect(preSwap.label).toBe('順風 0.4 m/s');

    const postSwap = computeRelativeWind(0, 0.4, -1);
    expect(postSwap.classification).toBe('HEADWIND');
    expect(postSwap.relativeAngleDeg).toBe(180);
    expect(postSwap.label).toBe('逆風 0.4 m/s');

    const smashProf = computeHitAcousticProfile('sweet_spot', 102, 'smash');
    const netProf = computeHitAcousticProfile('sweet_spot', 10, 'net_drop');
    const frameProf = computeHitAcousticProfile('frame_hit', 42, 'clear');

    expect(smashProf.usesSineSweep).toBe(false);
    expect(netProf.usesSineSweep).toBe(false);
    expect(frameProf.usesSineSweep).toBe(false);
    expect(smashProf.resonatorBandsHz).toHaveLength(3);
    expect(smashProf.corkFreqHz).toBeGreaterThanOrEqual(155);
    expect(smashProf.corkFreqHz).toBeLessThanOrEqual(220);
    expect(smashProf.corkDecayMs).toBeGreaterThanOrEqual(16);
    expect(smashProf.corkDecayMs).toBeLessThanOrEqual(22);
    expect(smashProf.hallIrDurationSec).toBe(0.85);
    expect(smashProf.earlyReflectionMs).toEqual([11, 22, 36, 52]);
    expect(smashProf.crackGain).toBeGreaterThan(netProf.crackGain * 2.5);

    const hall = buildHallImpulseProfile();
    expect(hall.durationSec).toBe(0.85);
    expect(hall.earlyReflectionMs).toEqual([11, 22, 36, 52]);
    expect(hall.tailLowpassHz).toBeLessThanOrEqual(3200);
    expect(computeSpatialWetMix(2)).toBeCloseTo(0.16, 2);
    expect(computeSpatialWetMix(16)).toBeCloseTo(0.32, 2);

    // Ensure no slow downward sine sweep remains in SpatialAudioEngine.ts
    const audioSrc = fs.readFileSync(
      path.resolve(CLIENT_SRC_DIR, 'audio/SpatialAudioEngine.ts'),
      'utf8',
    );
    expect(audioSrc).not.toContain('pingOsc.frequency.exponentialRampToValueAtTime');
    expect(audioSrc).not.toContain('corkOsc.frequency.exponentialRampToValueAtTime');
  });

  it('Test 5 (Fix 11): Verifies AI full-court deep clears/lifts reach backcourt within 0.25 m error across all 4 tiers', () => {
    const ai = createPlayerState('ai', -1, { x: 0, y: 0, z: -5.8 });
    const shuttle = createShuttleState({
      position: { x: 0, y: 2.0, z: -5.8 },
      velocity: { x: 0, y: -0.5, z: -4 },
    });

    const directClear = resolveRacketHit({
      player: ai,
      shuttle,
      intent: 'defense',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: 0, y: 0, z: 6.0 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.45,
      charge: 0.84,
      sweetSpotOffset: 0.1,
      matchMode: 'singles',
    });
    const flight = simulateFlight240Hz(directClear.shuttle);
    expect(flight.hitNetFault).toBe(false);
    expect(Math.abs(flight.shuttle.position.z - 6.0)).toBeLessThanOrEqual(0.25);
    expect(flight.netHeightAtCross).not.toBeNull();
    expect(flight.netHeightAtCross!).toBeGreaterThanOrEqual(1.524 + 0.6);
    expect(flight.peakY).toBeLessThanOrEqual(11.2);

    const depthFloors = {
      NOVICE: 4.6,
      INTERMEDIATE: 5.15,
      PRO: 5.5,
      MASTER: 5.75,
    } as const;

    for (const tier of AI_DIFFICULTY_ORDER) {
      expect(pickAiClearDepth(tier, 0)).toBeGreaterThanOrEqual(depthFloors[tier]);
      const bot = new SparringAI(tier);
      const botPlayer = createPlayerState('bot', 1, { x: 0, y: 0, z: 5.7 });
      const oppPlayer = createPlayerState('opp', -1, { x: 0, y: 0, z: -0.9 }); // front -> forces deep clear/lift
      const incoming = createShuttleState({
        position: { x: 0, y: 1.65, z: 5.7 },
        velocity: { x: 0, y: -1.0, z: 4.0 },
      });

      let cleared = 0;
      let deepEnough = 0;
      for (let i = 0; i < 20; i++) {
        const res = bot.executeTacticalReturn(botPlayer, incoming, oppPlayer, 'singles', () => 0.99);
        const f = simulateFlight240Hz(res.shuttle);
        if (!f.hitNetFault && f.shuttle.position.z < -0.5) {
          cleared += 1;
          if (Math.abs(f.shuttle.position.z) >= depthFloors[tier]) {
            deepEnough += 1;
          }
        }
      }
      expect(cleared).toBe(20);
      expect(deepEnough).toBe(20);
    }
  });
});
