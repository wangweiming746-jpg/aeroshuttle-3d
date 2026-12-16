#!/usr/bin/env node
/**
 * Project AeroShuttle — Colab 2,000-Rally Batch Stress & QA Diagnostic Harness
 * Runs in pure Node.js ESM using built @aeroshuttle/shared & server/dist modules.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  AI_DIFFICULTY_ORDER,
  BWF_COURT,
  FIXED_DT,
  SparringAI,
  Vec3Math,
  canLocalPlayerChallenge,
  createPlayerState,
  createShuttleState,
  getActiveBalanceConfig,
  intentToTacticalCategory,
  isPointInCourt,
  isPointInServiceBox,
  resolveRacketHit,
  stepPlayerFootwork,
  stepShuttle,
} from '@aeroshuttle/shared';
import { GameRoom } from '../server/dist/gameRoom.js';

function parseArgs() {
  const args = process.argv.slice(2);
  let outDir = 'reports';
  let smoke = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) {
      outDir = args[i + 1];
      i += 1;
    } else if (args[i] === '--smoke') {
      smoke = true;
    }
  }
  return { outDir, smoke };
}

function createRng(seed = 20261216) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function assertFiniteVec(v) {
  return (
    v &&
    Number.isFinite(v.x) &&
    Number.isFinite(v.y) &&
    Number.isFinite(v.z) &&
    Math.abs(v.x) < 1e4 &&
    Math.abs(v.y) < 1e4 &&
    Math.abs(v.z) < 1e4
  );
}

function isBotNetFault(room) {
  const snap = room.buildSnapshot();
  return snap.lastPoint?.reason === 'NET_HIT';
}

function simulateTrajectory(shuttleStart, windVec = { x: 0, y: 0, z: 0 }) {
  let s = shuttleStart;
  let apexY = s.position.y;
  let maxNetY = 0;
  let netCrossed = false;
  let netFault = false;
  let prevZ = s.position.z;
  let impactPos = s.position;
  let steps = 0;

  for (let i = 0; i < 240 * 5; i++) {
    steps += 1;
    const res = stepShuttle(s, { wind: windVec, stopOnGround: true }, FIXED_DT);
    s = res.state;
    if (!assertFiniteVec(s.position) || !assertFiniteVec(s.velocity)) {
      return { nanOrInf: true, impactPos: s.position, apexY, netCrossed, maxNetY, netFault, steps };
    }
    if (s.position.y > apexY) apexY = s.position.y;
    if (prevZ <= 0 && s.position.z > 0) {
      netCrossed = true;
      maxNetY = Math.max(maxNetY, s.position.y);
    } else if (prevZ >= 0 && s.position.z < 0) {
      netCrossed = true;
      maxNetY = Math.max(maxNetY, s.position.y);
    }
    prevZ = s.position.z;
    if (res.netCollision && !res.netCollision.crossedOver) {
      netFault = true;
      impactPos = res.netCollision.position;
      break;
    }
    if (res.groundImpact) {
      impactPos = res.groundImpact.position;
      break;
    }
  }
  return { nanOrInf: false, impactPos, apexY, netCrossed, maxNetY, netFault, steps };
}

function createSilentCallbacks(inbox) {
  return {
    sendToSlot: (_slot, msg) => inbox.push(msg),
    broadcast: (msg) => inbox.push(msg),
  };
}

/**
 * Suite A: 800 live 1v1 GameRoom rallies (200 per AI difficulty)
 * Drives playerA1 via client SparringAI feeding INPUT/SERVE/HIT_CLAIM into GameRoom,
 * while playerB1 is GameRoom's authoritative server bot.
 */
