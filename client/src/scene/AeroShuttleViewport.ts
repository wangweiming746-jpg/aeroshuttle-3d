import {
  predictShuttleLookahead,
  type FootworkAssistMode,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import {
  cycleFootworkAssistMode,
  FOOTWORK_ASSIST_PRESETS,
} from '../assist/footworkAssist.js';
import type { CameraMode, LauncherParams, TimeScale } from '../sandbox/launcherConfig.js';
import { SandboxController, type SandboxTelemetry } from '../sandbox/sandboxController.js';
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
import { disposeObject3D } from './objectPool.js';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';
import { TrailRenderer } from './trailRenderer.js';
import { PerfTracker, type PerfMetrics } from '../utils/perfTracker.js';

export interface ViewportVisualSettings {
  showTrail: boolean;
  showAfterimages: boolean;
  showHistory: boolean;
  shuttleScale: number;
}

export interface ViewportCallbacks {
  onTelemetry: (
    telemetry: SandboxTelemetry,
    fps: number,
    camTelemetry?: SmartCameraTelemetry,
    perf?: PerfMetrics,
  ) => void;
}

export class AeroShuttleViewport {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly arena: ArenaObjects;
  private readonly shuttleMesh: THREE.Group;
  private readonly trailRenderer: TrailRenderer;
  private readonly assistVisuals: FootworkAssistVisuals;
  private readonly perfTracker = new PerfTracker();
  private readonly inspectFillLight: THREE.PointLight;
  private inspectSpinAngle = 0;
  private assistMode: FootworkAssistMode = 'standard';
  private qualityTier: GraphicsQualityTier;
  public readonly controller: SandboxController;

  private visualSettings: ViewportVisualSettings = {
    showTrail: true,
    showAfterimages: true,
    showHistory: false,
    shuttleScale: 1.5,
  };

  private rafId = 0;
  private lastFrameMs = 0;
  private lastTelemetryMs = 0;
  private fpsFrames = 0;
  private fpsWindowStartMs = 0;
  private currentFps = 60;
  private readonly resizeObserver: ResizeObserver;
  private readonly callbacks: ViewportCallbacks;

  constructor(container: HTMLElement, callbacks: ViewportCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.controller = new SandboxController();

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

    this.scene = new THREE.Scene();

    this.cameraRig = new CameraRig(this.renderer.domElement, width / height);
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      this.cameraRig.setMobileMode(true);
    }
    this.arena = buildBwfArena(this.scene, this.renderer);
    applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, this.qualityTier);
    this.arena.applyQualityPreset(
      initialPreset.textureAnisotropy,
      initialPreset.shadowRadius,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    this.arena.updateLauncherRig(this.controller.getParams());

    this.shuttleMesh = createShuttlecockGroup({ ghost: false });
    this.scene.add(this.shuttleMesh);
    this.trailRenderer = new TrailRenderer(this.scene);
    this.assistVisuals = new FootworkAssistVisuals(this.scene);
    this.inspectFillLight = new THREE.PointLight(0xffffff, 1.4, 2.5);
    this.inspectFillLight.visible = false;
    this.scene.add(this.inspectFillLight);

    this.resizeObserver = new ResizeObserver(this.handleViewportResize);
    this.resizeObserver.observe(container);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleViewportResize);
      window.addEventListener('orientationchange', this.handleViewportResize);
      window.visualViewport?.addEventListener('resize', this.handleViewportResize);
    }

    this.syncSceneMeshes();
    this.lastFrameMs = performance.now();
    this.fpsWindowStartMs = this.lastFrameMs;
    this.lastTelemetryMs = this.lastFrameMs;
    this.rafId = requestAnimationFrame(this.loop);
  }

  public setVisualSettings(next: Partial<ViewportVisualSettings>): void {
    this.visualSettings = { ...this.visualSettings, ...next };
    this.syncSceneMeshes();
  }

  public getVisualSettings(): ViewportVisualSettings {
    return { ...this.visualSettings };
  }

  private readonly handleViewportResize = (): void => {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.cameraRig.setMobileMode(w <= 960);
    this.cameraRig.resize(w, h);
  };

  public setCameraMode(mode: CameraMode): void {
    this.cameraRig.setMode(mode);
  }

  public setGraphicsQuality(tier: GraphicsQualityTier): void {
    this.qualityTier = tier;
    saveGraphicsQuality(tier);
    const applied = applyGraphicsQualityToRenderer(this.renderer, this.arena.keyLight, tier);
    this.arena.applyQualityPreset(
      applied.textureAnisotropy,
      applied.shadowRadius,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
  }

  public getGraphicsQuality(): GraphicsQualityTier {
    return this.qualityTier;
  }

  public getCameraMode(): CameraMode {
    return this.cameraRig.getMode();
  }

  public getAssistMode(): FootworkAssistMode {
    return this.assistMode;
  }

  public cycleAssistMode(): FootworkAssistMode {
    this.assistMode = cycleFootworkAssistMode(this.assistMode);
    this.syncSceneMeshes();
    return this.assistMode;
  }

  public setAssistMode(mode: FootworkAssistMode): void {
    this.assistMode = mode;
    this.syncSceneMeshes();
  }

  public setTimeScale(scale: TimeScale): void {
    this.controller.setTimeScale(scale);
    this.emitTelemetryNow();
  }

  public updateParams(next: Partial<LauncherParams>): void {
    this.controller.setParams(next);
    this.arena.updateLauncherRig(this.controller.getParams());
    this.syncSceneMeshes();
    this.emitTelemetryNow();
  }

  public fire(overrideParams?: Partial<LauncherParams>): void {
    this.arena.clearLandingMarker();
    this.controller.fire(overrideParams);
    this.arena.updateLauncherRig(this.controller.getParams());
    this.syncSceneMeshes();
    this.emitTelemetryNow();
  }

  public reset(clearHistory = false): void {
    this.arena.clearLandingMarker();
    this.controller.reset(clearHistory);
    this.syncSceneMeshes();
    this.emitTelemetryNow();
  }

  public togglePause(): boolean {
    const paused = this.controller.togglePause();
    this.emitTelemetryNow();
    return paused;
  }

  public stepSingleTick(): void {
    this.controller.stepSingleTick();
    this.syncSceneMeshes();
    this.emitTelemetryNow();
  }

  private syncSceneMeshes(): void {
    const state = this.controller.getState();
    const isInspect = this.cameraRig.getMode() === 'inspect';
    const running = this.controller.getTelemetry().isRunning && !this.controller.getTelemetry().isPaused;

    this.shuttleMesh.position.set(state.position.x, state.position.y, state.position.z);
    // Strict 1.0x real BWF scale during 360° close-up inspection
    this.shuttleMesh.scale.setScalar(isInspect ? 1.0 : this.visualSettings.shuttleScale);

    if (isInspect && !running) {
      // Gentle showcase presentation showing cork, 16 feathers & 2 binding rings from every angle
      const showcaseAxis = { x: 0.42, y: -0.32, z: 0.85 };
      applyShuttleOrientation(this.shuttleMesh, showcaseAxis, this.inspectSpinAngle);
    } else {
      applyShuttleOrientation(this.shuttleMesh, state.noseAxis, this.controller.getAxialSpinAngle());
    }

    this.inspectFillLight.visible = isInspect;
    if (isInspect) {
      this.inspectFillLight.position.set(
        state.position.x + 0.35,
        state.position.y + 0.45,
        state.position.z + 0.35,
      );
    }

    const impact = this.controller.getGroundImpact();
    if (impact) {
      this.arena.setLandingMarker(
        impact.position.x,
        impact.position.z,
        impact.doublesCall.inBounds,
      );
    }

    const preset = GRAPHICS_QUALITY_PRESETS[this.qualityTier];
    this.trailRenderer.sync(
      this.controller.getTrailPoints(),
      this.controller.getPreviousTrails(),
      this.controller.getGhostSnapshots(),
      isInspect
        ? {
            showTrail: false,
            showAfterimages: false,
            showHistory: false,
            shuttleScale: 1.0,
          }
        : {
            ...this.visualSettings,
            maxGhosts: preset.maxGhosts,
            trailDensity: preset.trailDensity,
          },
    );

    const showLookahead = !isInspect && FOOTWORK_ASSIST_PRESETS[this.assistMode].showVisuals;
    let overrideLanding = null;
    if (showLookahead && !state.isGrounded && state.velocity.z > 0.25) {
      const look = predictShuttleLookahead(state, 1);
      overrideLanding = look.landingPos;
    }
    this.assistVisuals.update({
      shuttlePos: state.position,
      assist: null,
      overrideLandingPos: overrideLanding,
    });
  }

  private emitTelemetryNow(): void {
    this.callbacks.onTelemetry(
      this.controller.getTelemetry(),
      this.currentFps,
      this.cameraRig.getTelemetry(),
      this.perfTracker.getMetrics(this.renderer),
    );
  }

  private readonly loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawFrameMs = nowMs - this.lastFrameMs;
    const deltaSec = Math.min(rawFrameMs / 1000, 0.1);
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

    if (this.cameraRig.getMode() === 'inspect') {
      this.inspectSpinAngle += deltaSec * 0.65;
    }
    this.controller.update(deltaSec);
    this.syncSceneMeshes();
    const shuttleState = this.controller.getState();
    const lp = this.controller.getParams();
    this.cameraRig.updateSmart(deltaSec, {
      shuttlePos: shuttleState.position,
      shuttleVelY: shuttleState.velocity.y,
      playerPos: { x: lp.launchX, y: 0, z: lp.launchZ },
      isDeadBall: !this.controller.getTelemetry().isRunning,
    });
    this.renderer.render(this.scene, this.cameraRig.camera);

    if (nowMs - this.lastTelemetryMs >= 50) {
      this.lastTelemetryMs = nowMs;
      this.emitTelemetryNow();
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
    disposeObject3D(this.shuttleMesh);
    this.trailRenderer.dispose();
    this.assistVisuals.dispose();
    this.inspectFillLight.dispose();
    this.arena.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
