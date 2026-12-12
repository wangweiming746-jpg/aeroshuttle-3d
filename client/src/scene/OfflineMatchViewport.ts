import {
  BWF_COURT,
  slotToTeam,
  type AIDifficulty,
  type FootworkAssistMode,
  type LineJudgeMode,
  type MatchMode,
  type PlayerSlotId,
  type RulePresetId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { SpatialAudioEngine } from '../audio/spatialAudio.js';
import { InputManager } from '../input/inputManager.js';
import type { TouchInputController } from '../input/TouchInputController.js';
import { OfflineMatchController, type MatchHUDState } from '../match/offlineMatchController.js';
import { triggerHaptic } from '../platform/NativeBridge.js';
import type { CameraMode } from '../sandbox/launcherConfig.js';
import { CameraRig, type SmartCameraTelemetry } from './cameraRig.js';
import { buildBwfArena, type ArenaObjects } from './courtBuilder.js';
import { FootworkAssistVisuals } from './footworkAssistVisuals.js';
import {
  GRAPHICS_QUALITY_PRESETS,
  applyGraphicsQualityToRenderer,
  loadGraphicsQuality,
  saveGraphicsQuality,
  type GraphicsQualityTier,
} from './GraphicsQualityManager.js';
import { HawkEyeReplayVisuals } from './hawkEyeReplay.js';
import { ImpactVfxPool, disposeObject3D } from './objectPool.js';
import { createPlayerAvatar, type PlayerAvatar } from './playerAvatar.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';
import { TrailRenderer } from './trailRenderer.js';
import { PerfTracker, type PerfMetrics } from '../utils/perfTracker.js';

export interface OfflineViewportCallbacks {
  onHUDUpdate: (
    hud: MatchHUDState,
    fps: number,
    camTelemetry?: SmartCameraTelemetry,
    perf?: PerfMetrics,
  ) => void;
}

const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();

export class OfflineMatchViewport {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly arena: ArenaObjects;
  private readonly shuttleMesh: THREE.Group;
  private readonly trailRenderer: TrailRenderer;
  private readonly assistVisuals: FootworkAssistVisuals;
  private readonly hawkEyeVisuals: HawkEyeReplayVisuals;
  private readonly vfxPool: ImpactVfxPool;
  private readonly perfTracker = new PerfTracker();
  private readonly avatars: Record<PlayerSlotId, PlayerAvatar>;
  private readonly aimReticle: THREE.Group;
  private readonly shuttleDropRing: THREE.Mesh;
  private shuttleVisualScale = 1.5;

  private readonly inputManager: InputManager;
  private readonly spatialAudio = new SpatialAudioEngine();
  private qualityTier: GraphicsQualityTier;
  public readonly match: OfflineMatchController;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndcVec = new THREE.Vector2();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly rayHitPoint = new THREE.Vector3();

  private rafId = 0;
  private lastFrameMs = 0;
  private lastHudMs = 0;
  private fpsFrames = 0;
  private fpsWindowStartMs = 0;
  private currentFps = 60;
  private readonly resizeObserver: ResizeObserver;
  private readonly callbacks: OfflineViewportCallbacks;

  constructor(
    container: HTMLElement,
    callbacks: OfflineViewportCallbacks,
    initialMatchMode: MatchMode = 'singles',
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.match = new OfflineMatchController('normal', 'BWF_21', 'realistic', initialMatchMode);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.qualityTier = loadGraphicsQuality();
    const initialPreset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];

    this.renderer = new THREE.WebGLRenderer({
      antialias: initialPreset.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.inputManager = new InputManager(this.renderer.domElement);
    container.addEventListener('pointerdown', this.unlockAudio);
    window.addEventListener('keydown', this.unlockAudio);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1119);
    this.scene.fog = new THREE.Fog(0x0b1119, 22, 48);

    this.cameraRig = new CameraRig(this.renderer.domElement, width / height);
    this.arena = buildBwfArena(this.scene);
    applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, this.qualityTier);
    this.arena.updateLauncherRig({
      speed: 65,
      elevationDeg: 45,
      azimuthDeg: 0,
      launchHeight: 0.05,
      launchX: -4.2,
      launchZ: -7.5,
      spinRadPerSec: 0,
      windX: 0,
      windZ: 0,
      flipStartReversed: false,
      enableSkirtCompression: false,
    });

    this.shuttleMesh = createShuttlecockGroup({ ghost: false });
    this.shuttleMesh.scale.setScalar(this.shuttleVisualScale);
    this.scene.add(this.shuttleMesh);
    this.trailRenderer = new TrailRenderer(this.scene);
    this.assistVisuals = new FootworkAssistVisuals(this.scene);
    this.hawkEyeVisuals = new HawkEyeReplayVisuals(this.scene);
    this.vfxPool = new ImpactVfxPool(this.scene);

    this.avatars = {
      playerA1: createPlayerAvatar({
        jerseyColor: 0x2563eb,
        shortsColor: 0x0f172a,
        accentColor: 0x60a5fa,
        roleTag: '你 A1',
      }),
      playerA2: createPlayerAvatar({
        jerseyColor: 0x0284c7,
        shortsColor: 0x0f172a,
        accentColor: 0x38bdf8,
        roleTag: 'AI隊友 A2',
      }),
      playerB1: createPlayerAvatar({
        jerseyColor: 0xdc2626,
        shortsColor: 0x1e293b,
        accentColor: 0xf87171,
        roleTag: '對手 B1',
      }),
      playerB2: createPlayerAvatar({
        jerseyColor: 0xea580c,
        shortsColor: 0x1e293b,
        accentColor: 0xfb923c,
        roleTag: '對手 B2',
      }),
    };
    for (const av of Object.values(this.avatars)) {
      this.scene.add(av.root);
    }

    this.aimReticle = new THREE.Group();
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.24, 32),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      }),
    );
    outerRing.rotation.x = -Math.PI / 2;
    const innerDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.05, 16),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      }),
    );
    innerDot.rotation.x = -Math.PI / 2;
    this.aimReticle.add(outerRing, innerDot);
    this.aimReticle.position.set(0, 0.008, 4.5);
    this.scene.add(this.aimReticle);

    this.shuttleDropRing = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.13, 24),
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      }),
    );
    this.shuttleDropRing.rotation.x = -Math.PI / 2;
    this.shuttleDropRing.position.y = 0.005;
    this.scene.add(this.shuttleDropRing);

    this.resizeObserver = new ResizeObserver(() => {
      const w = Math.max(this.container.clientWidth, 1);
      const h = Math.max(this.container.clientHeight, 1);
      this.renderer.setSize(w, h);
      this.cameraRig.resize(w, h);
    });
    this.resizeObserver.observe(container);

    this.lastFrameMs = performance.now();
    this.fpsWindowStartMs = this.lastFrameMs;
    this.lastHudMs = this.lastFrameMs;
    this.emitHudNow();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public readonly unlockAudio = (): void => {
    this.spatialAudio.unlock();
  };

  public attachTouchController(controller: TouchInputController | null): void {
    this.inputManager.attachTouchController(controller);
  }

  public setGraphicsQuality(tier: GraphicsQualityTier): void {
    this.qualityTier = tier;
    saveGraphicsQuality(tier);
    applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, tier);
  }

  public getGraphicsQuality(): GraphicsQualityTier {
    return this.qualityTier;
  }

  public setAudioVolume(vol: number): void {
    this.spatialAudio.unlock();
    this.spatialAudio.setVolume(vol);
  }

  public setAudioMuted(muted: boolean): void {
    this.spatialAudio.unlock();
    this.spatialAudio.setMuted(muted);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraRig.setMode(mode);
  }

  public getCameraMode(): CameraMode {
    return this.cameraRig.getMode();
  }

  public setShuttleScale(scale: number): void {
    this.shuttleVisualScale = Math.max(1.0, Math.min(2.6, scale));
  }

  public getShuttleScale(): number {
    return this.shuttleVisualScale;
  }

  public setAIDifficulty(difficulty: AIDifficulty): void {
    this.match.setAIDifficulty(difficulty);
    this.emitHudNow();
  }

  public configureMatch(
    presetId: RulePresetId,
    lineJudgeMode: LineJudgeMode,
    difficulty?: AIDifficulty,
    matchMode?: MatchMode,
    egregiousErrorRate?: number,
  ): void {
    this.match.configureMatch(presetId, lineJudgeMode, difficulty, matchMode, egregiousErrorRate);
    this.hawkEyeVisuals.hide();
    this.emitHudNow();
  }

  public requestHumanChallenge(): boolean {
    const ok = this.match.requestHumanChallenge();
    this.emitHudNow();
    return ok;
  }

  public skipChallengeWindowOrBreak(): void {
    this.match.skipChallengeWindowOrBreak();
    this.emitHudNow();
  }

  public triggerDebugEdgeShot(): void {
    this.match.triggerDebugEdgeShot();
    this.emitHudNow();
  }

  public triggerDebugHighClear(): void {
    this.match.triggerDebugHighClear();
    this.emitHudNow();
  }

  public cycleAssistMode(): FootworkAssistMode {
    const mode = this.match.cycleAssistMode();
    this.emitHudNow();
    return mode;
  }

  public setAssistMode(mode: FootworkAssistMode): void {
    this.match.setAssistMode(mode);
    this.emitHudNow();
  }

  public setAutoSplitEnabled(enabled: boolean): void {
    this.match.setAutoSplitEnabled(enabled);
    this.emitHudNow();
  }

  public resetMatch(): void {
    this.match.resetMatch();
    this.hawkEyeVisuals.hide();
    this.emitHudNow();
  }

  public restartServe(): void {
    this.match.restartRallyServe();
    this.emitHudNow();
  }

  private emitHudNow(): void {
    this.callbacks.onHUDUpdate(
      this.match.getHUDState(),
      this.currentFps,
      this.cameraRig.getTelemetry(),
      this.perfTracker.getMetrics(this.renderer),
    );
  }

  private updateMouseAimProjection(facingSign: 1 | -1, matchMode: MatchMode): void {
    const ndc = this.inputManager.getMouseNdc();
    this.ndcVec.set(ndc.x, ndc.y);
    this.raycaster.setFromCamera(this.ndcVec, this.cameraRig.camera);
    const hit = this.raycaster.ray.intersectPlane(this.floorPlane, this.rayHitPoint);
    if (hit) {
      const halfW =
        matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
      const clampedX = Math.max(-halfW, Math.min(halfW, hit.x));
      const minZ = facingSign > 0 ? 0.35 : -BWF_COURT.HALF_COURT_LENGTH;
      const maxZ = facingSign > 0 ? BWF_COURT.HALF_COURT_LENGTH : -0.35;
      const clampedZ = Math.max(minZ, Math.min(maxZ, hit.z));
      this.inputManager.setProjectedAimWorld(clampedX, clampedZ);
      this.aimReticle.position.set(clampedX, 0.008, clampedZ);
    }
  }

  private readonly loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawFrameMs = nowMs - this.lastFrameMs;
    const deltaSec = Math.min(rawFrameMs / 1000, 0.08);
    this.lastFrameMs = nowMs;

    this.fpsFrames += 1;
    const fpsElapsed = nowMs - this.fpsWindowStartMs;
    if (fpsElapsed >= 400) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / fpsElapsed);
      this.fpsFrames = 0;
      this.fpsWindowStartMs = nowMs;
    }
    if (rawFrameMs > 0 && rawFrameMs < 250) {
      this.perfTracker.recordFrame(rawFrameMs, this.currentFps);
    }

    const human = this.match.getHumanPlayer();
    const facingSign: 1 | -1 = human.side === -1 ? 1 : -1;
    const matchMode = this.match.getMatchMode();
    this.inputManager.setCameraFacingSign(facingSign);
    this.cameraRig.setFacingSign(facingSign);

    this.updateMouseAimProjection(facingSign, matchMode);
    const frameInput = this.inputManager.consumeFrameInput();
    if (frameInput.touchAimActive) {
      this.aimReticle.position.set(frameInput.aimTarget.x, 0.008, frameInput.aimTarget.z);
    }
    this.inputManager.getTouchController()?.setMatchMode(matchMode);
    this.match.update(deltaSec, frameInput);

    // Sync 3D HRTF Spatial Audio Listener & drain events
    this.cameraRig.camera.getWorldDirection(_camFwd);
    _camUp.copy(this.cameraRig.camera.up).normalize();
    this.spatialAudio.updateListener(
      {
        x: this.cameraRig.camera.position.x,
        y: this.cameraRig.camera.position.y,
        z: this.cameraRig.camera.position.z,
      },
      { x: _camFwd.x, y: _camFwd.y, z: _camFwd.z },
      { x: _camUp.x, y: _camUp.y, z: _camUp.z },
    );
    const preset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];
    for (const evt of this.match.consumeAudioEvents()) {
      this.spatialAudio.dispatchEvent(evt);
      if (evt.type === 'hit') {
        if (preset.vfxEnabled) {
          this.vfxPool.spawnHitPulse(
            evt.pos,
            evt.quality === 'sweet_spot',
            evt.quality === 'frame_hit',
          );
        }
        if (evt.quality === 'sweet_spot' && evt.speedMs > 55) {
          void triggerHaptic('heavy');
        } else if (evt.shotCategory === 'net_drop' || evt.shotCategory === 'net_tumble') {
          void triggerHaptic('light');
        } else {
          void triggerHaptic('medium');
        }
      } else if (evt.type === 'squeak' && preset.vfxEnabled) {
        this.vfxPool.spawnShoeScuff(evt.pos, evt.intensity);
      } else if (evt.type === 'verdict') {
        void triggerHaptic('heavy');
      }
    }
    this.vfxPool.update(deltaSec, this.cameraRig.camera);

    const hud = this.match.getHUDState();
    if (hud.phase !== 'SERVE_READY' && hud.phase !== 'IN_RALLY') {
      this.inputManager.cancelActiveCharge();
    }

    if (hud.phase === 'HAWKEYE_REPLAY' && hud.hawkEyeReplay) {
      this.aimReticle.visible = false;
      this.shuttleDropRing.visible = false;
      this.assistVisuals.hideAll();
      this.cameraRig.notifyExternalControlActive();
      this.trailRenderer.sync([], [], [], {
        showTrail: false,
        showAfterimages: false,
        showHistory: false,
        shuttleScale: 1.0,
      });
      this.shuttleMesh.scale.setScalar(1.0);
      this.hawkEyeVisuals.showOutcome(hud.hawkEyeReplay.outcome);
      this.hawkEyeVisuals.updateReplay(
        this.cameraRig.camera,
        this.shuttleMesh,
        hud.hawkEyeReplay.elapsedSec,
      );
      this.renderer.render(this.scene, this.cameraRig.camera);
    } else {
      this.hawkEyeVisuals.hide();
      this.aimReticle.visible = true;
      this.shuttleDropRing.visible = true;
      this.shuttleMesh.scale.setScalar(this.shuttleVisualScale);

      const shuttle = this.match.getShuttle();
      const roster = this.match.getRosterPlayers();
      const activeSet = new Set(roster.map((r) => r.slot));

      for (const slot of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
        this.avatars[slot].root.visible = activeSet.has(slot);
      }
      for (const entry of roster) {
        this.avatars[entry.slot].update(entry.state, deltaSec, {
          shuttlePos: shuttle.position,
          roleBadge: entry.roleBadge,
          holdShotCategory: entry.slot === 'playerA1' ? hud.holdShotCategory : null,
          lastShotCategory:
            hud.lastHitFeedback?.hitterSlotId === entry.slot
              ? hud.lastHitFeedback.shotCategory
              : undefined,
        });
      }

      this.shuttleMesh.position.set(shuttle.position.x, shuttle.position.y, shuttle.position.z);
      applyShuttleOrientation(this.shuttleMesh, shuttle.noseAxis, this.match.getAxialSpinAngle());

      this.shuttleDropRing.position.set(shuttle.position.x, 0.005, shuttle.position.z);
      const dropScale = Math.max(0.65, 1.4 - shuttle.position.y * 0.16);
      this.shuttleDropRing.scale.setScalar(dropScale);

      this.trailRenderer.sync(this.match.getTrailPoints(), [], [], {
        showTrail: true,
        showAfterimages: false,
        showHistory: false,
        shuttleScale: this.shuttleVisualScale,
        maxGhosts: preset.maxGhosts,
        trailDensity: preset.trailDensity,
      });

      const updatedHuman = this.match.getHumanPlayer();
      const myTeamHitLast =
        hud.lastHitFeedback !== null
          ? slotToTeam(hud.lastHitFeedback.hitterSlotId ?? 'playerA1') === 'playerA'
          : hud.server === 'human';
      this.assistVisuals.update({
        shuttlePos: shuttle.position,
        playerPos: updatedHuman.position,
        assist: this.match.getLastAssistOutput(),
        myTeamHitLast,
        isRallyActive: hud.phase === 'IN_RALLY',
      });

      this.cameraRig.updateSmart(deltaSec, {
        shuttlePos: shuttle.position,
        shuttleVelY: shuttle.velocity.y,
        playerPos: updatedHuman.position,
        isDeadBall: hud.phase !== 'IN_RALLY',
      });
      this.renderer.render(this.scene, this.cameraRig.camera);
    }

    if (nowMs - this.lastHudMs >= 50) {
      this.lastHudMs = nowMs;
      this.emitHudNow();
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.container.removeEventListener('pointerdown', this.unlockAudio);
    window.removeEventListener('keydown', this.unlockAudio);
    this.inputManager.dispose();
    this.spatialAudio.dispose();
    for (const av of Object.values(this.avatars)) {
      av.dispose();
    }
    this.vfxPool.dispose();
    disposeObject3D(this.shuttleMesh);
    disposeObject3D(this.aimReticle);
    disposeObject3D(this.shuttleDropRing);
    this.hawkEyeVisuals.dispose();
    this.assistVisuals.dispose();
    this.trailRenderer.dispose();
    this.arena.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