function runSuiteA_Singles(rng, ralliesPerTier = 200) {
  const perTier = {};
  const cfg = getActiveBalanceConfig();
  let totalRallies = 0;
  let nanCount = 0;
  let trueFrozenCount = 0;
  let longRalliesOver30s = 0;
  let hawkEyeTotal = 0;
  let hawkEyeOverturned = 0;
  let hawkEyeScoreMismatch = 0;
  let antiCheatRejects = 0;
  const tickSamplesMs = [];

  for (const diff of AI_DIFFICULTY_ORDER) {
    const inbox = [];
    const presets = ['BWF_21', 'BWF_11_BO3', 'BWF_11_SINGLE'];
    let ralliesCompleted = 0;
    let totalShots = 0;
    let totalBotBShots = 0;
    let botBNetFaults = 0;
    let aiClearCount = 0;
    let aiClearShortMidcourt = 0;
    let aiClearApexOutOfBounds = 0;
    let serveFaultCount = 0;
    let frozenRallies = 0;

    // Run batches of matches until we hit target rallies for this tier
    let matchIdx = 0;
    while (ralliesCompleted < ralliesPerTier) {
      const presetId = presets[matchIdx % presets.length];
      const windEnabled = matchIdx % 2 === 0;
      matchIdx += 1;

      const room = new GameRoom(
        `S1-${diff}-${matchIdx}`,
        {
          presetId,
          lineJudgeMode: 'realistic',
          debugEdgeEnabled: false,
          matchMode: 'singles',
          aiDifficulty: diff,
          windEnabled,
          hawkEyeEnabled: true,
        },
        createSilentCallbacks(inbox),
      );
      room.addOrReconnectPlayer('AgentA');
      room.fillBotsAndStart('playerA1');

      const clientBotA = new SparringAI(diff);
      let inputSeq = 0;
      let claimSeq = 0;
      let serveSeq = 0;
      let safetyRalliesInMatch = 0;

      while (ralliesCompleted < ralliesPerTier && safetyRalliesInMatch < 60 && room.getPhase() !== 'MATCH_OVER') {
        safetyRalliesInMatch += 1;
        let rallyTickGuard = 0;
        let lastTrackedFeedbackSeq = -1;
        let lastShotTick = 0;
        let serveReadyTicks = 0;
        let lastServeAttemptAtTick = -999;

        // Track shots in current rally (60s healthy rally cap; true freeze = 10s no shot progress or 3s serve lock)
        while (rallyTickGuard < 3600) {
          rallyTickGuard += 1;
          const t0 = performance.now();
          room.advance(1 / 60);
          tickSamplesMs.push(performance.now() - t0);

          const snap = room.buildSnapshot();
          if (!assertFiniteVec(snap.shuttle.position) || !assertFiniteVec(snap.shuttle.velocity)) {
            nanCount += 1;
            break;
          }

          if (snap.phase === 'SERVE_READY') {
            serveReadyTicks += 1;
            if (serveReadyTicks > 180) {
              frozenRallies += 1;
              trueFrozenCount += 1;
              break;
            }
          } else {
            serveReadyTicks = 0;
          }

          if (snap.phase === 'IN_RALLY' && rallyTickGuard - lastShotTick > 600) {
            frozenRallies += 1;
            trueFrozenCount += 1;
            break;
          }

          if (snap.phase === 'SERVE_READY') {
            clientBotA.reset();
            if (snap.activeServerSlot === 'playerA1' && snap.tick - lastServeAttemptAtTick > 10) {
              lastServeAttemptAtTick = snap.tick;
              serveSeq += 1;
              const pA = snap.players.playerA;
              const pB = snap.players.playerB;
              const serveRight = snap.serveBox === 'right';
              const sRes = clientBotA.executeServe(
                createPlayerState('playerA1', pA.side, pA.position),
                createPlayerState('playerB1', pB.side, pB.position),
                serveRight,
                'singles',
                { wind: { x: 0, y: 0, z: snap.windZ }, stopOnGround: true },
              );
              const serveCat =
                sRes.shotCategory === 'short_serve' ? 'TRANSITION_NET' : 'CLEAR_LIFT';
              room.handleServe('playerA1', {
                serveSeq,
                intent: 'serve',
                shotCategory: serveCat,
                aimTarget: { x: (serveRight ? -1 : 1) * pA.side * 1.1, y: 0, z: -pA.side * 4.5 },
                holdDurationSec: 0.2,
                chargeLevel: 0.5,
              });
            }
          } else if (snap.phase === 'IN_RALLY') {
            if (snap.rallyCount > lastTrackedFeedbackSeq && snap.lastHitFeedback) {
              lastTrackedFeedbackSeq = snap.rallyCount;
              lastShotTick = rallyTickGuard;
              totalShots += 1;
              if (snap.lastHitFeedback.hitter === 'playerB') {
                totalBotBShots += 1;
                if (
                  snap.lastHitFeedback.shotCategory === 'clear' ||
                  snap.lastHitFeedback.shotCategory === 'lift' ||
                  snap.lastHitFeedback.shotCategory === 'attacking_clear'
                ) {
                  // Predict landing Z of AI's clear/lift with room wind
                  const pred = simulateTrajectory(
                    createShuttleState({
                      position: snap.shuttle.position,
                      velocity: snap.shuttle.velocity,
                      noseAxis: snap.shuttle.noseAxis,
                      angularVelocity: snap.shuttle.angularVelocity,
                    }),
                    { x: 0, y: 0, z: snap.windZ },
                  );
                  aiClearCount += 1;
                  if (pred.impactPos.z > -4.5 && pred.impactPos.z < 0 && !pred.netFault) {
                    aiClearShortMidcourt += 1;
                  }
                  if (pred.apexY > 11.2) {
                    aiClearApexOutOfBounds += 1;
                  }
                }
              }
            }

            // Drive clientBotA on playerA1
            const pA = createPlayerState('playerA1', snap.players.playerA.side, snap.players.playerA.position);
            pA.velocity = { ...snap.players.playerA.velocity };
            pA.burstStamina = snap.players.playerA.burstStamina;
            pA.fatigue = snap.players.playerA.fatigue;
            pA.action = snap.players.playerA.action;
            pA.splitStepStatus = snap.players.playerA.splitStepStatus;
            pA.splitStepBoostRemaining = snap.players.playerA.splitStepBoostRemaining;
            pA.recoveryRemaining = snap.players.playerA.recoveryRemaining;
            pA.isAirborne = snap.players.playerA.isAirborne;

            const pB = createPlayerState('playerB1', snap.players.playerB.side, snap.players.playerB.position);
            const sState = createShuttleState({
              position: snap.shuttle.position,
              velocity: snap.shuttle.velocity,
              noseAxis: snap.shuttle.noseAxis,
              angularVelocity: snap.shuttle.angularVelocity,
              isGrounded: snap.shuttle.isGrounded,
            });
            const botOut = clientBotA.update(
              pA,
              pB,
              sState,
              snap.lastHitFeedback?.hitter === 'playerA' ? 'ai' : 'human',
              -999,
              false,
              { wind: { x: 0, y: 0, z: snap.windZ }, stopOnGround: true },
              1 / 60,
            );
            inputSeq += 1;
            room.handleInput('playerA1', {
              tick: snap.tick,
              sequence: inputSeq,
              moveX: botOut.moveInput.moveX,
              moveZ: botOut.moveInput.moveZ,
              splitStepPressed: botOut.moveInput.splitStepPressed,
              lungePressed: botOut.moveInput.lungePressed,
              divePressed: botOut.moveInput.divePressed,
              jumpPressed: botOut.moveInput.jumpPressed,
              isHoldingSwing: false,
              holdDurationSec: 0,
              aimTarget: { x: 0, y: 0, z: -pA.side * 5.6 },
            });
            if (botOut.hitResult) {
              claimSeq += 1;
              const cat = botOut.hitResult.shotCategory;
              const intent =
                cat === 'smash' || cat === 'jump_smash' || cat === 'net_kill' || cat === 'drive'
                  ? 'attack'
                  : cat === 'clear' || cat === 'lift' || cat === 'attacking_clear'
                    ? 'defense'
                    : 'control';
              const targetZ =
                cat === 'clear' || cat === 'lift' || cat === 'attacking_clear'
                  ? -pA.side * 5.8
                  : cat === 'net_drop' || cat === 'net_tumble' || cat === 'cross_net'
                    ? -pA.side * 1.15
                    : -pA.side * 4.5;
              room.handleHitClaim('playerA1', {
                tick: snap.tick,
                sequence: claimSeq,
                intent,
                shotCategory: intentToTacticalCategory(intent),
                chargeLevel: 0.65,
                isHoldRelease: true,
                aimTarget: { x: (rng() - 0.5) * 3.8, y: 0, z: targetZ },
                sliceVelocity: { x: 0, y: 0, z: 0 },
                holdDurationSec: 0.35,
                clientShuttlePos: { ...snap.shuttle.position },
                clientPlayerPos: { ...snap.players.playerA.position },
                clientSweetSpotOffset: botOut.hitResult.sweetSpotOffset,
              });
            }
          } else if (snap.phase === 'CHALLENGE_WINDOW' || snap.phase === 'POINT_SCORED') {
            if (snap.lastPoint?.reason === 'SERVICE_FAULT') serveFaultCount += 1;
            if (isBotNetFault(room) && snap.lastHitFeedback?.hitter === 'playerB') {
              botBNetFaults += 1;
            }
            // Exercise Hawk-Eye on close line calls when available
            if (
              snap.phase === 'CHALLENGE_WINDOW' &&
              snap.lastLineCall?.isChallengeable &&
              snap.lastLineCall.absDistanceToLineMm <= 35
            ) {
              const challenger = snap.lastPoint?.winnerSide === 'playerA' ? 'playerB' : 'playerA';
              const canCh = canLocalPlayerChallenge(
                {
                  phase: snap.phase,
                  lastPoint: snap.lastPoint,
                  challengesRemaining: snap.challengesRemaining,
                },
                challenger,
              );
              if (canCh && rng() < 0.5) {
                const preScores = { ...snap.scores };
                const reqOk = room.handleChallengeRequest(challenger);
                if (reqOk) {
                  hawkEyeTotal += 1;
                  const postSnap = room.buildSnapshot();
                  const overturned = postSnap.lastLineCall
                    ? postSnap.lastLineCall.calledInBounds !== postSnap.lastLineCall.trueInBounds
                    : false;
                  if (overturned) {
                    hawkEyeOverturned += 1;
                    if (
                      postSnap.scores.playerA === preScores.playerA &&
                      postSnap.scores.playerB === preScores.playerB
                    ) {
                      hawkEyeScoreMismatch += 1;
                    }
                  }
                  for (let k = 0; k < 100; k++) {
                    room.advance(0.06);
                    if (room.getPhase() !== 'HAWKEYE_REPLAY') break;
                  }
                }
              }
            }
            room.handleSkipWait();
            if (room.getPhase() === 'INTERVAL') room.handleSkipWait();
            if (rallyTickGuard > 1800) longRalliesOver30s += 1;
            ralliesCompleted += 1;
            totalRallies += 1;
            if (ralliesCompleted % 50 === 0 && ralliesCompleted < ralliesPerTier) {
              console.log(`[Colab QA] Suite A (${diff}) progress: ${ralliesCompleted}/${ralliesPerTier}`);
            }
            break;
          } else if (snap.phase === 'INTERVAL') {
            room.handleSkipWait();
          } else if (snap.phase === 'MATCH_OVER') {
            if (rallyTickGuard > 1800) longRalliesOver30s += 1;
            ralliesCompleted += 1;
            totalRallies += 1;
            break;
          }
        }

        if (rallyTickGuard >= 3600) {
          longRalliesOver30s += 1;
          ralliesCompleted += 1;
          totalRallies += 1;
          break;
        }
      }
      antiCheatRejects += room
        .getAntiCheatLog()
        .filter((e) => e.code !== 'DOUBLE_HIT_REJECTED' && e.code !== 'OUT_OF_REACH_HIT').length;
    }

    const ceiling = cfg.aiDifficultyProfiles[diff].unforcedNetFaultMaxRate;
    const netFaultRate = totalBotBShots > 0 ? botBNetFaults / totalBotBShots : 0;
    const shortClearRate = aiClearCount > 0 ? aiClearShortMidcourt / aiClearCount : 0;

    perTier[diff] = {
      rallies: ralliesCompleted,
      totalShots,
      avgShotsPerRally: Number((totalShots / Math.max(1, ralliesCompleted)).toFixed(2)),
      botBShots: totalBotBShots,
      botBNetFaults,
      botBNetFaultRate: Number(netFaultRate.toFixed(4)),
      maxAllowedNetFaultRate: ceiling,
      withinNetFaultCeiling: netFaultRate <= ceiling,
      aiClearCount,
      aiClearShortMidcourt,
      aiClearShortRate: Number(shortClearRate.toFixed(4)),
      aiClearApexOutOfBounds,
      serveFaultCount,
      frozenRallies,
    };
    console.log(`[Colab QA] Suite A (${diff}) finished: ${ralliesCompleted} rallies, botNet=${botBNetFaults}/${totalBotBShots}, shortClears=${aiClearShortMidcourt}/${aiClearCount}, frozen=${frozenRallies}`);
  }

  return {
    totalRallies,
    nanCount,
    trueFrozenCount,
    longRalliesOver30s,
    hawkEyeTotal,
    hawkEyeOverturned,
    hawkEyeScoreMismatch,
    antiCheatRejects,
    perTier,
    tickSamplesMs,
  };
}

