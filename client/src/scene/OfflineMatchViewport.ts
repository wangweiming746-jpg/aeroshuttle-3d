import {
  BWF_COURT,
  getMatchExperienceConfig,
  slotToTeam,
  type AIDifficulty,
  type ArcadeUltimateId,
  type ArcadeWeaponId,
  type ArenaThemeId,
  type FootworkAssistMode,
  type GamePlayMode,
  type LineJudgeMode,
  type MatchMode,
  type PlayerSlotId,
  type RacketModelId,
  type RulePresetId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { SpatialAudioEngine } from '../audio/spatialAudio.js';
import { InputManager } from '../input/inputManager.js';
import { detectTouchDevice, type TouchInputController } from '../input/TouchInputController.js';
import { OfflineMatchController, type MatchHUDState } from '../match/offlineMatchController.js';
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
import { RacketRackProp, type InspectItemKind } from './RacketRackProp.js';
import { probeAndLoadAthleteGlb } from './RealisticAthleteLoader.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';
import { TrailRenderer, type TrailShotTint } from './trailRenderer.js';
import { shouldShowOverheadNameBadges } from '../utils/hudState.js';
import { PerfTracker, type PerfMetrics } from '../utils/perfTracker.js';

export type LivingStageMode = 'LOBBY_HOME' | 'LOBBY_WORKSHOP' | 'LOBBY_TOUR' | 'MATCH';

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
  private shuttleVisualScale =
    detectTouchDevice() || (typeof window !== 'undefined' && window.innerWidth <= 960) ? 2.0 : 1.5;
  private paused = false;
  private disposed = false;
  private uiModalActive = false;
  private needsDeltaReset = false;
  private isTouchMode = detectTouchDevice();
  private readonly fpvRacketViewmodel: FirstPersonRacketViewmodel;
  private readonly racketRack: RacketRackProp;
  private stageMode: LivingStageMode = 'MATCH';
  private playMode: GamePlayMode = 'ARCADE';
  private lobbyWarmupClock = 0;
  private racketModelId: RacketModelId = loadEquippedRacketId();
  private equippedArcadeWeaponId: ArcadeWeaponId | null = null;
  private cameraShakeEnabled = loadCameraShakeEnabled();
  private visualHitstopRemainingSec = 0;
  private lastPointPhaseSeen = 'SERVE_READY';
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
  private callbacks: OfflineViewportCallbacks;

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
        jerseyColor: 0x1641a6,
        shortsColor: 0x0b101b,
        accentColor: 0x1e293b,
        roleTag: '你 A1',
        teamStyle: 'blue',
        hairStyle: 'short_natural',
        hairColor: 0x16181f,
        skinTone: 0xe6b48c,
        hasLeftKneeBrace: false,
      }),
      playerA2: createPlayerAvatar({
        jerseyColor: 0x0f3b8c,
        shortsColor: 0x0b101b,
        accentColor: 0x1e293b,
        roleTag: 'AI隊友 A2',
        teamStyle: 'blue',
        hairStyle: 'short_crop',
        hairColor: 0x1a1c22,
        skinTone: 0xdeb088,
        hasLeftKneeBrace: false,
      }),
      playerB1: createPlayerAvatar({
        jerseyColor: 0xb91c1c,
        shortsColor: 0x0b101b,
        accentColor: 0x1e293b,
        roleTag: '對手 B1',
        jerseyNumber: '07',
        teamStyle: 'red',
        hairStyle: 'short_natural',
        hairColor: 0x16181f,
        skinTone: 0xdfa77d,
        hasLeftKneeBrace: true,
      }),
      playerB2: createPlayerAvatar({
        jerseyColor: 0x991b1b,
        shortsColor: 0x0b101b,
        accentColor: 0x1e293b,
        roleTag: '對手 B2',
        jerseyNumber: '09',
        teamStyle: 'red',
        hairStyle: 'swept_back',
        hairColor: 0x1e1917,
        skinTone: 0xe4b087,
        hasLeftKneeBrace: true,
      }),
    };
    for (const av of Object.values(this.avatars)) {
      this.scene.add(av.root);
    }

    // M9.1 Non-blocking standard Humanoid .glb hot-swap probe (silent fallback when absent)
    void probeAndLoadAthleteGlb().then((template) => {
      if (this.disposed || !template) return;
      for (const av of Object.values(this.avatars)) {
        av.attachGlbTemplate?.(template);
        av.setUseGlbSkin?.(this.playMode === 'REALISTIC');
      }
    });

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

    // M9 Physical 3D Racket Rack Workshop inside the single persistent scene
    this.racketRack = new RacketRackProp(this.scene);
    this.racketRack.root.visible = false;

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
    this.avatars.playerA1.setRacketModel?.(this.racketModelId);
    this.fpvRacketViewmodel.setRacketModel(this.racketModelId);
    this.match.setEquipment({ racketId: this.racketModelId, applyRacketMods: true });
  }

  public getRacketModel(): RacketModelId {
    return this.racketModelId;
  }

  public setStageMode(mode: LivingStageMode): void {
    this.stageMode = mode;
    const inLobby = mode !== 'MATCH';
    this.racketRack.root.visible = inLobby;
    if (inLobby) {
      this.aimReticle.visible = false;
      this.assistVisuals.hideAll();
      this.trailRenderer.clearImmediate();
      this.fpvRacketViewmodel.update(0, {
        visible: false,
        isTouchMode: this.isTouchMode,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0,
        isSweetFlash: false,
        isDeadBallOrModal: true,
      });
    } else {
      const cfg = getMatchExperienceConfig(this.playMode);
      this.setCameraMode(cfg.defaultCameraMode);
      this.needsDeltaReset = true;
    }
  }

  public getStageMode(): LivingStageMode {
    return this.stageMode;
  }

  public setPlayMode(mode: GamePlayMode, themeOverride?: ArenaThemeId): void {
    this.playMode = mode;
    const cfg = getMatchExperienceConfig(mode);
    const preset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];

    this.match.setPlayMode(mode);
    this.arena.applyTheme(themeOverride ?? cfg.defaultArenaTheme);
    this.arena.setCrowdWaveAllowed(cfg.crowdWaveEnabled);
    this.arena.applyQualityPreset(
      preset.textureAnisotropy,
      preset.shadowRadius,
      this.renderer.capabilities.getMaxAnisotropy(),
      {
        volumetricLightsEnabled: cfg.volumetricLightsEnabled && preset.volumetricLightsEnabled,
        cameraFlashesEnabled: cfg.cameraFlashesEnabled && preset.cameraFlashesEnabled,
      },
    );

    this.cameraRig.setPlayMode(mode);
    this.cameraRig.setCameraShakeEnabled(
      cfg.cameraShakeEnabled && this.cameraShakeEnabled && preset.cameraShakeAllowed,
    );
    this.spatialAudio.setAcousticMode(cfg.acousticMode);
    this.vfxPool.setRealisticMode(!cfg.impactVfxEnabled);
    this.fpvRacketViewmodel.setTwoHandEnabled(mode === 'REALISTIC');
    this.shuttleVisualScale =
      mode === 'REALISTIC' ? 1.15 : this.isTouchMode || this.container.clientWidth <= 960 ? 2.0 : 1.5;

    if (!cfg.groundWireframeEnabled) {
      this.assistVisuals.setLandingIndicatorStyle('shadow_only');
      this.aimReticle.visible = false;
    }
    if (!cfg.trailEnabled) {
      this.trailRenderer.clearImmediate();
    }

    for (const av of Object.values(this.avatars)) {
      av.setRimLightEnabled?.(cfg.rimLightEnabled);
      av.setUseGlbSkin?.(mode === 'REALISTIC');
    }

    const activeWeapon = cfg.specialWeaponsEnabled ? this.equippedArcadeWeaponId : null;
    this.avatars.playerA1.setArcadeWeapon?.(activeWeapon);
    this.fpvRacketViewmodel.setArcadeWeapon(activeWeapon);
  }

  public getPlayMode(): GamePlayMode {
    return this.playMode;
  }

  public applyArenaTheme(themeId: ArenaThemeId): void {
    this.arena.applyTheme(themeId);
  }

  public setArcadeEquipment(weaponId: ArcadeWeaponId | null, ultimateId: ArcadeUltimateId): void {
    this.equippedArcadeWeaponId = weaponId;
    this.match.setEquipment({
      racketId: this.racketModelId,
      applyRacketMods: true,
      arcadeWeaponId: weaponId,
      ultimateId,
    });
    const cfg = getMatchExperienceConfig(this.playMode);
    const activeWeapon = cfg.specialWeaponsEnabled ? weaponId : null;
    this.avatars.playerA1.setArcadeWeapon?.(activeWeapon);
    this.fpvRacketViewmodel.setArcadeWeapon(activeWeapon);
  }

  public setWorkshopInspectItem(kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId): void {
    this.racketRack.setInspectedItem(kind, id);
  }

  public rotateWorkshopInspect(deltaX: number, deltaY: number): void {
    this.racketRack.rotateBy(deltaX * 0.012, deltaY * 0.008);
  }

  public playStringPluckPreview(tensionLbs: number): void {
    this.spatialAudio.setStringTensionLbs(tensionLbs);
    this.spatialAudio.playStringPluck(tensionLbs);
    this.racketRack.triggerPluckFlash();
  }

  public triggerHumanUltimate(): boolean {
    const ok = this.match.triggerHumanUltimate();
    if (ok) {
      this.emitHudNow();
    }
    return ok;
  }

  public getRendererDrawCalls(): number {
    return this.renderer.info?.render?.calls ?? this.arena.getDrawCallEstimate();
  }

  public setCallbacks(next: OfflineViewportCallbacks): void {
    this.callbacks = next;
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

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.inputManager.cancelActiveCharge();
      this.spatialAudio.suspend();
    } else {
      this.needsDeltaReset = true;
      this.lastFrameMs = performance.now();
    }
  }

  public setUiModalActive(active: boolean): void {
    this.uiModalActive = active;
    if (active) {
      this.inputManager.cancelActiveCharge();
    }
  }

  public isPaused(): boolean {
    return this.paused;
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
    this.avatars.playerA1.setFirstPersonVisibility?.(mode === 'first_person');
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
    const deltaSec = this.needsDeltaReset ? 0 : Math.min(rawFrameMs / 1000, 0.08);
    this.needsDeltaReset = false;
    this.lastFrameMs = nowMs;

    if (this.paused) {
      this.fpvRacketViewmodel.update(0, {
        visible: false,
        isTouchMode: this.isTouchMode,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0,
        isSweetFlash: false,
        isDeadBallOrModal: true,
      });
      this.renderer.render(this.scene, this.cameraRig.camera);
      return;
    }

    // M9 Living Arena 3D Lobby & One-Shot Workshop/Tour Camera Glides (Zero WebGLRenderer rebuild)
    if (this.stageMode !== 'MATCH') {
      this.lobbyWarmupClock += deltaSec;
      this.racketRack.update(deltaSec);
      this.arena.updateAtmosphere(deltaSec, { x: 0, y: 0, z: 1.0 });
      this.aimReticle.visible = false;
      this.shuttleDropRing.visible = false;
      this.assistVisuals.hideAll();
      this.vfxPool.syncMirageShuttles(null, { x: 0, y: 0, z: 1 }, 0, 1);

      // Live athlete warm-up rally on court behind lobby UI
      const t = this.lobbyWarmupClock;
      this.avatars.playerA1.root.visible = true;
      this.avatars.playerB1.root.visible = true;
      this.avatars.playerA2.root.visible = false;
      this.avatars.playerB2.root.visible = false;
      this.avatars.playerA1.setFirstPersonVisibility?.(false);
      this.avatars.playerA1.setBadgeVisible?.(false);
      this.avatars.playerB1.setBadgeVisible?.(false);

      const shuttleX = Math.sin(t * 1.4) * 1.1;
      const shuttleZ = Math.sin(t * 2.1) * 3.8;
      const shuttleY = 1.65 + Math.abs(Math.cos(t * 2.1)) * 2.2;
      const sPos = { x: shuttleX, y: shuttleY, z: shuttleZ };
      this.shuttleMesh.position.set(sPos.x, sPos.y, sPos.z);
      this.shuttleMesh.scale.setScalar(this.playMode === 'REALISTIC' ? 1.15 : 1.45);
      applyShuttleOrientation(this.shuttleMesh, { x: 0, y: Math.cos(t * 2.1) * 0.2, z: shuttleZ > 0 ? 1 : -1 }, t * 18);

      this.avatars.playerA1.update(
        {
          ...this.match.getHumanPlayer(),
          position: { x: Math.sin(t * 1.1) * 1.2, y: 0, z: -3.2 + Math.cos(t * 0.8) * 0.6 },
          velocity: { x: Math.cos(t * 1.1) * 1.3, y: 0, z: -Math.sin(t * 0.8) * 0.5 },
          isAirborne: false,
          action: 'normal',
          swingTimer: Math.sin(t * 2.1) < -0.92 ? 0.14 : 0,
          isHoldingSwing: false,
        },
        deltaSec,
        { shuttlePos: sPos, roleBadge: 'none' },
      );
      this.avatars.playerB1.update(
        {
          ...this.match.getAIPlayer(),
          position: { x: -Math.sin(t * 1.05) * 1.15, y: 0, z: 3.1 - Math.cos(t * 0.75) * 0.55 },
          velocity: { x: -Math.cos(t * 1.05) * 1.2, y: 0, z: Math.sin(t * 0.75) * 0.5 },
          isAirborne: false,
          action: 'normal',
          swingTimer: Math.sin(t * 2.1) > 0.92 ? 0.14 : 0,
          isHoldingSwing: false,
        },
        deltaSec,
        { shuttlePos: sPos, roleBadge: 'none' },
      );

      if (this.stageMode === 'LOBBY_WORKSHOP') {
        // Offset target right slightly so the 1.28x tilted racket centers in the left 52% Armory stage (~70% height)
        this.cameraRig.applyCinematicPose(
          { x: -2.42, y: 1.44, z: -1.78 },
          { x: -3.96, y: 1.18, z: -3.38 },
          38,
          deltaSec,
          0.26,
        );
      } else if (this.stageMode === 'LOBBY_TOUR') {
        this.cameraRig.applyCinematicPose(
          { x: Math.sin(t * 0.18) * 1.6, y: 9.2, z: -13.6 },
          { x: 0, y: 0.6, z: 0.8 },
          50,
          deltaSec,
          0.32,
        );
      } else {
        this.cameraRig.applyCinematicPose(
          { x: 3.8 + Math.sin(t * 0.22) * 0.65, y: 2.35, z: -8.6 },
          { x: -0.4, y: 1.25, z: 0.8 },
          46,
          deltaSec,
          0.35,
        );
      }
      this.renderer.render(this.scene, this.cameraRig.camera);
      return;
    }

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
    const modeCfg = getMatchExperienceConfig(this.playMode);
    const ultEvt = this.match.consumeUltimateActivatedEvent();
    if (ultEvt && modeCfg.impactVfxEnabled) {
      this.vfxPool.spawnUltimateBurst(this.match.getShuttle().position, ultEvt.id);
      if (modeCfg.hitStopEnabled) {
        this.visualHitstopRemainingSec = 0.04;
      }
      if (modeCfg.cameraShakeEnabled && this.cameraShakeEnabled && preset.cameraShakeAllowed) {
        this.cameraRig.triggerImpactPunch(1.0);
      }
      void triggerHaptic('heavy');
    }
    for (const evt of this.match.consumeAudioEvents()) {
      this.spatialAudio.dispatchEvent(evt);
      if (evt.type === 'hit') {
        if (modeCfg.trailEnabled) {
          this.trailRenderer.notifyStrike();
        }
        const isUltraHeavy = evt.speedMs >= 105.5; // >= 380 km/h
        const isHeavyAttack =
          isUltraHeavy ||
          (evt.quality === 'sweet_spot' &&
            (evt.shotCategory === 'smash' ||
              evt.shotCategory === 'jump_smash' ||
              evt.shotCategory === 'net_kill' ||
              evt.speedMs > 55));
        this.lastHitWasHeavySmash = isHeavyAttack;
        if (isHeavyAttack) {
          void triggerHaptic('heavy');
          if (preset.vfxEnabled && modeCfg.impactVfxEnabled) {
            this.vfxPool.spawnHitPulse(evt.pos, true, false, undefined, true);
          }
          if (modeCfg.cameraShakeEnabled && this.cameraShakeEnabled && preset.cameraShakeAllowed) {
            this.cameraRig.triggerImpactPunch(
              isUltraHeavy || evt.shotCategory === 'jump_smash' ? 1.0 : 0.78,
            );
          }
          if (modeCfg.hitStopEnabled) {
            // Render-layer-only micro-hitstop (40 ms, within 35–45 ms); 240 Hz physics runs untouched
            this.visualHitstopRemainingSec = isUltraHeavy ? 0.042 : 0.038;
          }
        } else if (evt.shotCategory === 'net_drop' || evt.shotCategory === 'net_tumble') {
          void triggerHaptic('light');
        } else {
          void triggerHaptic('medium');
        }
      } else if (evt.type === 'squeak' && preset.vfxEnabled && modeCfg.impactVfxEnabled) {
        this.vfxPool.spawnShoeScuff(evt.pos, evt.intensity);
        this.vfxPool.spawnFloorDust(evt.pos, 6);
      } else if (evt.type === 'verdict') {
        void triggerHaptic('heavy');
      }
    }
    for (const ripple of this.match.consumeGroundRipples()) {
      if (preset.vfxEnabled && modeCfg.impactVfxEnabled) {
        this.vfxPool.spawnGroundRipple(ripple.pos, ripple.inBounds);
      }
    }
    this.vfxPool.update(deltaSec, this.cameraRig.camera);

    const hud = this.match.getHUDState();
    this.arena.updateAtmosphere(deltaSec, { x: 0, y: 0, z: hud.windZ });
    if (
      modeCfg.crowdWaveEnabled &&
      hud.phase !== this.lastPointPhaseSeen &&
      (hud.phase === 'POINT_SCORED' ||
        hud.phase === 'CHALLENGE_WINDOW' ||
        hud.phase === 'GAME_END_SUMMARY' ||
        hud.phase === 'MATCH_OVER')
    ) {
      if (
        this.lastHitWasHeavySmash ||
        hud.lastPointUsedUltimate ||
        hud.phase === 'GAME_END_SUMMARY' ||
        hud.phase === 'MATCH_OVER'
      ) {
        this.arena.triggerCrowdWave();
        this.spatialAudio.playCrowdCheer(0.88);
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
      this.arena.setServiceBoxHighlight(null);
      this.aimReticle.visible = false;
      this.shuttleDropRing.visible = false;
      this.assistVisuals.hideAll();
      // M9.2: Hide ALL players & rackets during Hawk-Eye close-up so nothing blocks landing/line view
      for (const slot of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
        this.avatars[slot].setBadgeVisible?.(false);
        this.avatars[slot].setFirstPersonVisibility?.(true);
        this.avatars[slot].root.visible = false;
      }
      this.fpvRacketViewmodel.update(deltaSec, {
        visible: false,
        isTouchMode: this.isTouchMode,
        isCharging: false,
        chargeLevel: 0,
        swingTimer: 0,
        isSweetFlash: false,
        isDeadBallOrModal: true,
      });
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
      if (hud.phase === 'SERVE_READY') {
        const rsNow = this.match.getRuleState();
        const serverTeam = rsNow.server;
        const receiverSide = (serverTeam === 'playerA' ? 1 : -1) * (rsNow.sidesSwapped ? -1 : 1) as 1 | -1;
        this.arena.setServiceBoxHighlight({
          targetSide: receiverSide,
          serviceCourt: rsNow.scores[serverTeam] % 2 === 0 ? 'right' : 'left',
          matchMode,
        });
      } else {
        this.arena.setServiceBoxHighlight(null);
      }
      this.aimReticle.visible = modeCfg.groundWireframeEnabled;
      this.shuttleDropRing.visible = false;
      this.shuttleMesh.scale.setScalar(this.shuttleVisualScale);

      const shuttle = this.match.getShuttle();
      this.vfxPool.syncMirageShuttles(
        hud.mirageClonePositions ?? hud.mirageDecoyPositions ?? null,
        shuttle.noseAxis,
        this.match.getAxialSpinAngle(),
        this.shuttleVisualScale,
      );
      const roster = this.match.getRosterPlayers();
      const activeSet = new Set(roster.map((r) => r.slot));

      const isFpv = this.cameraRig.getMode() === 'first_person';
      const showBadges = shouldShowOverheadNameBadges(matchMode, hud.phase, this.uiModalActive);
      for (const slot of ['playerA1', 'playerA2', 'playerB1', 'playerB2'] as const) {
        this.avatars[slot].setFirstPersonVisibility?.(isFpv && slot === 'playerA1');
        this.avatars[slot].setBadgeVisible?.(showBadges);
        this.avatars[slot].root.visible = activeSet.has(slot) && !(isFpv && slot === 'playerA1');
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
        this.match.getTrailPoints(),
        [],
        [],
        {
          showTrail: modeCfg.trailEnabled && hud.phase === 'IN_RALLY',
          showAfterimages: false,
          showHistory: false,
          shuttleScale: this.shuttleVisualScale,
          maxGhosts: preset.maxGhosts,
          trailDensity: preset.trailDensity,
          shotTint,
          isSweetSmash:
            modeCfg.trailEnabled &&
            hud.lastHitFeedback?.quality === 'sweet_spot' &&
            shotTint === 'smash',
          isMeteorUltimate:
            modeCfg.trailEnabled && hud.activeUltimate?.id === 'METEOR_SMASH',
          isUltraHeavySmash:
            modeCfg.trailEnabled &&
            (hud.lastHitFeedback?.launchSpeedKmh ?? 0) >= 380 &&
            shotTint === 'smash',
        },
        deltaSec,
      );

      const updatedHuman = this.match.getHumanPlayer();
      const myTeamHitLast =
        hud.lastHitFeedback !== null
          ? slotToTeam(hud.lastHitFeedback.hitterSlotId ?? 'playerA1') === 'playerA'
          : hud.server === 'human';
      const assistOut = this.match.getLastAssistOutput();
      this.assistVisuals.update({
        shuttlePos: shuttle.position,
        playerPos: updatedHuman.position,
        assist: assistOut,
        myTeamHitLast,
        isRallyActive: hud.phase === 'IN_RALLY',
        deltaSec,
      });

      const isServingSelf = hud.phase === 'SERVE_READY' && hud.isHumanTurnToServe;
      this.fpvRacketViewmodel.update(deltaSec, {
        visible: isFpv && !this.paused,
        isTouchMode: this.isTouchMode,
        isCharging: hud.isHoldingSwing,
        chargeLevel: hud.holdChargeRatio,
        swingTimer: updatedHuman.swingTimer,
        isSweetFlash: Boolean(
          hud.lastHitFeedback &&
            hud.lastHitFeedback.hitter === 'human' &&
            hud.lastHitFeedback.quality === 'sweet_spot' &&
            hud.lastHitFeedback.ageSec < 0.14,
        ),
        isDeadBallOrModal:
          this.uiModalActive ||
          (hud.phase !== 'IN_RALLY' && !isServingSelf) ||
          (hud.phase === 'IN_RALLY' && shuttle.isGrounded),
        isServing: isServingSelf,
        swingStyle:
          hud.holdShotCategory === 'TRANSITION_NET'
            ? 'net_touch'
            : shuttle.position.x * facingSign < -0.35
              ? 'backhand'
              : 'forehand',
        isLowDefense: shuttle.position.y < 1.1 && hud.phase === 'IN_RALLY',
      });

      this.cameraRig.updateSmart(deltaSec, {
        shuttlePos: shuttle.position,
        shuttleVelY: shuttle.velocity.y,
        playerPos: updatedHuman.position,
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
    this.disposed = true;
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
    this.racketRack.dispose();
    this.arena.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
