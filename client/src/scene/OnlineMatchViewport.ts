import {
  BWF_COURT,
  slotToTeam,
  type MatchMode,
  type PlayerSlotId,
  type RacketModelId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { SpatialAudioEngine } from '../audio/spatialAudio.js';
import { InputManager } from '../input/inputManager.js';
import { detectTouchDevice, type TouchInputController } from '../input/TouchInputController.js';
import type { SimulatedLatencyMs } from '../net/networkTransport.js';
import { OnlineMatchClient, type OnlineHUDState } from '../net/onlineMatchClient.js';
import { triggerHaptic } from '../platform/NativeBridge.js';
import type { CameraMode } from '../sandbox/launcherConfig.js';
import {
  CameraRig,
  loadCameraShakeEnabled,
  saveCameraShakeEnabled,
  type SmartCameraTelemetry,
} from './cameraRig.js';
import {
  buildBwfArena,
  computeFirstPersonNetOpacity,
  type ArenaObjects,
} from './courtBuilder.js';
import {
  FootworkAssistVisuals,
  type LandingIndicatorStyle,
} from './footworkAssistVisuals.js';
import {
  GRAPHICS_QUALITY_PRESETS,
  applyGraphicsQualityToRenderer,
  loadGraphicsQuality,
  saveGraphicsQuality,
  type GraphicsQualityTier,
} from './GraphicsQualityManager.js';
import { HawkEyeReplayVisuals } from './hawkEyeReplay.js';
import { ImpactVfxPool, disposeObject3D } from './objectPool.js';
import {
  FirstPersonRacketViewmodel,
  type FirstPersonRacketMode,
} from './FirstPersonRacketViewmodel.js';
import { createPlayerAvatar, type PlayerAvatar } from './playerAvatar.js';
import { loadEquippedRacketId, saveEquippedRacketId } from './ProRacketBuilder.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';
import { TrailRenderer, type TrailShotTint } from './trailRenderer.js';
import { shouldShowOverheadNameBadges } from '../utils/hudState.js';
import { PerfTracker, type PerfMetrics } from '../utils/perfTracker.js';

export interface OnlineViewportCallbacks {
  onHUDUpdate: (
    hud: OnlineHUDState,
    fps: number,
    camTelemetry?: SmartCameraTelemetry,
    perf?: PerfMetrics,
  ) => void;
}

const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();

export class OnlineMatchViewport {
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
  private shuttleVisualScale =
    detectTouchDevice() || (typeof window !== 'undefined' && window.innerWidth <= 960) ? 2.0 : 1.5;
  private uiModalActive = false;
  private needsDeltaReset = false;
  private isTouchMode = detectTouchDevice();
  private readonly fpvRacketViewmodel: FirstPersonRacketViewmodel;
  private racketModelId: RacketModelId = loadEquippedRacketId();
  private cameraShakeEnabled = loadCameraShakeEnabled();
  private visualHitstopRemainingSec = 0;
  private lastPointPhaseSeen = 'WAITING_FOR_OPPONENT';
  private lastHitWasHeavySmash = false;
  private readonly dustTriggerFlags: Record<PlayerSlotId, boolean> = {
    playerA1: false,
    playerA2: false,
    playerB1: false,
    playerB2: false,
  };

  private readonly inputManager: InputManager;
  private readonly spatialAudio = new SpatialAudioEngine();
  private qualityTier: GraphicsQualityTier;
  public readonly netClient: OnlineMatchClient;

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
  private readonly callbacks: OnlineViewportCallbacks;

  constructor(
    container: HTMLElement,
    netClient: OnlineMatchClient,
    callbacks: OnlineViewportCallbacks,
  ) {
    this.container = container;
    this.netClient = netClient;
    this.callbacks = callbacks;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.qualityTier = loadGraphicsQuality();
    const initialPreset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];

    this.renderer = new THREE.WebGLRenderer({
      antialias: initialPreset.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    container.appendChild(this.renderer.domElement);

    this.inputManager = new InputManager(this.renderer.domElement);
    container.addEventListener('pointerdown', this.unlockAudio);
    container.addEventListener('touchstart', this.unlockAudio, { passive: true });
    window.addEventListener('keydown', this.unlockAudio);

    this.scene = new THREE.Scene();

    this.cameraRig = new CameraRig(this.renderer.domElement, width / height);
    this.cameraRig.setMobileMode(detectTouchDevice() || width <= 960);
    this.scene.add(this.cameraRig.camera);
    this.fpvRacketViewmodel = new FirstPersonRacketViewmodel(this.cameraRig.camera);
    this.arena = buildBwfArena(this.scene, this.renderer);
    this.arena.setLauncherVisible(false);
    applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, this.qualityTier);
    this.arena.applyQualityPreset(
      initialPreset.textureAnisotropy,
      initialPreset.shadowRadius,
      this.renderer.capabilities.getMaxAnisotropy(),
      {
        volumetricLightsEnabled: initialPreset.volumetricLightsEnabled,
        cameraFlashesEnabled: initialPreset.cameraFlashesEnabled,
      },
    );
    this.cameraRig.setCameraShakeEnabled(this.cameraShakeEnabled && initialPreset.cameraShakeAllowed);

    this.shuttleMesh = createShuttlecockGroup({ ghost: false });
    this.shuttleMesh.scale.setScalar(this.shuttleVisualScale);
    this.scene.add(this.shuttleMesh);
    this.trailRenderer = new TrailRenderer(this.scene);
    this.assistVisuals = new FootworkAssistVisuals(this.scene);
    this.hawkEyeVisuals = new HawkEyeReplayVisuals(this.scene);
    this.vfxPool = new ImpactVfxPool(this.scene);

    this.avatars = {
      playerA1: createPlayerAvatar({
        jerseyColor: 0x1d4ed8,
        shortsColor: 0x0f172a,
        accentColor: 0x60a5fa,
        roleTag: 'A1',
        teamStyle: 'blue',
        hairStyle: 'short_headband',
        hairColor: 0x1b2230,
        skinTone: 0xe6b48c,
      }),
      playerA2: createPlayerAvatar({
        jerseyColor: 0x0369a1,
        shortsColor: 0x0f172a,
        accentColor: 0x38bdf8,
        roleTag: 'A2',
        teamStyle: 'blue',
        hairStyle: 'short_crop',
        hairColor: 0x26211e,
        skinTone: 0xdeb088,
      }),
      playerB1: createPlayerAvatar({
        jerseyColor: 0xbe123c,
        shortsColor: 0x1e293b,
        accentColor: 0xfb7185,
        roleTag: 'B1',
        jerseyNumber: '07',
        teamStyle: 'red',
        hairStyle: 'ponytail',
        hairColor: 0x38241c,
        skinTone: 0xdfa77d,
      }),
      playerB2: createPlayerAvatar({
        jerseyColor: 0xe11d48,
        shortsColor: 0x1e293b,
        accentColor: 0xfda4af,
        roleTag: 'B2',
        jerseyNumber: '09',
        teamStyle: 'red',
        hairStyle: 'swept_back',
        hairColor: 0x2a1d17,
        skinTone: 0xe4b087,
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

    this.resizeObserver = new ResizeObserver(this.handleViewportResize);
    this.resizeObserver.observe(container);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleViewportResize);
      window.addEventListener('orientationchange', this.handleViewportResize);
      window.visualViewport?.addEventListener('resize', this.handleViewportResize);
    }

    this.lastFrameMs = performance.now();
    this.fpsWindowStartMs = this.lastFrameMs;
    this.lastHudMs = this.lastFrameMs;
    this.emitHudNow();
    this.netClient.notifySceneReady();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public readonly handleViewportResize = (): void => {
    const w = Math.max(this.container.clientWidth, typeof window !== 'undefined' ? window.innerWidth : 1, 1);
    const h = Math.max(
      this.container.clientHeight,
      typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : 1,
      1,
    );
    const actualW = this.container.clientWidth > 0 ? this.container.clientWidth : w;
    const actualH = this.container.clientHeight > 0 ? this.container.clientHeight : h;
    this.renderer.setSize(actualW, actualH);
    this.cameraRig.setMobileMode(detectTouchDevice() || actualW <= 960);
    this.cameraRig.resize(actualW, actualH);
  };

  public readonly unlockAudio = (): void => {
    this.spatialAudio.unlock();
  };

  public attachTouchController(controller: TouchInputController | null): void {
    this.inputManager.attachTouchController(controller);
  }

  public setGraphicsQuality(tier: GraphicsQualityTier): void {
    this.qualityTier = tier;
    saveGraphicsQuality(tier);
    const applied = applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, tier);
    this.arena.applyQualityPreset(
      applied.textureAnisotropy,
      applied.shadowRadius,
      this.renderer.capabilities.getMaxAnisotropy(),
      {
        volumetricLightsEnabled: applied.volumetricLightsEnabled,
        cameraFlashesEnabled: applied.cameraFlashesEnabled,
      },
    );
    this.cameraRig.setCameraShakeEnabled(this.cameraShakeEnabled && applied.cameraShakeAllowed);
  }

  public setStringTensionLbs(lbs: number): void {
    this.spatialAudio.setStringTensionLbs(lbs);
  }

  public getStringTensionLbs(): number {
    return this.spatialAudio.getStringTensionLbs();
  }

  public setRacketModel(id: RacketModelId): void {
    this.racketModelId = saveEquippedRacketId(id);
    const mySlotId = this.netClient.getHUDState().mySlotId;
    this.avatars[mySlotId]?.setRacketModel?.(this.racketModelId);
    this.fpvRacketViewmodel.setRacketModel(this.racketModelId);
  }

  public getRacketModel(): RacketModelId {
    return this.racketModelId;
  }

  public setCameraShakeEnabled(enabled: boolean): void {
    this.cameraShakeEnabled = saveCameraShakeEnabled(enabled);
    const preset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];
    this.cameraRig.setCameraShakeEnabled(this.cameraShakeEnabled && preset.cameraShakeAllowed);
  }

  public isCameraShakeEnabled(): boolean {
    return this.cameraShakeEnabled;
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

  public setLandingIndicatorStyle(style: LandingIndicatorStyle): void {
    this.assistVisuals.setLandingIndicatorStyle(style);
  }

  public getLandingIndicatorStyle(): LandingIndicatorStyle {
    return this.assistVisuals.getLandingIndicatorStyle();
  }

  public setUiModalActive(active: boolean): void {
    this.uiModalActive = active;
    if (active) {
      this.inputManager.cancelActiveCharge();
    }
  }

  public resetNextFrameDelta(): void {
    this.needsDeltaReset = true;
    this.lastFrameMs = performance.now();
  }

  public cancelActiveCharge(): void {
    this.inputManager.cancelActiveCharge();
  }

  public suspendAudio(): void {
    this.spatialAudio.suspend();
  }

  public resumeAudio(): void {
    this.spatialAudio.resume();
  }

  public setTouchMode(enabled: boolean): void {
    this.isTouchMode = enabled;
    this.netClient.setInputDeviceMode(enabled ? 'TOUCH' : 'DESKTOP');
    this.cameraRig.setMobileMode(enabled || this.container.clientWidth <= 960);
  }

  public setFirstPersonRacketMode(mode: FirstPersonRacketMode): void {
    this.fpvRacketViewmodel.setMode(mode);
  }

  public getFirstPersonRacketMode(): FirstPersonRacketMode {
    return this.fpvRacketViewmodel.getMode();
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraRig.setMode(mode);
    this.trailRenderer.clearImmediate();
    const mySlotId = this.netClient.getHUDState().mySlotId;
    for (const s of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
      this.avatars[s].setFirstPersonVisibility?.(mode === 'first_person' && s === mySlotId);
    }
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

  public setSimulatedLatency(rttMs: SimulatedLatencyMs): void {
    this.netClient.setSimulatedLatency(rttMs);
    this.emitHudNow();
  }

  private emitHudNow(): void {
    this.callbacks.onHUDUpdate(
      this.netClient.getHUDState(),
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
    const deltaSec = this.needsDeltaReset ? 0 : Math.min(rawFrameMs / 1000, 0.08);
    this.needsDeltaReset = false;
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

    const localP = this.netClient.getLocalPlayer();
    const facingSign: 1 | -1 = localP.side === -1 ? 1 : -1;
    const hudBefore = this.netClient.getHUDState();
    this.inputManager.setCameraFacingSign(facingSign);
    this.cameraRig.setFacingSign(facingSign);

    this.updateMouseAimProjection(facingSign, hudBefore.matchMode);
    const frameInput = this.inputManager.consumeFrameInput();
    if (frameInput.touchAimActive) {
      this.aimReticle.position.set(frameInput.aimTarget.x, 0.008, frameInput.aimTarget.z);
    }
    this.inputManager.getTouchController()?.setMatchMode(hudBefore.matchMode);
    this.netClient.update(deltaSec, frameInput, nowMs);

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
    for (const evt of this.netClient.consumeAudioEvents()) {
      this.spatialAudio.dispatchEvent(evt);
      if (evt.type === 'hit') {
        this.trailRenderer.notifyStrike();
        const isHeavyAttack =
          evt.quality === 'sweet_spot' &&
          (evt.shotCategory === 'smash' ||
            evt.shotCategory === 'jump_smash' ||
            evt.shotCategory === 'net_kill' ||
            evt.speedMs > 55);
        this.lastHitWasHeavySmash = isHeavyAttack;
        if (isHeavyAttack) {
          void triggerHaptic('heavy');
          if (preset.vfxEnabled) {
            this.vfxPool.spawnHitPulse(evt.pos, true, false, undefined, true);
          }
          if (this.cameraShakeEnabled && preset.cameraShakeAllowed) {
            this.cameraRig.triggerImpactPunch(evt.shotCategory === 'jump_smash' ? 1.0 : 0.78);
          }
          this.visualHitstopRemainingSec = 0.038;
        } else if (evt.shotCategory === 'net_drop' || evt.shotCategory === 'net_tumble') {
          void triggerHaptic('light');
        } else {
          void triggerHaptic('medium');
        }
      } else if (evt.type === 'squeak' && preset.vfxEnabled) {
        this.vfxPool.spawnShoeScuff(evt.pos, evt.intensity);
        this.vfxPool.spawnFloorDust(evt.pos, 6);
      } else if (evt.type === 'verdict') {
        void triggerHaptic('heavy');
      }
    }
    this.vfxPool.update(deltaSec, this.cameraRig.camera);

    const hud = this.netClient.getHUDState();
    this.arena.updateAtmosphere(deltaSec, { x: 0, y: 0, z: hud.windZ });
    if (
      hud.phase !== this.lastPointPhaseSeen &&
      (hud.phase === 'POINT_SCORED' || hud.phase === 'MATCH_OVER')
    ) {
      if (this.lastHitWasHeavySmash || hud.phase === 'MATCH_OVER') {
        this.arena.triggerCrowdWave();
        this.spatialAudio.playCrowdCheer(0.85);
      }
    }
    this.lastPointPhaseSeen = hud.phase;
    if (this.visualHitstopRemainingSec > 0) {
      this.visualHitstopRemainingSec = Math.max(0, this.visualHitstopRemainingSec - deltaSec);
    }
    if (hud.phase !== 'SERVE_READY' && hud.phase !== 'IN_RALLY') {
      this.inputManager.cancelActiveCharge();
    }
    if (hud.phase !== 'IN_RALLY') {
      this.trailRenderer.clearImmediate();
    }

    if (hud.phase === 'HAWKEYE_REPLAY' && hud.hawkEyeReplay) {
      this.aimReticle.visible = false;
      this.shuttleDropRing.visible = false;
      this.assistVisuals.hideAll();
      for (const s of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
        this.avatars[s].setBadgeVisible?.(false);
      }
      this.arena.setNetMeshOpacity(
        computeFirstPersonNetOpacity(Math.abs(this.cameraRig.camera.position.z), false),
      );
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
      this.aimReticle.visible = hud.phase === 'SERVE_READY' || hud.phase === 'IN_RALLY';
      this.shuttleDropRing.visible = false;
      this.shuttleMesh.scale.setScalar(this.shuttleVisualScale);

      const shuttle = this.netClient.getShuttle();
      const roster = this.netClient.getRosterPlayers();
      const activeSet = new Set(roster.map((r) => r.slot));

      const isFpv = this.cameraRig.getMode() === 'first_person';
      const showBadges = shouldShowOverheadNameBadges(hud.matchMode, hud.phase, this.uiModalActive);
      for (const s of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
        const hideForFpv = isFpv && s === hud.mySlotId;
        this.avatars[s].setFirstPersonVisibility?.(hideForFpv);
        this.avatars[s].setBadgeVisible?.(showBadges);
        this.avatars[s].root.visible = activeSet.has(s) && !hideForFpv;
      }
      const visualDt = this.visualHitstopRemainingSec > 0 ? 0 : deltaSec;
      for (const entry of roster) {
        const isBurstFootwork =
          entry.state.action === 'lunge' || entry.state.splitStepBoostRemaining > 0.2;
        if (isBurstFootwork && !this.dustTriggerFlags[entry.slot] && preset.vfxEnabled) {
          this.vfxPool.spawnFloorDust(entry.state.position, 5, entry.state.velocity);
        }
        this.dustTriggerFlags[entry.slot] = isBurstFootwork;
        this.avatars[entry.slot].update(entry.state, visualDt, {
          shuttlePos: shuttle.position,
          roleBadge: entry.roleBadge,
          holdShotCategory: entry.slot === hud.mySlotId ? hud.holdShotCategory : null,
          lastShotCategory:
            hud.lastHitFeedback?.hitterSlotId === entry.slot
              ? hud.lastHitFeedback.shotCategory
              : undefined,
        });
      }

      this.shuttleMesh.position.set(shuttle.position.x, shuttle.position.y, shuttle.position.z);
      applyShuttleOrientation(this.shuttleMesh, shuttle.noseAxis, this.netClient.getAxialSpinAngle());

      this.shuttleDropRing.position.set(shuttle.position.x, 0.005, shuttle.position.z);
      const dropScale = Math.max(0.65, 1.4 - shuttle.position.y * 0.16);
      this.shuttleDropRing.scale.setScalar(dropScale);

      const lastCat = hud.lastHitFeedback?.shotCategory;
      const shotTint: TrailShotTint =
        lastCat === 'smash' || lastCat === 'jump_smash' || lastCat === 'net_kill'
          ? 'smash'
          : lastCat === 'clear' || lastCat === 'attacking_clear' || lastCat === 'lift' || lastCat === 'high_serve'
            ? 'clear'
            : lastCat === 'net_drop' ||
                lastCat === 'net_tumble' ||
                lastCat === 'cross_net' ||
                lastCat === 'jump_drop' ||
                lastCat === 'short_serve'
              ? 'net'
              : 'default';

      this.trailRenderer.sync(
        this.netClient.getTrailPoints(),
        [],
        [],
        {
          showTrail: hud.phase === 'IN_RALLY',
          showAfterimages: false,
          showHistory: false,
          shuttleScale: this.shuttleVisualScale,
          maxGhosts: preset.maxGhosts,
          trailDensity: preset.trailDensity,
          shotTint,
          isSweetSmash:
            hud.lastHitFeedback?.quality === 'sweet_spot' && shotTint === 'smash',
        },
        deltaSec,
      );

      const updatedLocal = this.netClient.getLocalPlayer();
      const myTeam = slotToTeam(hud.mySlotId);
      const lastHitterTeam = hud.lastHitFeedback?.hitter ?? hud.server;
      const assistOut = this.netClient.getLastAssistOutput();
      this.assistVisuals.update({
        shuttlePos: shuttle.position,
        playerPos: updatedLocal.position,
        assist: assistOut,
        myTeamHitLast: lastHitterTeam === myTeam,
        isRallyActive: hud.phase === 'IN_RALLY',
        deltaSec,
      });

      this.fpvRacketViewmodel.update(deltaSec, {
        visible: isFpv,
        isTouchMode: this.isTouchMode,
        isCharging: hud.isHoldingSwing,
        chargeLevel: hud.holdChargeRatio,
        swingTimer: updatedLocal.swingTimer,
        isSweetFlash: false,
        isDeadBallOrModal:
          this.uiModalActive || hud.phase !== 'IN_RALLY' || shuttle.isGrounded,
      });

      this.cameraRig.updateSmart(deltaSec, {
        shuttlePos: shuttle.position,
        shuttleVelY: shuttle.velocity.y,
        playerPos: updatedLocal.position,
        aimTarget: frameInput.aimTarget,
        isDeadBall: hud.phase !== 'IN_RALLY' || shuttle.isGrounded,
        timeToLandSec:
          hud.phase === 'IN_RALLY' && !shuttle.isGrounded
            ? (assistOut?.prediction?.flightTimeToLandSec ?? null)
            : null,
      });
      this.arena.setNetMeshOpacity(
        computeFirstPersonNetOpacity(Math.abs(this.cameraRig.camera.position.z), isFpv),
      );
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
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleViewportResize);
      window.removeEventListener('orientationchange', this.handleViewportResize);
      window.visualViewport?.removeEventListener('resize', this.handleViewportResize);
    }
    this.container.removeEventListener('pointerdown', this.unlockAudio);
    this.container.removeEventListener('touchstart', this.unlockAudio);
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
    this.fpvRacketViewmodel.dispose();
    this.arena.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