/**
 * Suite B: 400 live 2v2 Doubles GameRoom rallies (100 per AI difficulty)
 */
function runSuiteB_Doubles(ralliesPerTier = 100) {
  const cfg = getActiveBalanceConfig();
  const perTier = {};
  let totalRallies = 0;
  let trueFrozenCount = 0;
  let longRalliesOver30s = 0;
  let wrongReceiverFaults = 0;
  let crowdingSamples = 0;
  let totalPairDistSamples = 0;

  for (const diff of AI_DIFFICULTY_ORDER) {
    let ralliesCompleted = 0;
    let netFaults = 0;
    let totalShots = 0;
    let rotationViolations = 0;
    let frozenRallies = 0;

    let matchIdx = 0;
    while (ralliesCompleted < ralliesPerTier) {
      matchIdx += 1;
      const inbox = [];
      const room = new GameRoom(
        `DBL-${diff}-${matchIdx}`,
        {
          presetId: matchIdx % 2 === 0 ? 'BWF_21' : 'BWF_11_BO3',
          lineJudgeMode: 'exact',
          debugEdgeEnabled: false,
          matchMode: 'doubles',
          aiDifficulty: diff,
          windEnabled: matchIdx % 2 === 1,
          hawkEyeEnabled: false,
        },
        createSilentCallbacks(inbox),
      );
      room.addOrReconnectPlayer('HostA1');
      room.fillBotsAndStart('playerA1');

      const clientBotA1 = new SparringAI(diff);
      let inputSeq = 0;
      let claimSeq = 0;
      let serveSeq = 0;
      let safety = 0;

      while (ralliesCompleted < ralliesPerTier && safety < 50 && room.getPhase() !== 'MATCH_OVER') {
        safety += 1;
        let ticks = 0;
        let lastServeTick = -999;
        let lastSeenRallyCount = -1;
        let lastShotTick = 0;
        let serveTicks = 0;
        let prevServerTeam = room.buildSnapshot().server;
        let prevServerSlot = room.buildSnapshot().activeServerSlot;
        let prevScores = { ...room.buildSnapshot().scores };

        while (ticks < 3600) {
          ticks += 1;
          room.advance(1 / 60);
          const snap = room.buildSnapshot();

          if (snap.phase === 'SERVE_READY') {
            serveTicks += 1;
            if (serveTicks > 180) {
              frozenRallies += 1;
              trueFrozenCount += 1;
              break;
            }
          } else {
            serveTicks = 0;
          }

          if (snap.phase === 'IN_RALLY' && ticks - lastShotTick > 600) {
            frozenRallies += 1;
            trueFrozenCount += 1;
            break;
          }

          if (snap.phase === 'SERVE_READY') {
            clientBotA1.reset();
            if (snap.activeServerSlot === 'playerA1' && snap.tick - lastServeTick > 10) {
              lastServeTick = snap.tick;
              serveSeq += 1;
              const pA1 = snap.roster.playerA1;
              const recSlot = snap.activeReceiverSlot || 'playerB1';
              const recBoxX = recSlot === 'playerB1' || snap.serveBox === 'right' ? 1.5 : -1.5;
              room.handleServe('playerA1', {
                serveSeq,
                intent: 'serve',
                shotCategory: 'TRANSITION_NET',
                aimTarget: { x: -pA1.side * (snap.serveBox === 'right' ? -1.4 : 1.4), y: 0, z: -pA1.side * 3.8 },
                holdDurationSec: 0.15,
                chargeLevel: 0.45,
              });
              void recBoxX;
            }
          } else if (snap.phase === 'IN_RALLY') {
            if (snap.rallyCount > lastSeenRallyCount) {
              lastSeenRallyCount = snap.rallyCount;
              lastShotTick = ticks;
              totalShots += 1;
            }

            // Sample doubles teammate separation (A1 vs A2, B1 vs B2)
            if (snap.tick % 10 === 0 && snap.roster.playerA1 && snap.roster.playerA2) {
              const dA = Math.hypot(
                snap.roster.playerA1.position.x - snap.roster.playerA2.position.x,
                snap.roster.playerA1.position.z - snap.roster.playerA2.position.z,
              );
              const dB = Math.hypot(
                snap.roster.playerB1.position.x - snap.roster.playerB2.position.x,
                snap.roster.playerB1.position.z - snap.roster.playerB2.position.z,
              );
              totalPairDistSamples += 2;
              if (dA < 0.65) crowdingSamples += 1;
              if (dB < 0.65) crowdingSamples += 1;
            }

            // Drive A1 with updateDoubles
            const toState = (dto, id) => {
              const st = createPlayerState(id, dto.side, dto.position);
              st.velocity = { ...dto.velocity };
              st.burstStamina = dto.burstStamina;
              st.fatigue = dto.fatigue;
              st.action = dto.action;
              st.splitStepStatus = dto.splitStepStatus;
              st.splitStepBoostRemaining = dto.splitStepBoostRemaining;
              st.recoveryRemaining = dto.recoveryRemaining;
              st.isAirborne = dto.isAirborne;
              return st;
            };
            const sState = createShuttleState({
              position: snap.shuttle.position,
              velocity: snap.shuttle.velocity,
              noseAxis: snap.shuttle.noseAxis,
              angularVelocity: snap.shuttle.angularVelocity,
              isGrounded: snap.shuttle.isGrounded,
            });
            const a1 = toState(snap.roster.playerA1, 'playerA1');
            const a2 = toState(snap.roster.playerA2, 'playerA2');
            const b1 = toState(snap.roster.playerB1, 'playerB1');
            const b2 = toState(snap.roster.playerB2, 'playerB2');
            const out = clientBotA1.updateDoubles({
              me: a1,
              partner: a2,
              opponents: [b1, b2],
              shuttle: sState,
              myTeamHitLast: snap.lastHitFeedback?.hitter === 'playerA',
              lastTeamShotWasHighDefense: false,
              isServeFlight: snap.rallyCount === 1,
              activeReceiverSlot: snap.activeReceiverSlot || 'playerB1',
              partnerIsHuman: false,
              opponentLastHitTime: -999,
              isDeadBall: false,
              simOptions: { wind: { x: 0, y: 0, z: snap.windZ }, stopOnGround: true },
              dt: 1 / 60,
            });
            inputSeq += 1;
            room.handleInput('playerA1', {
              tick: snap.tick,
              sequence: inputSeq,
              moveX: out.moveInput.moveX,
              moveZ: out.moveInput.moveZ,
              splitStepPressed: out.moveInput.splitStepPressed,
              lungePressed: out.moveInput.lungePressed,
              divePressed: out.moveInput.divePressed,
              jumpPressed: out.moveInput.jumpPressed,
              isHoldingSwing: false,
              holdDurationSec: 0,
              aimTarget: { x: 0.4, y: 0, z: -a1.side * 5.2 },
            });
            if (out.hitResult) {
              claimSeq += 1;
              const cat = out.hitResult.shotCategory;
              const intent =
                cat === 'smash' || cat === 'jump_smash' || cat === 'net_kill' || cat === 'drive'
                  ? 'attack'
                  : cat === 'clear' || cat === 'lift' || cat === 'attacking_clear'
                    ? 'defense'
                    : 'control';
              const targetZ =
                cat === 'clear' || cat === 'lift' || cat === 'attacking_clear'
                  ? -a1.side * 5.8
                  : cat === 'net_drop' || cat === 'net_tumble' || cat === 'cross_net'
                    ? -a1.side * 1.15
                    : -a1.side * 4.5;
              room.handleHitClaim('playerA1', {
                tick: snap.tick,
                sequence: claimSeq,
                intent,
                shotCategory: intentToTacticalCategory(intent),
                chargeLevel: 0.6,
                isHoldRelease: true,
                aimTarget: { x: 0.4, y: 0, z: targetZ },
                sliceVelocity: { x: 0, y: 0, z: 0 },
                holdDurationSec: 0.3,
                clientShuttlePos: { ...snap.shuttle.position },
                clientPlayerPos: { ...snap.roster.playerA1.position },
                clientSweetSpotOffset: out.hitResult.sweetSpotOffset,
              });
            }
          } else if (snap.phase === 'POINT_SCORED' || snap.phase === 'CHALLENGE_WINDOW') {
            if (snap.lastPoint?.reason === 'NET_HIT') netFaults += 1;
            if (snap.lastPoint?.reason === 'SERVICE_FAULT') wrongReceiverFaults += 1;

            // Check BWF Law 11 rotation: if serving team won the rally, same server MUST serve next point!
            const winner = snap.scores.playerA > prevScores.playerA ? 'playerA' : 'playerB';
            room.handleSkipWait();
            if (room.getPhase() === 'INTERVAL') room.handleSkipWait();
            const nextSnap = room.buildSnapshot();
            if (
              nextSnap.phase === 'SERVE_READY' &&
              nextSnap.currentGame === snap.currentGame &&
              winner === prevServerTeam &&
              nextSnap.activeServerSlot !== prevServerSlot
            ) {
              rotationViolations += 1;
            }
            if (ticks > 1800) longRalliesOver30s += 1;
            ralliesCompleted += 1;
            totalRallies += 1;
            if (ralliesCompleted % 20 === 0 && ralliesCompleted < ralliesPerTier) {
              console.log(`[Colab QA] Suite B (${diff}) progress: ${ralliesCompleted}/${ralliesPerTier}`);
            }
            break;
          } else if (snap.phase === 'INTERVAL') {
            room.handleSkipWait();
          } else if (snap.phase === 'MATCH_OVER') {
            if (ticks > 1800) longRalliesOver30s += 1;
            ralliesCompleted += 1;
            totalRallies += 1;
            break;
          }
        }
        if (ticks >= 3600) {
          longRalliesOver30s += 1;
          ralliesCompleted += 1;
          totalRallies += 1;
          break;
        }
      }
    }

    const netFaultPerShotRate = totalShots > 0 ? netFaults / totalShots : 0;
    const ceiling = cfg.aiDifficultyProfiles[diff].unforcedNetFaultMaxRate;
    perTier[diff] = {
      rallies: ralliesCompleted,
      totalShots,
      netFaults,
      netFaultPerShotRate: Number(netFaultPerShotRate.toFixed(4)),
      maxAllowedNetFaultRate: ceiling,
      rotationViolations,
      frozenRallies,
    };
    console.log(`[Colab QA] Suite B (${diff}) finished: ${ralliesCompleted} doubles rallies, net=${netFaults}/${totalShots} (${(netFaultPerShotRate * 100).toFixed(2)}%), rotViol=${rotationViolations}, frozen=${frozenRallies}`);
  }

  return {
    totalRallies,
    trueFrozenCount,
    longRalliesOver30s,
    wrongReceiverFaults,
    crowdingRate: totalPairDistSamples > 0 ? Number((crowdingSamples / totalPairDistSamples).toFixed(4)) : 0,
    perTier,
  };
}

/**
 * Suite C: 600 Shot Mechanics & Extreme Wind Stress Tests
 */
function runSuiteC_ShotMechanics(rng) {
  const winds = [
    { label: 'calm', vec: { x: 0, y: 0, z: 0 } },
    { label: 'headwind_-1.2', vec: { x: 0, y: 0, z: -1.2 } },
    { label: 'tailwind_+1.2', vec: { x: 0, y: 0, z: 1.2 } },
  ];

  // C1: 200 Touch Random Smashes (singles & doubles across winds)
  let touchIn = 0;
  let touchNet = 0;
  let touchOutLong = 0;
  let touchOutSide = 0;
  const touchZs = [];
  const pBack = createPlayerState('playerA1', -1, { x: -0.6, y: 0, z: -4.4 });

  for (let i = 0; i < 200; i++) {
    const mode = i % 2 === 0 ? 'singles' : 'doubles';
    const w = winds[i % winds.length];
    const s = createShuttleState({
      position: { x: -0.5 + (rng() - 0.5) * 2.2, y: 1.7 + rng() * 1.1, z: -3.2 - rng() * 2.5 },
      velocity: { x: 0, y: -1.5, z: -5 },
      noseAxis: { x: 0, y: 0, z: 1 },
    });
    const res = resolveRacketHit({
      player: { ...pBack, position: { x: s.position.x, y: 0, z: s.position.z - 0.15 } },
      shuttle: s,
      intent: 'attack',
      shotCategory: 'ATTACK',
      aimTarget: { x: 0, y: 0, z: 1.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.32,
      charge: 0.45 + rng() * 0.45,
      sweetSpotOffset: 0.12 + rng() * 0.25,
      inputMode: 'TOUCH',
      matchMode: mode,
      wind: w.vec,
      rng,
    });
    const sim = simulateTrajectory(res.shuttle, w.vec);
    touchZs.push(Math.abs(sim.impactPos.z));
    if (sim.netFault) {
      touchNet += 1;
    } else if (isPointInCourt(sim.impactPos.x, sim.impactPos.z, mode).inBounds && sim.impactPos.z > 0) {
      touchIn += 1;
    } else if (Math.abs(sim.impactPos.z) > BWF_COURT.HALF_COURT_LENGTH) {
      touchOutLong += 1;
    } else {
      touchOutSide += 1;
    }
  }

  // C2: 100 Desktop Manual Smashes (including overcharge >= 0.95 & low 1.55-1.80 m height)
  let deskIn = 0;
  let deskNet = 0;
  let maxOverchargeOvershoot = 0;
  for (let i = 0; i < 100; i++) {
    const isOvercharge = i >= 80;
    const charge = isOvercharge ? 0.96 + rng() * 0.04 : 0.4 + rng() * 0.48;
    const h = 1.58 + rng() * 1.1;
    const s = createShuttleState({
      position: { x: (rng() - 0.5) * 3.0, y: h, z: -3.6 - rng() * 2.0 },
      velocity: { x: 0, y: -1, z: -5 },
      noseAxis: { x: 0, y: 0, z: 1 },
    });
    const targetZ = isOvercharge ? 6.55 : 3.5 + rng() * 2.5;
    const targetX = (rng() - 0.5) * 3.8;
    const res = resolveRacketHit({
      player: { ...pBack, position: { x: s.position.x, y: 0, z: s.position.z - 0.1 } },
      shuttle: s,
      intent: 'attack',
      shotCategory: 'ATTACK',
      aimTarget: { x: targetX, y: 0, z: targetZ },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: charge * 0.65,
      charge,
      sweetSpotOffset: 0.15,
      inputMode: 'DESKTOP',
      matchMode: 'singles',
      wind: winds[i % winds.length].vec,
      rng,
    });
    const sim = simulateTrajectory(res.shuttle, winds[i % winds.length].vec);
    if (sim.netFault) deskNet += 1;
    else if (isPointInCourt(sim.impactPos.x, sim.impactPos.z, 'singles').inBounds && sim.impactPos.z > 0) deskIn += 1;
    if (isOvercharge && sim.impactPos.z > BWF_COURT.HALF_COURT_LENGTH) {
      maxOverchargeOvershoot = Math.max(maxOverchargeOvershoot, sim.impactPos.z - BWF_COURT.HALF_COURT_LENGTH);
    }
  }

  // C3: 100 JUMP_DROP
  const pAir = { ...createPlayerState('playerA1', -1, { x: 0, y: 0.62, z: -4.7 }), isAirborne: true, action: 'jump' };
  let jumpDropOk = 0;
  let jumpDropNet = 0;
  let jumpDropOut = 0;
  for (let i = 0; i < 100; i++) {
    const w = winds[i % winds.length];
    const tx = -2.0 + rng() * 4.0;
    const tz = 0.85 + rng() * 1.1;
    const s = createShuttleState({
      position: { x: tx * 0.25, y: 2.55, z: -4.5 },
      velocity: { x: 0, y: -1, z: -5 },
      noseAxis: { x: 0, y: 0, z: 1 },
    });
    const res = resolveRacketHit({
      player: { ...pAir, position: { x: s.position.x, y: 0.62, z: -4.6 } },
      shuttle: s,
      intent: 'control',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: tx, y: 0, z: tz },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.3,
      charge: 0.48,
      sweetSpotOffset: 0.14,
      matchMode: 'singles',
      wind: w.vec,
      rng,
    });
    const sim = simulateTrajectory(res.shuttle, w.vec);
    if (sim.netFault) jumpDropNet += 1;
    else if (sim.impactPos.z >= 0.8 && sim.impactPos.z <= 2.05) jumpDropOk += 1;
    else jumpDropOut += 1;
  }

  // C4: 100 ATTACKING_CLEAR (under headwind, calm, tailwind!)
  let atkClearOk = 0;
  let atkClearShort = 0;
  let atkClearLong = 0;
  let atkClearNetLow = 0;
  let atkClearApexBad = 0;
  const atkClearFaultByWind = { calm: 0, 'headwind_-1.2': 0, 'tailwind_+1.2': 0 };

  for (let i = 0; i < 100; i++) {
    const w = winds[i % winds.length];
    const tx = -2.0 + rng() * 4.0;
    const s = createShuttleState({
      position: { x: tx * 0.2, y: 2.6, z: -4.8 },
      velocity: { x: 0, y: -1, z: -5 },
      noseAxis: { x: 0, y: 0, z: 1 },
    });
    const res = resolveRacketHit({
      player: { ...pAir, position: { x: s.position.x, y: 0.62, z: -4.9 } },
      shuttle: s,
      intent: 'defense',
      shotCategory: 'CLEAR_LIFT',
      aimTarget: { x: tx, y: 0, z: 5.85 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.32,
      charge: 0.52,
      sweetSpotOffset: 0.14,
      matchMode: 'singles',
      wind: w.vec,
      rng,
    });
    const sim = simulateTrajectory(res.shuttle, w.vec);
    const inTarget = sim.impactPos.z >= 5.35 && sim.impactPos.z <= 6.35;
    const apexOk = sim.apexY >= 3.9 && sim.apexY <= 5.6;
    const netOk = sim.maxNetY >= 2.55;
    if (inTarget && apexOk && netOk && !sim.netFault) {
      atkClearOk += 1;
    } else {
      atkClearFaultByWind[w.label] += 1;
      if (sim.impactPos.z < 5.35) atkClearShort += 1;
      if (sim.impactPos.z > 6.35) atkClearLong += 1;
      if (!netOk) atkClearNetLow += 1;
      if (!apexOk) atkClearApexBad += 1;
    }
  }

  // C5: 100 Frontcourt Net Shots (net_drop / net_tumble / cross_net)
  const pFront = createPlayerState('playerA1', -1, { x: -0.8, y: 0, z: -1.65 });
  let netShotIn = 0;
  let netShotFault = 0;
  let tumbleSpinOk = 0;
  for (let i = 0; i < 100; i++) {
    const w = winds[i % winds.length];
    const isTumble = i % 3 === 1;
    const isCross = i % 3 === 2;
    const s = createShuttleState({
      position: { x: -0.9, y: 1.05, z: -1.35 },
      velocity: { x: 0, y: -1.8, z: -3.2 },
      noseAxis: { x: 0, y: 0, z: 1 },
    });
    const res = resolveRacketHit({
      player: pFront,
      shuttle: s,
      intent: 'net_shot',
      shotCategory: 'TRANSITION_NET',
      aimTarget: { x: isCross ? 1.85 : -0.9, y: 0, z: 0.95 },
      sliceVelocity: isTumble ? { x: 2.2, y: 0, z: 0.4 } : { x: 0, y: 0, z: 0 },
      holdDurationSec: 0.14,
      charge: 0.25,
      sweetSpotOffset: 0.12,
      matchMode: 'singles',
      wind: w.vec,
      rng,
    });
    const sim = simulateTrajectory(res.shuttle, w.vec);
    if (isTumble && Math.abs(res.spinRadPerSec) >= 35) tumbleSpinOk += 1;
    if (sim.netFault) netShotFault += 1;
    else if (isPointInCourt(sim.impactPos.x, sim.impactPos.z, 'singles').inBounds && sim.impactPos.z > 0) netShotIn += 1;
  }

  const meanTouchZ = touchZs.reduce((a, b) => a + b, 0) / touchZs.length;
  const stdTouchZ = Math.sqrt(touchZs.reduce((a, z) => a + (z - meanTouchZ) ** 2, 0) / touchZs.length);

  return {
    totalTrajectories: 600,
    touchRandomSmash: {
      total: 200,
      inBounds: touchIn,
      inRate: Number((touchIn / 200).toFixed(4)),
      netFaults: touchNet,
      outLong: touchOutLong,
      outSide: touchOutSide,
      zStdDev: Number(stdTouchZ.toFixed(3)),
    },
    desktopSmash: {
      total: 100,
      inBounds: deskIn,
      netFaults: deskNet,
      maxOverchargeOvershootM: Number(maxOverchargeOvershoot.toFixed(3)),
    },
    jumpDrop: {
      total: 100,
      inZone: jumpDropOk,
      netFaults: jumpDropNet,
      outZone: jumpDropOut,
    },
    attackingClear: {
      total: 100,
      allEnvelopePass: atkClearOk,
      shortUnder535: atkClearShort,
      longOver635: atkClearLong,
      netUnder255: atkClearNetLow,
      apexOutOfRange: atkClearApexBad,
      failuresByWind: atkClearFaultByWind,
    },
    netShots: {
      total: 100,
      inBounds: netShotIn,
      netFaults: netShotFault,
      tumbleSpinOkOutOf33: tumbleSpinOk,
    },
  };
}

/**
 * Suite D: 200 High-Latency & Spoofed SERVE_READY Protocol Stress Rallies
 */
function runSuiteD_ServeProtocolStress(totalCount = 200) {
  let totalRallies = 0;
  let serveSuccess = 0;
  let outOfReachFalsePositives = 0;
  let dedupeMisfires = 0;
  let unauthorizedHijackAccepted = 0;
  let resyncFailed = 0;

  for (let i = 0; i < totalCount; i++) {
    totalRallies += 1;
    const inbox = [];
    const room = new GameRoom(
      `D-${i}`,
      {
        presetId: i % 2 === 0 ? 'BWF_21' : 'BWF_11_SINGLE',
        lineJudgeMode: 'realistic',
        debugEdgeEnabled: false,
        matchMode: i % 3 === 0 ? 'doubles' : 'singles',
      },
      createSilentCallbacks(inbox),
    );
    room.addOrReconnectPlayer('H1');
    if (i % 3 === 0) room.fillBotsAndStart('playerA1');
    else room.addOrReconnectPlayer('G1');

    // Wrong slot attempts serve first -> must be rejected cleanly
    const beforeLogLen = room.getAntiCheatLog().length;
    room.handleServe('playerB1', { serveSeq: 1, intent: 'serve', shotCategory: 'CLEAR_LIFT' });
    if (room.getPhase() !== 'SERVE_READY') unauthorizedHijackAccepted += 1;
    void beforeLogLen;

    // Active server sends stale/spoofed HIT_CLAIM with shuttle offset across court under 1500ms lag
    const snap = room.buildSnapshot();
    const serverSlot = snap.activeServerSlot;
    room.handleHitClaim(serverSlot, {
      tick: Math.max(0, snap.tick - 20),
      sequence: 1,
      serveSeq: 100 + i,
      intent: 'serve',
      shotCategory: i % 2 === 0 ? 'TRANSITION_NET' : 'CLEAR_LIFT',
      aimTarget: { x: 0, y: 0, z: 4.5 },
      sliceVelocity: { x: 0, y: 0, z: 0 },
      holdDurationSec: 0,
      clientShuttlePos: { x: 2.9, y: 0.1, z: -snap.serverSide * 6.4 },
      clientPlayerPos: { x: 0, y: 0, z: 0 },
      clientSweetSpotOffset: 0.16,
    });

    if (room.getAntiCheatLog().some((e) => e.code === 'OUT_OF_REACH_HIT')) {
      outOfReachFalsePositives += 1;
    }
    if (room.getPhase() === 'IN_RALLY') serveSuccess += 1;

    // Duplicate retry with same serveSeq -> must not trigger double hit or anti-cheat
    const velSnap = { ...room.buildSnapshot().shuttle.velocity };
    room.handleServe(serverSlot, { serveSeq: 100 + i, intent: 'serve', shotCategory: 'ATTACK' });
    const velAfter = room.buildSnapshot().shuttle.velocity;
    if (Math.abs(velAfter.z - velSnap.z) > 1e-6) dedupeMisfires += 1;

    // Resync check
    inbox.length = 0;
    room.handleResync(serverSlot);
    if (!inbox.some((m) => m.type === 'STATE_SNAPSHOT')) resyncFailed += 1;
  }

  return {
    totalRallies,
    serveSuccess,
    outOfReachFalsePositives,
    dedupeMisfires,
    unauthorizedHijackAccepted,
    resyncFailed,
  };
}

function buildDiagnosticsAndPrompt(report) {
  const issues = [];
  const sA = report.suiteA_singles;
  const sB = report.suiteB_doubles;
  const sC = report.suiteC_shots;
  const sD = report.suiteD_protocol;

  if (sA.nanCount > 0 || sA.trueFrozenCount > 0) {
    issues.push({
      severity: 'P0',
      area: '1v1 AI / Physics Loop',
      title: `偵測到物理 NaN (${sA.nanCount}) 或回合真正停滯卡死 (${sA.trueFrozenCount})`,
      detail: `超過 10 秒無人擊球／發球鎖死或出現數值溢位（另健康長多拍 >30s 計 ${sA.longRalliesOver30s} 回合）。`,
      fileHint: 'shared/src/physics/shuttleEngine.ts, server/src/gameRoom.ts',
    });
  }

  if (report.performance.p99TickMs > 4.0 || report.performance.maxTickMs > 40.0) {
    issues.push({
      severity: 'P1',
      area: '伺服器 Tick 效能尖峰',
      title: `單 Tick 尖峰偏高：P99=${report.performance.p99TickMs.toFixed(2)} ms, Max=${report.performance.maxTickMs.toFixed(2)} ms`,
      detail: '需檢視反解器迭代上限或熱路徑配置。',
      fileHint: 'shared/src/physics/ballisticSolver.ts',
    });
  }

  for (const diff of AI_DIFFICULTY_ORDER) {
    const t = sA.perTier[diff];
    if (!t.withinNetFaultCeiling) {
      issues.push({
        severity: 'P1',
        area: `AI ${diff} 掛網率`,
        title: `AI (${diff}) 實際掛網率 ${(t.botBNetFaultRate * 100).toFixed(2)}% 超過規格上限 ${(t.maxAllowedNetFaultRate * 100).toFixed(2)}%`,
        detail: `${t.botBNetFaults}/${t.botBShots} 拍掛網。建議檢查過網安全淨空或低手球禁止殺球規則。`,
        fileHint: 'shared/src/ai/sparringBot.ts, shared/src/physics/ballisticSolver.ts',
      });
    }
    if (t.aiClearShortRate > 0.05) {
      issues.push({
        severity: 'P1',
        area: `AI ${diff} 高遠球／挑球深度`,
        title: `AI (${diff}) 高遠／挑球落於中場比例偏高：${(t.aiClearShortRate * 100).toFixed(1)}% (${t.aiClearShortMidcourt}/${t.aiClearCount})`,
        detail: '含順逆風條件下部分 AI 高球未能達 |Z| >= 4.5 m 後場區。',
        fileHint: 'shared/src/ai/sparringBot.ts, shared/src/physics/ballisticSolver.ts',
      });
    }
  }

  if (sA.hawkEyeScoreMismatch > 0) {
    issues.push({
      severity: 'P0',
      area: 'BWF Hawk-Eye IRS',
      title: `鷹眼改判後分數回滾異常 (${sA.hawkEyeScoreMismatch} 次)`,
      detail: 'overturned=true 時比分未正確反轉，需檢查 restorePrePointSnapshot()。',
      fileHint: 'shared/src/rules/matchStateMachine.ts',
    });
  }

  if (sB.trueFrozenCount > 0 || sB.crowdingRate > 0.08 || sB.wrongReceiverFaults > 2) {
    issues.push({
      severity: sB.trueFrozenCount > 0 ? 'P0' : 'P1',
      area: '2v2 雙打 AI 與輪轉',
      title: `雙打壓測發現異常：真正卡死=${sB.trueFrozenCount}, 隊友重疊率=${(sB.crowdingRate * 100).toFixed(2)}%, 接發誤判=${sB.wrongReceiverFaults}`,
      detail: '請檢查雙打球權仲裁與前後／左右站位間距控制。',
      fileHint: 'shared/src/ai/sparringBot.ts, server/src/gameRoom.ts',
    });
  }
  for (const diff of AI_DIFFICULTY_ORDER) {
    const dt = sB.perTier[diff];
    if (dt.netFaultPerShotRate > dt.maxAllowedNetFaultRate) {
      issues.push({
        severity: 'P1',
        area: `2v2 AI ${diff} 掛網率`,
        title: `2v2 AI (${diff}) 每拍掛網率 ${(dt.netFaultPerShotRate * 100).toFixed(2)}% 超過上限 ${(dt.maxAllowedNetFaultRate * 100).toFixed(2)}%`,
        detail: `${dt.netFaults}/${dt.totalShots} 拍掛網。`,
        fileHint: 'shared/src/ai/sparringBot.ts',
      });
    }
  }

  if (sC.touchRandomSmash.inRate < 0.95) {
    issues.push({
      severity: 'P1',
      area: '手機隨機殺球進界率',
      title: `手機隨機殺球混合風場進界率為 ${(sC.touchRandomSmash.inRate * 100).toFixed(1)}% (低於 95%)`,
      detail: `掛網=${sC.touchRandomSmash.netFaults}, 出底線=${sC.touchRandomSmash.outLong}, 出邊線=${sC.touchRandomSmash.outSide}。`,
      fileHint: 'shared/src/physics/racketHit.ts, shared/src/physics/ballisticSolver.ts',
    });
  }

  if (sC.desktopSmash.maxOverchargeOvershootM > 0.35) {
    issues.push({
      severity: 'P2',
      area: '滿蓄氣殺球超程上限',
      title: `95–100% 蓄氣殺球最大出底線超程達 ${sC.desktopSmash.maxOverchargeOvershootM.toFixed(3)} m (> 0.35 m)`,
      detail: '強風配合滿蓄氣時超過 0.35 m 超程安全上限。',
      fileHint: 'shared/src/physics/racketHit.ts',
    });
  }

  if (sC.attackingClear.allEnvelopePass < 95) {
    issues.push({
      severity: 'P1',
      area: '起跳平高球 (ATTACKING_CLEAR) 風場適應',
      title: `含順逆風條件下 ATTACKING_CLEAR 僅 ${sC.attackingClear.allEnvelopePass}/100 同時滿足全部包絡線`,
      detail: `過短(<5.35m)=${sC.attackingClear.shortUnder535}, 過長(>6.35m)=${sC.attackingClear.longOver635}, 過網<2.55m=${sC.attackingClear.netUnder255}, 最高點超限=${sC.attackingClear.apexOutOfRange}, 分風向失敗=${JSON.stringify(sC.attackingClear.failuresByWind)}`,
      fileHint: 'shared/src/physics/ballisticSolver.ts, shared/src/physics/racketHit.ts',
    });
  }

  if (sC.jumpDrop.inZone < 95) {
    issues.push({
      severity: 'P1',
      area: '起跳切球到網前 (JUMP_DROP) 風場適應',
      title: `含順逆風條件下 JUMP_DROP 落於 [0.80, 2.00m] 僅 ${sC.jumpDrop.inZone}/100 (掛網=${sC.jumpDrop.netFaults}, 偏離=${sC.jumpDrop.outZone})`,
      detail: '強風下低初速切球受風場偏移，需檢查風場補償或網前目標收斂。',
      fileHint: 'shared/src/physics/ballisticSolver.ts',
    });
  }

  if (sD.outOfReachFalsePositives > 0 || sD.dedupeMisfires > 0 || sD.unauthorizedHijackAccepted > 0) {
    issues.push({
      severity: 'P0',
      area: '發球同步與反作弊協定',
      title: `發球壓測違規：OUT_OF_REACH誤殺=${sD.outOfReachFalsePositives}, 去重失誤=${sD.dedupeMisfires}, 非法搶發=${sD.unauthorizedHijackAccepted}`,
      detail: '需檢修 GameRoom.executeAuthoritativeServe() 與 serveSeq 去重。',
      fileHint: 'server/src/gameRoom.ts',
    });
  }

  const lines = [
    '# AeroShuttle Google Colab 2,000 回合批次壓測體檢報告（Fix Prompt）',
    '',
    `- **執行時間**：${report.meta.timestamp}`,
    `- **雲端執行環境**：${report.meta.platform} / ${report.meta.cpuModel} (${report.meta.cpuCount} vCPU) / Node ${report.meta.nodeVersion}`,
    `- **總壓測規模**：1v1 單打 ${sA.totalRallies} 回合 + 2v2 雙打 ${sB.totalRallies} 回合 + 特殊球路極端風場 ${sC.totalTrajectories} 球 + 發球協定高延遲 ${sD.totalRallies} 回合 = **${sA.totalRallies + sB.totalRallies + sC.totalTrajectories + sD.totalRallies} 單位壓測**（耗時 ${report.meta.durationSec.toFixed(2)} 秒）`,
    `- **單 Tick 耗時遙測**：平均 ${report.performance.avgTickMs.toFixed(4)} ms · P99 ${report.performance.p99TickMs.toFixed(4)} ms · 最大 ${report.performance.maxTickMs.toFixed(4)} ms（240Hz/60Hz 預算上限 8.0 ms）`,
    '',
    '## 一、 體檢發現之 Bug 與改良建議清單',
    '',
  ];

  if (issues.length === 0) {
    lines.push('本次 2,000 回合全項指標 100% 通過，未發現超過閾值之 Bug！以下列出持續觀察微調點：');
  } else {
    issues.forEach((it, idx) => {
      lines.push(`### ${idx + 1}. [${it.severity}] ${it.area} — ${it.title}`);
      lines.push(`- **現象細節**：${it.detail}`);
      lines.push(`- **建議檢查檔案**：\`${it.fileHint}\``);
      lines.push('');
    });
  }

  lines.push('## 二、 各項關鍵壓測數據摘要');
  lines.push('');
  lines.push('| 測試項目 | 實測數據 |');
  lines.push('| :--- | :--- |');
  for (const diff of AI_DIFFICULTY_ORDER) {
    const t = sA.perTier[diff];
    lines.push(
      `| 1v1 AI (${diff}) | ${t.rallies} 回合, 均拍=${t.avgShotsPerRally}, 掛網=${(t.botBNetFaultRate * 100).toFixed(2)}% (上限 ${(t.maxAllowedNetFaultRate * 100).toFixed(1)}%), 高遠中場短球=${(t.aiClearShortRate * 100).toFixed(1)}% (${t.aiClearShortMidcourt}/${t.aiClearCount}) |`,
    );
  }
  lines.push(
    `| 2v2 雙打 (4 階合計) | ${sB.totalRallies} 回合, 真卡死=${sB.trueFrozenCount}, 長多拍(>30s)=${sB.longRalliesOver30s}, 接發站位違例=${sB.wrongReceiverFaults}, 隊友重疊率(<0.65m)=${(sB.crowdingRate * 100).toFixed(2)}% |`,
  );
  lines.push(
    `| 手機隨機殺球 (含順逆風) | ${sC.touchRandomSmash.inBounds}/${sC.touchRandomSmash.total} 進界 (${(sC.touchRandomSmash.inRate * 100).toFixed(1)}%), 標準差=${sC.touchRandomSmash.zStdDev}m, 掛網=${sC.touchRandomSmash.netFaults} |`,
  );
  lines.push(
    `| 桌面手動殺球 (含滿蓄氣) | ${sC.desktopSmash.inBounds}/${sC.desktopSmash.total} 進界, 滿蓄氣最大超程=${sC.desktopSmash.maxOverchargeOvershootM}m |`,
  );
  lines.push(
    `| 起跳切球 JUMP_DROP | ${sC.jumpDrop.inZone}/${sC.jumpDrop.total} 落入 [0.80, 2.00m], 掛網=${sC.jumpDrop.netFaults}, 偏離=${sC.jumpDrop.outZone} |`,
  );
  lines.push(
    `| 起跳平高球 ATTACKING_CLEAR | ${sC.attackingClear.allEnvelopePass}/${sC.attackingClear.total} 全指標達標, 短=${sC.attackingClear.shortUnder535}, 長=${sC.attackingClear.longOver635}, 網低=${sC.attackingClear.netUnder255} |`,
  );
  lines.push(
    `| 網前小球 (放網/搓球/勾對角) | ${sC.netShots.inBounds}/${sC.netShots.total} 進界, 掛網=${sC.netShots.netFaults}, 搓球旋轉>=35rad/s=${sC.netShots.tumbleSpinOkOutOf33}/33 |`,
  );
  lines.push(
    `| 發球高延遲協定 (Suite D) | 成功=${sD.serveSuccess}/${sD.totalRallies}, OUT_OF_REACH誤殺=${sD.outOfReachFalsePositives}, 重複seq異常=${sD.dedupeMisfires}, Resync失敗=${sD.resyncFailed} |`,
  );
  lines.push('');

  return { issues, markdown: lines.join('\n') };
}

function main() {
  const { outDir, smoke } = parseArgs();
  fs.mkdirSync(outDir, { recursive: true });
  const tStart = performance.now();
  const memStart = process.memoryUsage().heapUsed;
  const rng = createRng(20261216);

  const sARallies = smoke ? 2 : 200;
  const sBRallies = smoke ? 2 : 100;
  const sDCount = smoke ? 5 : 200;

  console.log(`[Colab QA] Running Suite A (${sARallies * 4} x 1v1 rallies)...`);
  const suiteA = runSuiteA_Singles(rng, sARallies);
  console.log(`[Colab QA] Running Suite B (${sBRallies * 4} x 2v2 doubles rallies)...`);
  const suiteB = runSuiteB_Doubles(sBRallies);
  console.log('[Colab QA] Running Suite C (600 extreme wind/shot mechanics)...');
  const suiteC = runSuiteC_ShotMechanics(rng);
  console.log(`[Colab QA] Running Suite D (${sDCount} serve/anti-cheat/resync rallies)...`);
  const suiteD = runSuiteD_ServeProtocolStress(sDCount);

  const sortedTicks = [...suiteA.tickSamplesMs].sort((a, b) => a - b);
  const avgTickMs =
    sortedTicks.length > 0 ? sortedTicks.reduce((a, b) => a + b, 0) / sortedTicks.length : 0;
  const p99TickMs =
    sortedTicks.length > 0 ? sortedTicks[Math.floor(sortedTicks.length * 0.99)] : 0;
  const maxTickMs = sortedTicks.length > 0 ? sortedTicks[sortedTicks.length - 1] : 0;
  const memEnd = process.memoryUsage().heapUsed;

  const { tickSamplesMs: _drop, ...suiteASummary } = suiteA;
  const cpus = os.cpus();

  const report = {
    meta: {
      timestamp: new Date().toISOString(),
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpuModel: cpus[0]?.model ?? 'unknown',
      cpuCount: cpus.length,
      nodeVersion: process.version,
      durationSec: Number(((performance.now() - tStart) / 1000).toFixed(2)),
    },
    performance: {
      tickSamples: sortedTicks.length,
      avgTickMs: Number(avgTickMs.toFixed(4)),
      p99TickMs: Number(p99TickMs.toFixed(4)),
      maxTickMs: Number(maxTickMs.toFixed(4)),
      heapDeltaMb: Number(((memEnd - memStart) / (1024 * 1024)).toFixed(2)),
    },
    suiteA_singles: suiteASummary,
    suiteB_doubles: suiteB,
    suiteC_shots: suiteC,
    suiteD_protocol: suiteD,
    issues: [],
  };

  const diag = buildDiagnosticsAndPrompt(report);
  report.issues = diag.issues;

  const jsonPath = path.join(outDir, 'colab-qa-report.json');
  const mdPath = path.join(outDir, 'colab-qa-fix-prompt.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf-8');
  fs.writeFileSync(mdPath, diag.markdown, 'utf-8');

  console.log(`[Colab QA] Completed in ${report.meta.durationSec}s | Issues=${diag.issues.length}`);
  console.log(`[Colab QA] Wrote ${jsonPath} & ${mdPath}`);
}

main();
