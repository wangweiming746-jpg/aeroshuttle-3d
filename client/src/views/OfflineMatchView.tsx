import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  ARCADE_ULTIMATE_CATALOG,
  getMatchExperienceConfig,
  normalizeAiDifficulty,
  type AiDifficulty,
  type CareerStageSpec,
  type FootworkAssistMode,
  type GamePlayMode,
  type HitQuality,
  type LineJudgeMode,
  type MatchMode,
  type PlayerProfile,
  type RacketModelId,
  type RulePresetId,
  type WorldTourStopSpec,
} from '@aeroshuttle/shared';
import type { MatchSettlementResult, ProfileService } from '../profile/LocalProfileRepository.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArenaWindBadge, computeRelativeWind } from '../components/ArenaWindBadge.js';
import { ChargeArcHUD } from '../components/ChargeArcHUD.js';
import { HawkEyePromptBar } from '../components/HawkEyePromptBar.js';
import { PerformancePanel } from '../components/PerformancePanel.js';
import { ProRacketShowcase } from '../components/ProRacketShowcase.js';
import { SmashSpeedBanner } from '../components/SmashSpeedBanner.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import {
  IconExitFullscreen,
  IconFullscreen,
  IconPause,
  IconSettings,
} from '../components/UiIcons.js';
import {
  type InputDeviceMode,
  type InputModePreference,
  TouchInputController,
  detectInitialInputDeviceMode,
  loadInputModePreference,
  resolveEffectiveInputMode,
  saveInputModePreference,
} from '../input/TouchInputController.js';
import { enterFullscreenLandscape, triggerHaptic } from '../platform/NativeBridge.js';
import { AppLifecycleManager } from '../platform/AppLifecycleManager.js';
import {
  type GraphicsQualityTier,
  QUALITY_TIER_LABELS,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';
import {
  type FirstPersonRacketMode,
  loadFirstPersonRacketMode,
} from '../scene/FirstPersonRacketViewmodel.js';
import {
  type LandingIndicatorStyle,
  loadLandingIndicatorStyle,
} from '../scene/footworkAssistVisuals.js';
import { loadAiDifficulty, saveAiDifficulty } from '../utils/aiDifficultyStorage.js';
import {
  type ActiveModal,
  canShowOverheadIndicator,
  deriveCanRenderChargeBar,
  deriveHudVisibility,
} from '../utils/hudState.js';
import type { PerfMetrics } from '../utils/perfTracker.js';
import { ToastController, type ToastMessage } from '../utils/toastManager.js';
import { formatStageStatus, formatUiText } from '../utils/uiCopy.js';
import { formatAssistModeLabel } from '../assist/footworkAssist.js';
import {
  formatShotCategoryLabel,
  type MatchHUDState,
} from '../match/offlineMatchController.js';
import type { CameraMode } from '../sandbox/launcherConfig.js';
import {
  loadCameraShakeEnabled,
  saveCameraShakeEnabled,
  type SmartCameraTelemetry,
} from '../scene/cameraRig.js';
import { loadStringTensionLbs } from '../audio/BwfBlastAudioEngine.js';
import { loadEquippedRacketId } from '../scene/ProRacketBuilder.js';
import { OfflineMatchViewport } from '../scene/OfflineMatchViewport.js';

export function formatHawkEyeCallLabel(
  trueInBounds: boolean,
  absDistanceToLineMm: number,
): string {
  if (!trueInBounds) {
    return '出界 OUT';
  }
  return absDistanceToLineMm <= 40 ? '壓線 IN' : '界內 IN';
}

export interface OfflineMatchViewProps {
  initialMatchMode?: MatchMode;
  initialAiDifficulty?: AiDifficulty;
  initialPlayMode?: GamePlayMode;
  sharedViewport?: OfflineMatchViewport | null;
  tourStop?: WorldTourStopSpec | null;
  careerStage?: CareerStageSpec | null;
  profileService?: ProfileService;
  onProfileChange?: (next: PlayerProfile) => void;
  onSwitchMode: (mode: 'lobby' | 'sandbox') => void;
}

const INITIAL_HUD: MatchHUDState = {
  phase: 'SERVE_READY',
  matchMode: 'singles',
  server: 'human',
  activeServerSlot: 'playerA1',
  activeReceiverSlot: 'playerB1',
  isHumanTurnToServe: true,
  doublesCourtSide: {
    playerA1: 'right',
    playerA2: 'left',
    playerB1: 'right',
    playerB2: 'left',
  },
  rulePresetId: 'BWF_21',
  ruleLabel: 'BWF 21 分制',
  lineJudgeMode: 'realistic',
  egregiousErrorRate: 0.0005,
  currentGame: 1,
  humanGamesWon: 0,
  aiGamesWon: 0,
  humanScore: 0,
  aiScore: 0,
  humanChallenges: 2,
  aiChallenges: 2,
  sidesSwapped: false,
  windZ: 1.2,
  rallyCount: 0,
  gameLongestRally: 0,
  pointBanner: '輪到你發球（右發球區）：左鍵偷發／中鍵高遠／右鍵短發',
  lineJudgeAnnouncement: null,
  challengeWindowSecRemaining: 0,
  canHumanChallenge: false,
  lastPoint: null,
  lastLineCall: null,
  hawkEyeReplay: null,
  intervalBanner: null,
  gameEndSummary: null,
  matchEndSummary: null,
  matchWinner: null,
  humanBurstStamina: 100,
  humanFatigue: 0,
  splitStepStatus: 'none',
  splitStepBoostMs: 0,
  footworkAction: 'normal',
  recoveryRatio: 0,
  isHoldingSwing: false,
  holdChargeRatio: 0,
  holdShotCategory: null,
  previewContextualShot: null,
  holdPreviewLabel: null,
  holdGoldenRange: [0.85, 0.94],
  holdChargeZone: 'controllable',
  lastHitFeedback: null,
  shuttleSpeedKmh: 0,
  aiDifficulty: 'INTERMEDIATE',
  gamepadConnected: false,
  assistMode: 'standard',
  autoSplitEnabled: true,
  doublesOwnership: null,
};

function qualityMeta(q: HitQuality): { label: string; className: string } {
  if (q === 'sweet_spot') {
    return { label: '★ 甜區 SWEET SPOT', className: 'quality-sweet' };
  }
  if (q === 'off_center') {
    return { label: '◆ 偏心 OFF-CENTER', className: 'quality-off' };
  }
  return { label: '✕ 框球 FRAME HIT', className: 'quality-frame' };
}

function ChallengePips({ count, total = 2 }: { count: number; total?: number }) {
  return (
    <span className="challenge-pips" title={`剩餘鷹眼次數：${count}/${total}`}>
      {Array.from({ length: total }).map((_, idx) => (
        <span key={idx} className={`pip ${idx < count ? 'pip-active' : 'pip-used'}`} />
      ))}
    </span>
  );
}

export function OfflineMatchView({
  initialMatchMode = 'singles',
  initialAiDifficulty,
  initialPlayMode = 'REALISTIC',
  sharedViewport = null,
  tourStop = null,
  careerStage = null,
  profileService,
  onProfileChange,
  onSwitchMode,
}: OfflineMatchViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<OfflineMatchViewport | null>(sharedViewport);
  const activePlayMode: GamePlayMode = tourStop?.playMode ?? careerStage?.playMode ?? initialPlayMode;
  const modeCfg = getMatchExperienceConfig(activePlayMode);
  const [settlement, setSettlement] = useState<MatchSettlementResult | null>(null);
  const settledMatchRef = useRef<boolean>(false);

  const [hud, setHud] = useState<MatchHUDState>(() => ({
    ...INITIAL_HUD,
    matchMode: initialMatchMode,
  }));
  const [camTelemetry, setCamTelemetry] = useState<SmartCameraTelemetry>({
    shuttleHeightM: 1.0,
    fovDeg: 52,
    shuttleNdcX: 0,
    shuttleNdcY: 0,
    playerFeetNdcY: -0.5,
    pullBackM: 0,
    pitchDeg: -10,
  });
  const [fps, setFps] = useState<number>(60);
  const [cameraMode, setCameraMode] = useState<CameraMode>(modeCfg.defaultCameraMode);
  const [difficulty, setDifficulty] = useState<AiDifficulty>(() =>
    normalizeAiDifficulty(initialAiDifficulty ?? loadAiDifficulty()),
  );
  const [landingStyle, setLandingStyle] = useState<LandingIndicatorStyle>(() =>
    loadLandingIndicatorStyle(),
  );
  const [fpvRacketMode, setFpvRacketMode] = useState<FirstPersonRacketMode>(() =>
    loadFirstPersonRacketMode(),
  );
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const toastController = useMemo(() => new ToastController(2000), []);
  const [toastMsg, setToastMsg] = useState<ToastMessage | null>(null);
  const lastAnnouncementRef = useRef<string | null>(null);
  const prevWindSignRef = useRef<number | null>(null);
  const [windPulse, setWindPulse] = useState<boolean>(false);
  const [draftMatchMode, setDraftMatchMode] = useState<MatchMode>(initialMatchMode);
  const [draftRulePreset, setDraftRulePreset] = useState<RulePresetId>('BWF_21');
  const [draftLineJudgeMode, setDraftLineJudgeMode] = useState<LineJudgeMode>('realistic');
  const [draftEgregiousRate, setDraftEgregiousRate] = useState<number>(0.0005);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const settingsBodyRef = useRef<HTMLDivElement | null>(null);
  const [settingsHasMoreBelow, setSettingsHasMoreBelow] = useState<boolean>(true);
  const updateSettingsScrollHint = () => {
    const el = settingsBodyRef.current;
    if (!el) return;
    setSettingsHasMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  };
  const [initialDeviceIsTouch] = useState<boolean>(() => detectInitialInputDeviceMode() === 'TOUCH');
  const [runtimeDeviceMode, setRuntimeDeviceMode] = useState<InputDeviceMode>(() =>
    detectInitialInputDeviceMode(),
  );
  const [inputPref, setInputPref] = useState<InputModePreference>(() => loadInputModePreference());
  const [qualityTier, setQualityTier] = useState<GraphicsQualityTier>(() => loadGraphicsQuality());
  const touchController = useMemo(() => new TouchInputController(), []);
  const touchActive =
    inputPref === 'touch'
      ? true
      : inputPref === 'desktop'
        ? false
        : runtimeDeviceMode === 'TOUCH';
  const isPureMobileTouch = initialDeviceIsTouch && touchActive;
  const [showKeyGuide, setShowKeyGuide] = useState<boolean>(
    () => !touchActive && (typeof window === 'undefined' || window.innerWidth >= 900),
  );
  const [isCompactMobile, setIsCompactMobile] = useState<boolean>(
    () =>
      resolveEffectiveInputMode(loadInputModePreference()) === 'touch' ||
      (typeof window !== 'undefined' && (window.innerWidth <= 960 || window.innerHeight <= 540)),
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );
  const [shuttleScale, setShuttleScale] = useState<number>(() =>
    resolveEffectiveInputMode(loadInputModePreference()) === 'touch' ||
    (typeof window !== 'undefined' && (window.innerWidth <= 960 || window.innerHeight <= 540))
      ? 2.0
      : 1.5,
  );

  useEffect(() => {
    const syncCompact = () => {
      const compact =
        touchActive ||
        (typeof window !== 'undefined' && (window.innerWidth <= 960 || window.innerHeight <= 540));
      setIsCompactMobile(compact);
    };
    syncCompact();
    const onFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('resize', syncCompact);
    window.addEventListener('orientationchange', syncCompact);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      window.removeEventListener('resize', syncCompact);
      window.removeEventListener('orientationchange', syncCompact);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [touchActive]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      } else {
        await enterFullscreenLandscape();
      }
    } catch {
      // ignore fullscreen denial in restricted browsers
    }
  };

  const [volume, setVolume] = useState<number>(0.75);
  const [muted, setMuted] = useState<boolean>(false);
  const [stringTensionLbs, setStringTensionLbs] = useState<number>(() => loadStringTensionLbs());
  const [racketModelId, setRacketModelId] = useState<RacketModelId>(() => loadEquippedRacketId());
  const [cameraShakeEnabled, setCameraShakeEnabled] = useState<boolean>(() => loadCameraShakeEnabled());
  const [smashBanner, setSmashBanner] = useState<{ speedKmh: number; key: number } | null>(null);
  const lastSmashSeenRef = useRef<string>('');
  const [showPerfPanel, setShowPerfPanel] = useState<boolean>(false);
  const [perfMetrics, setPerfMetrics] = useState<PerfMetrics | null>(null);

  useEffect(() => {
    const unsub = toastController.subscribe(setToastMsg);
    return () => {
      unsub();
      toastController.dispose();
    };
  }, [toastController]);

  useEffect(() => {
    if (hud.phase === 'IN_RALLY' || hud.phase === 'SERVE_READY' || hud.phase === 'MATCH_OVER') {
      toastController.clear();
      lastAnnouncementRef.current = null;
      return;
    }
    const ann = hud.lineJudgeAnnouncement;
    if (ann && ann !== lastAnnouncementRef.current) {
      lastAnnouncementRef.current = ann;
      const clean = formatUiText(ann, ann, touchActive);
      const tone = /出界|掛網|違例|OUT/.test(clean) ? 'warning' : 'info';
      toastController.show(clean, tone);
    }
  }, [hud.phase, hud.lineJudgeAnnouncement, touchActive, toastController]);

  useEffect(() => {
    const callbacks = {
      onHUDUpdate: (nextHud: MatchHUDState, measuredFps: number, nextCam?: SmartCameraTelemetry, nextPerf?: PerfMetrics) => {
        setHud(nextHud);
        setFps(measuredFps);
        if (nextCam) setCamTelemetry(nextCam);
        if (nextPerf) setPerfMetrics(nextPerf);
      },
    };

    const ownsViewport = !sharedViewport;
    let viewport: OfflineMatchViewport;
    if (sharedViewport) {
      viewport = sharedViewport;
      viewport.setCallbacks(callbacks);
    } else {
      const host = hostRef.current;
      if (!host) return;
      viewport = new OfflineMatchViewport(host, callbacks, initialMatchMode);
    }
    viewportRef.current = viewport;
    viewport.setPaused(false);
    viewport.setLandingIndicatorStyle(landingStyle);
    viewport.setFirstPersonRacketMode(fpvRacketMode);
    viewport.setTouchMode(touchActive);

    const prof = profileService?.getProfile();
    if (prof) {
      viewport.setRacketModel(prof.equippedRacketId);
      viewport.setStringTensionLbs(prof.stringTensionLbs);
      viewport.setArcadeEquipment(prof.equippedArcadeWeaponId, prof.equippedUltimateId);
    }

    if (tourStop) {
      viewport.match.configureCustomMatch({
        targetPoints: tourStop.targetPoints,
        bestOfGames: tourStop.bestOfGames,
        aiDifficulty: tourStop.aiDifficulty,
        hawkEyeEnabled: tourStop.hawkEyeEnabled,
        windEnabled: tourStop.windEnabled,
        windStrengthZ: tourStop.windStrengthZ,
        playMode: tourStop.playMode,
        matchMode: initialMatchMode,
      });
      viewport.setPlayMode(tourStop.playMode, tourStop.arenaTheme);
    } else if (careerStage) {
      viewport.match.configureCustomMatch({
        targetPoints: careerStage.targetPoints,
        bestOfGames: careerStage.bestOfGames,
        aiDifficulty: careerStage.aiDifficulty,
        hawkEyeEnabled: careerStage.playMode === 'REALISTIC',
        windEnabled: careerStage.chapter >= 2,
        windStrengthZ: careerStage.chapter === 2 ? 1.2 : careerStage.chapter === 3 ? 1.5 : 0,
        playMode: careerStage.playMode,
        matchMode: initialMatchMode,
      });
      viewport.setPlayMode(careerStage.playMode, careerStage.arenaTheme);
    } else {
      viewport.setPlayMode(activePlayMode);
      viewport.configureMatch('BWF_21', 'realistic', difficulty, initialMatchMode);
      viewport.setPlayMode(activePlayMode);
    }
    viewport.setStageMode('MATCH');
    setCameraMode(modeCfg.defaultCameraMode);
    viewport.setCameraMode(modeCfg.defaultCameraMode);

    const lifecycle = new AppLifecycleManager({
      onBackground: () => {
        viewport.setPaused(true);
        viewport.cancelActiveCharge();
        viewport.suspendAudio();
        touchController.resetAll();
        toastController.clear();
        setIsPaused(true);
      },
      onForeground: () => {
        viewport.resetNextFrameDelta();
      },
    });

    return () => {
      lifecycle.dispose();
      viewport.attachTouchController(null);
      if (ownsViewport) {
        viewport.dispose();
      } else {
        viewport.setStageMode('LOBBY_HOME');
      }
      viewportRef.current = null;
    };
  }, [initialMatchMode, sharedViewport]);

  useEffect(() => {
    viewportRef.current?.attachTouchController(touchActive ? touchController : null);
    viewportRef.current?.setTouchMode(touchActive);
  }, [touchActive, touchController]);

  const toggleTouchPreview = () => {
    setInputPref((prev) => {
      const currentlyTouch =
        prev === 'touch' ? true : prev === 'desktop' ? false : runtimeDeviceMode === 'TOUCH';
      const next: InputModePreference = currentlyTouch ? 'desktop' : 'touch';
      saveInputModePreference(next);
      setRuntimeDeviceMode(next === 'touch' ? 'TOUCH' : 'DESKTOP');
      if (next === 'touch') {
        setShowKeyGuide(false);
      }
      return next;
    });
  };

  const handleCameraChange = (mode: CameraMode) => {
    setCameraMode(mode);
    viewportRef.current?.setCameraMode(mode);
  };

  const handleDifficultyChange = (diff: AiDifficulty) => {
    setDifficulty(diff);
    saveAiDifficulty(diff);
    viewportRef.current?.setAIDifficulty(diff);
  };

  const handleLandingStyleChange = (style: LandingIndicatorStyle) => {
    setLandingStyle(style);
    viewportRef.current?.setLandingIndicatorStyle(style);
  };

  const handleFpvRacketModeChange = (mode: FirstPersonRacketMode) => {
    setFpvRacketMode(mode);
    viewportRef.current?.setFirstPersonRacketMode(mode);
  };

  const handlePauseMatch = () => {
    viewportRef.current?.setPaused(true);
    viewportRef.current?.cancelActiveCharge();
    viewportRef.current?.suspendAudio();
    touchController.resetAll();
    toastController.clear();
    setIsPaused(true);
  };

  const handleResumeMatch = () => {
    viewportRef.current?.resumeAudio();
    viewportRef.current?.setPaused(false);
    setIsPaused(false);
  };

  const handleApplyRulesAndRestart = (
    preset: RulePresetId = draftRulePreset,
    judge: LineJudgeMode = draftLineJudgeMode,
    mMode: MatchMode = draftMatchMode,
    blunderRate: number = draftEgregiousRate,
  ) => {
    setDraftRulePreset(preset);
    setDraftLineJudgeMode(judge);
    setDraftMatchMode(mMode);
    setDraftEgregiousRate(blunderRate);
    viewportRef.current?.configureMatch(preset, judge, difficulty, mMode, blunderRate);
    setShowSettings(false);
  };

  useEffect(() => {
    const onPointerDownSwitch = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        setRuntimeDeviceMode('DESKTOP');
      } else if (e.pointerType === 'touch' && detectInitialInputDeviceMode() === 'TOUCH') {
        setRuntimeDeviceMode('TOUCH');
      }
    };
    window.addEventListener('pointerdown', onPointerDownSwitch);
    return () => window.removeEventListener('pointerdown', onPointerDownSwitch);
  }, []);

  useEffect(() => {
    const curSign = hud.windZ >= 0 ? 1 : -1;
    if (prevWindSignRef.current !== null && prevWindSignRef.current !== curSign) {
      const rel = computeRelativeWind(0, hud.windZ, 1);
      setWindPulse(true);
      toastController.show(`換邊完成：風向反轉為 ${rel.label}`, 'info');
      const timer = setTimeout(() => setWindPulse(false), 1500);
      prevWindSignRef.current = curSign;
      return () => clearTimeout(timer);
    }
    prevWindSignRef.current = curSign;
    return undefined;
  }, [hud.windZ, toastController]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      setRuntimeDeviceMode('DESKTOP');
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Escape') {
        setIsPaused((prev) => {
          const next = !prev;
          if (next) {
            viewportRef.current?.setPaused(true);
            viewportRef.current?.cancelActiveCharge();
            viewportRef.current?.suspendAudio();
            touchController.resetAll();
            toastController.clear();
          } else {
            viewportRef.current?.resumeAudio();
            viewportRef.current?.setPaused(false);
          }
          return next;
        });
      } else if (e.code === 'KeyH') {
        setShowKeyGuide((v) => !v);
      } else if (e.code === 'KeyR') {
        viewportRef.current?.restartServe();
      } else if (e.code === 'KeyV') {
        viewportRef.current?.requestHumanChallenge();
      } else if (e.code === 'KeyG') {
        viewportRef.current?.triggerDebugEdgeShot();
      } else if (e.code === 'KeyL') {
        viewportRef.current?.triggerDebugHighClear();
      } else if (e.code === 'KeyB') {
        viewportRef.current?.cycleAssistMode();
      } else if (e.code === 'KeyT') {
        toggleTouchPreview();
      } else if (e.code === 'KeyO') {
        setShowPerfPanel((v) => !v);
      } else if (e.code === 'KeyM') {
        setMuted((prev) => {
          const next = !prev;
          viewportRef.current?.setAudioMuted(next);
          return next;
        });
      } else if (e.code === 'Space') {
        viewportRef.current?.skipChallengeWindowOrBreak();
      } else if (e.code === 'Digit1') {
        handleCameraChange('chase');
      } else if (e.code === 'Digit2') {
        handleCameraChange('first_person');
      } else if (e.code === 'Digit3') {
        handleCameraChange('broadcast');
      } else if (e.code === 'KeyC') {
        const cur = viewportRef.current?.getCameraMode() ?? 'chase';
        const next: CameraMode =
          cur === 'chase' ? 'first_person' : cur === 'first_person' ? 'broadcast' : 'chase';
        handleCameraChange(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const splitBadge =
    hud.splitStepStatus === 'boost'
      ? { text: `⚡ SPLIT-STEP 加速中 (${hud.splitStepBoostMs} ms)`, cls: 'split-boost' }
      : hud.splitStepStatus === 'hop'
        ? { text: '啟動步騰空…', cls: 'split-hop' }
        : hud.splitStepStatus === 'missed'
          ? { text: '啟動步節奏偏離（沉重）', cls: 'split-missed' }
          : hud.footworkAction === 'lunge'
            ? { text: '跨步救球硬直中', cls: 'split-missed' }
            : hud.footworkAction === 'dive'
              ? { text: '魚躍撲救硬直中', cls: 'split-missed' }
              : {
                  text: formatUiText(
                    '待命（對手擊球瞬間按 Shift / Q）',
                    '待命（對手擊球前點啟動步）',
                    touchActive,
                  ),
                  cls: 'split-idle',
                };

  const activeAiDiff = normalizeAiDifficulty(hud.aiDifficulty);
  const aiBadgeLabel = AI_DIFFICULTY_META[activeAiDiff].capsuleLabel;
  const serviceCourt: 'RIGHT' | 'LEFT' =
    hud.matchMode === 'doubles'
      ? hud.doublesCourtSide[hud.activeServerSlot] === 'left'
        ? 'LEFT'
        : 'RIGHT'
      : (hud.server === 'human' ? hud.humanScore : hud.aiScore) % 2 === 0
        ? 'RIGHT'
        : 'LEFT';
  const stageStatus = formatStageStatus(
    hud.phase,
    hud.isHumanTurnToServe,
    serviceCourt,
    hud.lastLineCall,
    touchActive,
  );

  const lastHit = hud.lastHitFeedback;
  const qMeta = lastHit ? qualityMeta(lastHit.quality) : null;
  const replay = hud.hawkEyeReplay;

  useEffect(() => {
    if (!modeCfg.smashBannerEnabled) {
      setSmashBanner(null);
      return;
    }
    if (
      hud.phase !== 'IN_RALLY' ||
      isPaused ||
      showSettings ||
      mobileMenuOpen
    ) {
      setSmashBanner(null);
      return;
    }
    if (
      lastHit &&
      lastHit.quality === 'sweet_spot' &&
      (lastHit.shotCategory === 'smash' ||
        lastHit.shotCategory === 'jump_smash' ||
        lastHit.shotCategory === 'net_kill') &&
      lastHit.ageSec < 0.25
    ) {
      const sig = `${hud.rallyCount}:${lastHit.launchSpeedKmh.toFixed(1)}:${lastHit.shotCategory}`;
      if (sig !== lastSmashSeenRef.current) {
        lastSmashSeenRef.current = sig;
        setSmashBanner({ speedKmh: lastHit.launchSpeedKmh, key: Date.now() });
        const timer = setTimeout(() => setSmashBanner(null), 1100);
        return () => clearTimeout(timer);
      }
    }
    return undefined;
  }, [lastHit, hud.phase, hud.rallyCount, isPaused, showSettings, mobileMenuOpen, modeCfg.smashBannerEnabled]);

  useEffect(() => {
    if (hud.phase === 'MATCH_OVER' && !settledMatchRef.current && profileService) {
      settledMatchRef.current = true;
      const prof = profileService.getProfile();
      const usedTrial =
        prof.equippedArcadeWeaponId && !prof.unlockedWeapons.includes(prof.equippedArcadeWeaponId)
          ? prof.equippedArcadeWeaponId
          : null;
      const res = profileService.settleMatch({
        won: hud.matchWinner === 'human',
        difficulty,
        rallyCount: hud.matchEndSummary?.longestRally ?? hud.gameLongestRally,
        humanScore: hud.humanScore,
        aiScore: hud.aiScore,
        tourStopId: tourStop?.id ?? null,
        careerStageId: careerStage?.id ?? null,
        usedTrialWeaponId: usedTrial,
      });
      setSettlement(res);
      onProfileChange?.(res.profile);
    } else if (hud.phase === 'SERVE_READY' && hud.humanScore === 0 && hud.aiScore === 0) {
      settledMatchRef.current = false;
      setSettlement(null);
    }
  }, [hud.phase, hud.matchWinner, hud.humanScore, hud.aiScore]);

  const activeModal: ActiveModal =
    hud.phase === 'MATCH_OVER'
      ? 'MATCH_END'
      : hud.phase === 'GAME_END_SUMMARY'
        ? 'GAME_END_SUMMARY'
        : hud.phase === 'INTERVAL'
          ? 'INTERVAL_BREAK'
          : hud.phase === 'HAWKEYE_REPLAY' && replay?.stage === 3
            ? 'HAWKEYE_RESULT'
            : showSettings || mobileMenuOpen
              ? 'SETTINGS'
              : isPaused
                ? 'PAUSE'
                : null;
  const hudVis = deriveHudVisibility(activeModal);
  const canShowChargeBar = deriveCanRenderChargeBar({
    isCharging: hud.isHoldingSwing,
    isPaused: isPaused || showSettings || mobileMenuOpen,
    activeModal,
    matchPhase: hud.phase,
    isLocalServing: hud.phase === 'SERVE_READY' ? hud.isHumanTurnToServe : true,
  });

  // P0-7: Offline settings auto-pause physics, AI & rally timers cleanly on open
  useEffect(() => {
    const effectivePaused = isPaused || showSettings || mobileMenuOpen;
    viewportRef.current?.setPaused(effectivePaused);
    if (effectivePaused) {
      viewportRef.current?.cancelActiveCharge();
      touchController.resetAll();
    } else {
      viewportRef.current?.resumeAudio();
    }
  }, [isPaused, showSettings, mobileMenuOpen, touchController]);

  useEffect(() => {
    viewportRef.current?.setUiModalActive(
      activeModal !== null || hud.phase === 'CHALLENGE_WINDOW' || hud.phase === 'HAWKEYE_REPLAY',
    );
  }, [activeModal, hud.phase]);

  useEffect(() => {
    if (activeModal !== null || isPaused || hud.phase === 'HAWKEYE_REPLAY') {
      toastController.clear();
    }
  }, [activeModal, isPaused, hud.phase, toastController]);

  const hideWindForReplay = hud.phase === 'HAWKEYE_REPLAY';
  const hideStageForPrompt = hud.phase === 'CHALLENGE_WINDOW' && hud.canHumanChallenge;
  const conciseDeadBallBanner =
    hud.phase !== 'IN_RALLY' &&
    hud.phase !== 'SERVE_READY' &&
    hud.phase !== 'HAWKEYE_REPLAY' &&
    !hideStageForPrompt &&
    !toastMsg
      ? hud.pointBanner
      : null;

  return (
    <div
      className={`viewport-root ${touchActive ? 'touch-active-layout' : ''} ${
        isCompactMobile ? 'compact-mobile-layout' : ''
      }`}
    >
      {!sharedViewport && <div className="canvas-host" ref={hostRef} />}

      {/* M9 TIME_FREEZE Frost Border */}
      {activePlayMode === 'ARCADE' && hud.activeUltimate?.id === 'TIME_FREEZE' && (
        <div className="arcade-frost-border" aria-hidden="true" />
      )}

      {/* M9 Active Ultimate Banner */}
      {activePlayMode === 'ARCADE' && hud.activeUltimate && hudVis.showTopScoreboard && (
        <div className="arcade-ult-banner" role="status">
          <span>⚡ {hud.activeUltimate.caster === 'human' ? '我方' : '對手'}發動</span>
          <strong>{ARCADE_ULTIMATE_CATALOG[hud.activeUltimate.id].name}</strong>
          <small>{hud.activeUltimate.remainingSec.toFixed(1)}s</small>
        </div>
      )}

      {/* M9 REALISTIC 95% Clear Minimalist TV Broadcast Score Strip (unified 中文「你」+ G局數) */}
      {activePlayMode === 'REALISTIC' && hudVis.showTopScoreboard && (
        <div className="realistic-tv-strip" data-testid="realistic-tv-score-strip">
          <div className="realistic-tv-header">
            <span className="rtv-game-pill" data-testid="realistic-game-pill">
              G{hud.currentGame}
            </span>
            <span className="rtv-mode-tag">PRO 競技</span>
          </div>
          <div className="realistic-tv-row">
            <span className={`serve-dot ${hud.server === 'human' ? 'serve-dot-on' : ''}`} />
            <span className="rtv-name">你</span>
            <span className="rtv-games">{hud.humanGamesWon}</span>
            <span className="rtv-score">{hud.humanScore}</span>
          </div>
          <div className="realistic-tv-row">
            <span className={`serve-dot ${hud.server === 'ai' ? 'serve-dot-on' : ''}`} />
            <span className="rtv-name">{aiBadgeLabel}</span>
            <span className="rtv-games">{hud.aiGamesWon}</span>
            <span className="rtv-score">{hud.aiScore}</span>
          </div>
          <div className="realistic-tv-actions">
            <button
              type="button"
              className="rtv-mini-btn"
              aria-label={`切換視角，目前 ${cameraMode === 'first_person' ? '第一人稱' : cameraMode === 'chase' ? '追尾' : '轉播'}`}
              onClick={() =>
                handleCameraChange(
                  cameraMode === 'first_person'
                    ? 'chase'
                    : cameraMode === 'chase'
                      ? 'broadcast'
                      : 'first_person',
                )
              }
            >
              {cameraMode === 'first_person' ? '1P' : cameraMode === 'chase' ? '追尾' : '轉播'}
            </button>
            <button
              type="button"
              className="rtv-mini-btn"
              aria-label="暫停比賽"
              onClick={handlePauseMatch}
            >
              暫停
            </button>
          </div>
        </div>
      )}

      {/* M9.2 PRO Top-Right Quick Fullscreen & Settings Controls */}
      {activePlayMode === 'REALISTIC' && hudVis.showTopScoreboard && (
        <div className="mobile-top-actions realistic-top-right-actions" data-testid="realistic-top-actions">
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? '退出全螢幕' : '切換全螢幕'}
            aria-label="全螢幕切換"
          >
            {isFullscreen ? <IconExitFullscreen size={17} /> : <IconFullscreen size={17} />}
          </button>
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => setMobileMenuOpen(true)}
            title="展開對戰選單與設定"
            aria-label="設定選單"
          >
            <IconSettings size={17} />
          </button>
        </div>
      )}

      {/* M9 ARCADE Dual Ultimate Energy Gauges (hidden during line-judge prompt, Hawk-Eye replay & modals) */}
      {activePlayMode === 'ARCADE' &&
        hudVis.showTopScoreboard &&
        activeModal === null &&
        hud.phase !== 'CHALLENGE_WINDOW' &&
        hud.phase !== 'HAWKEYE_REPLAY' && (
        <div
          className={`arcade-energy-dock ${showKeyGuide && !touchActive ? 'with-shortcut-bar' : ''}`}
          data-testid="arcade-energy-dock"
        >
          <div className="arcade-gauge-wrap">
            <span>你 {Math.round(hud.arcadeEnergy?.human ?? 0)}%</span>
            <div className="arcade-gauge-bg">
              <div
                className={`arcade-gauge-fill ${hud.humanUltimateReady ? 'is-ready' : ''}`}
                style={{ width: `${Math.min(100, hud.arcadeEnergy?.human ?? 0)}%` }}
              />
            </div>
          </div>
          {(hud.humanUltimateReady || hud.armedUltimate) && !touchActive && (
            <button
              type="button"
              className={`arcade-ult-trigger-btn ${hud.armedUltimate ? 'is-armed' : ''}`}
              data-testid="arcade-ult-btn"
              onClick={() => viewportRef.current?.triggerHumanUltimate()}
            >
              {(() => {
                const ultSpec = ARCADE_ULTIMATE_CATALOG[hud.equippedUltimateId ?? 'METEOR_SMASH'];
                if (hud.armedUltimate) {
                  return `${ultSpec.icon} ${ultSpec.shortLabel} · 武裝 ${hud.armedUltimate.remainingSec.toFixed(1)}s`;
                }
                return `${ultSpec.icon} ${ultSpec.shortLabel} [Z]`;
              })()}
            </button>
          )}
          <div className="arcade-gauge-wrap">
            <span>AI {Math.round(hud.arcadeEnergy?.ai ?? 0)}%</span>
            <div className="arcade-gauge-bg">
              <div
                className="arcade-gauge-fill is-ai"
                style={{ width: `${Math.min(100, hud.arcadeEnergy?.ai ?? 0)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* M7.3 + M7.7 P0-5/P1-2 Unified Top Stack: Inline Wind Badge + Scoreboard Capsule + <= 1 Verdict Pill */}
      {hudVis.showTopScoreboard && (
        <div className="hud-top-stack">
          <div className="hud-scoreboard-row">
            {isCompactMobile && activePlayMode !== 'REALISTIC' && (
              <div className="mobile-score-capsule">
                <span className="mobile-capsule-side">
                  <span className={`serve-dot ${hud.server === 'human' ? 'serve-dot-on' : ''}`} />
                  <span>{hud.matchMode === 'doubles' ? '我方' : '你'}</span>
                  <span className="mobile-capsule-games">{hud.humanGamesWon}</span>
                  <span className="mobile-capsule-score">{hud.humanScore}</span>
                </span>
                <span className="score-vs">:</span>
                <span className="mobile-capsule-side">
                  <span className="mobile-capsule-score">{hud.aiScore}</span>
                  <span className="mobile-capsule-games">{hud.aiGamesWon}</span>
                  <span>{aiBadgeLabel}</span>
                  <span className={`serve-dot ${hud.server === 'ai' ? 'serve-dot-on' : ''}`} />
                </span>
                <span className="mobile-capsule-meta">G{hud.currentGame}</span>
              </div>
            )}
            {!hideWindForReplay && (
              <ArenaWindBadge windZ={hud.windZ} playerFacingZ={1} flippedPulse={windPulse} />
            )}
          </div>

          {hudVis.showStageBanner && !hideStageForPrompt && stageStatus && (
            <div className="stage-status-pill">{stageStatus}</div>
          )}

          {!hideStageForPrompt && toastMsg ? (
            <div className={`match-toast-banner toast-${toastMsg.tone}`} role="status" aria-live="polite">
              {toastMsg.text}
            </div>
          ) : (
            conciseDeadBallBanner && (
              <div className="match-toast-banner" role="status">
                {formatUiText(conciseDeadBallBanner, conciseDeadBallBanner, touchActive)}
              </div>
            )
          )}
        </div>
      )}

      {/* M7.4 Fix 4 + M9.2: Fixed-Center First-Person Overhead High-Shuttle Indicator (zero horizontal jitter) */}
      {canShowOverheadIndicator({
        matchPhase: hud.phase,
        isPaused,
        activeModal,
        cameraMode,
        shuttleInFlight: Boolean(camTelemetry.overheadIndicator?.visible),
        isProjectedAboveViewportTop: Boolean(camTelemetry.overheadIndicator?.visible),
        timeToLandSec: camTelemetry.overheadIndicator?.timeToLandSec ?? null,
      }) &&
        camTelemetry.overheadIndicator && (
          <div className="fpv-overhead-arrow" data-testid="fpv-overhead-arrow">
            <span>▲ 來球 {camTelemetry.overheadIndicator.heightM.toFixed(1)}m</span>
            {camTelemetry.overheadIndicator.timeToLandSec !== null && (
              <span>{camTelemetry.overheadIndicator.timeToLandSec.toFixed(1)}s</span>
            )}
          </div>
        )}

      {isCompactMobile && activePlayMode !== 'REALISTIC' && hudVis.showTopScoreboard && (
        <div className="mobile-top-actions">
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={handlePauseMatch}
            title="暫停比賽"
            aria-label="暫停比賽"
          >
            <IconPause size={16} />
          </button>
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? '退出全螢幕' : '切換全螢幕'}
            aria-label="全螢幕切換"
          >
            {isFullscreen ? <IconExitFullscreen size={17} /> : <IconFullscreen size={17} />}
          </button>
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => setMobileMenuOpen(true)}
            title="展開對戰選單與設定"
            aria-label="設定選單"
          >
            <IconSettings size={17} />
          </button>
        </div>
      )}

      {/* Top-Left Desktop Broadcast Scoreboard (hidden in REALISTIC 95% mode or when modal active) */}
      {hudVis.showTopScoreboard && activePlayMode !== 'REALISTIC' && (
      <div className="hud-card hud-top-left">
        <div className="brand-row">
          <span className="brand-title">AEROSHUTTLE // 離線 AI 對打</span>
          <span className="rule-pill">
            {hud.matchMode === 'doubles' ? '2v2 雙打' : '1v1 單打'}
          </span>
          <span className="rule-pill">{hud.rulePresetId === 'BWF_21' ? 'BWF 21' : 'BWF 15'}</span>
          <span className="rule-pill">{aiBadgeLabel}</span>
          <span className="fps-badge">{fps} FPS</span>
          {hud.gamepadConnected && <span className="gamepad-badge">手把</span>}
        </div>

        <div className="scoreboard-row">
          <div className={`score-chip ${hud.server === 'human' ? 'score-serving' : ''}`}>
            <span className={`serve-dot ${hud.server === 'human' ? 'serve-dot-on' : ''}`} />
            <span className="score-side">{hud.matchMode === 'doubles' ? '我方' : '你'}</span>
            <span className="games-badge">{hud.humanGamesWon}</span>
            <span className="score-num">{hud.humanScore}</span>
            <ChallengePips count={hud.humanChallenges} />
          </div>
          <span className="score-vs">:</span>
          <div className={`score-chip ${hud.server === 'ai' ? 'score-serving' : ''}`}>
            <ChallengePips count={hud.aiChallenges} />
            <span className="score-num">{hud.aiScore}</span>
            <span className="games-badge">{hud.aiGamesWon}</span>
            <span className="score-side">{hud.matchMode === 'doubles' ? '對手' : 'AI'}</span>
            <span className={`serve-dot ${hud.server === 'ai' ? 'serve-dot-on' : ''}`} />
          </div>
          <span className="rule-pill" data-testid="arcade-game-pill">
            G{hud.currentGame}
          </span>
        </div>

        <div className="meta-strip">
          <span>第 {hud.currentGame} 局</span>
          <span>連拍 {hud.rallyCount}</span>
          {hud.matchMode === 'doubles' && (
            <span className="role-indicator">
              發 {hud.activeServerSlot.replace('player', '')} → 接{' '}
              {hud.activeReceiverSlot.replace('player', '')}
            </span>
          )}
          {hud.matchMode === 'doubles' && hud.doublesOwnership && (
            <span
              className="role-indicator"
              style={{
                color: hud.doublesOwnership === 'mine' ? '#4ade80' : '#38bdf8',
              }}
            >
              {hud.doublesOwnership === 'mine' ? '● 我方接球' : '● 隊友接球（補位）'}
            </span>
          )}
          <span>風 {hud.windZ >= 0 ? `+${hud.windZ.toFixed(1)}` : hud.windZ.toFixed(1)}</span>
        </div>

        <div className="cam-row">
          <button type="button" className="btn" onClick={() => onSwitchMode('lobby')}>
            返回大廳
          </button>
          <button type="button" className="btn" onClick={handlePauseMatch}>
            暫停
          </button>
          <button type="button" className="btn" onClick={() => setShowSettings(true)}>
            賽制設定
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'chase' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('chase')}
          >
            {formatUiText('追尾 [1]', '追尾', touchActive)}
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'first_person' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('first_person')}
          >
            {formatUiText('第一人稱 [2]', '第一人稱', touchActive)}
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'broadcast' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('broadcast')}
          >
            {formatUiText('轉播 [3]', '轉播', touchActive)}
          </button>
          {!touchActive && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => viewportRef.current?.triggerDebugEdgeShot()}
                title="快速測試邊緣球與鷹眼挑戰"
              >
                測邊緣球 [G]
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => viewportRef.current?.triggerDebugHighClear()}
                title="發射 11.5 m 高遠球測試防出框智慧攝影機"
              >
                測高遠球 [L]
              </button>
            </>
          )}
          <button
            type="button"
            className={`btn ${hud.assistMode !== 'off' ? 'btn-active' : ''}`}
            onClick={() => viewportRef.current?.cycleAssistMode()}
            title="切換三段式步伐輔助（關閉 / 標準 / 新手）"
          >
            {formatUiText(
              `輔助：${formatAssistModeLabel(hud.assistMode)} [B]`,
              `輔助：${formatAssistModeLabel(hud.assistMode)}`,
              touchActive,
            )}
          </button>
          {!isPureMobileTouch && (
            <button
              type="button"
              className={`btn ${touchActive ? 'btn-active' : ''}`}
              onClick={toggleTouchPreview}
              title="切換橫屏雙手觸控操作介面"
            >
              {formatUiText('觸控 [T]', '切回鍵鼠', touchActive)}
            </button>
          )}
        </div>

        <div className="audio-bar">
          <button
            type="button"
            className={`btn btn-compact ${muted ? 'btn-active' : ''}`}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              viewportRef.current?.setAudioMuted(next);
            }}
          >
            {formatUiText(
              muted ? '🔇 靜音 [M]' : '🔊 3D 音效 [M]',
              muted ? '🔇 靜音' : '🔊 3D 音效',
              touchActive,
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              viewportRef.current?.setAudioVolume(v);
            }}
            aria-label="主音量"
          />
          <span className="audio-pct">{Math.round((muted ? 0 : volume) * 100)}%</span>
        </div>
      </div>
      )}

      {/* Top-Right: Hit Quality & Launch Speed HUD (hidden in REALISTIC mode, during rally & modals) */}
      {hudVis.showTopScoreboard && activePlayMode !== 'REALISTIC' && hud.phase !== 'IN_RALLY' && (
      <div className="hud-card hud-top-right">
        <div className="panel-heading">
          <span>即時擊球品質與球速</span>
          <span>飛行 {hud.shuttleSpeedKmh.toFixed(0)} km/h</span>
        </div>
        {lastHit && qMeta ? (
          <div className="hit-feedback-box">
            <div className={`quality-banner ${qMeta.className}`}>{qMeta.label}</div>
            <div className="telemetry-grid">
              <div className="metric-item">
                <span className="metric-label">擊球方 / 球種</span>
                <span className="metric-value">
                  {(lastHit.hitterSlotId ?? lastHit.hitter).replace('player', '')} ·{' '}
                  {formatShotCategoryLabel(lastHit.shotCategory)}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">出球初速</span>
                <span className="metric-value">
                  {lastHit.launchSpeedKmh.toFixed(1)} km/h ({lastHit.launchSpeedMs.toFixed(1)} m/s)
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">切擊旋轉</span>
                <span className="metric-value">{lastHit.spinRadPerSec.toFixed(1)} rad/s</span>
              </div>
              <div className="metric-item">
                <span className="metric-label">甜區偏移</span>
                <span className="metric-value">{(lastHit.sweetSpotOffset * 100).toFixed(0)}%</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="status-pill">
            <span className="metric-label">擊球回饋</span>
            <span>發球後即時顯示</span>
          </div>
        )}
        <div className="meta-strip">
          <span>球高 {camTelemetry.shuttleHeightM.toFixed(1)}m</span>
          <span>FOV {camTelemetry.fovDeg.toFixed(1)}°</span>
          <span>y_NDC {camTelemetry.shuttleNdcY.toFixed(2)}</span>
        </div>
        <PerformancePanel
          visible={showPerfPanel}
          metrics={perfMetrics}
          onToggle={() => setShowPerfPanel((v) => !v)}
        />
      </div>
      )}

      {/* M7.4 Fix 3: Single Authoritative Hawk-Eye Prompt Bar */}
      <HawkEyePromptBar
        visible={hudVis.showTopScoreboard && hud.phase === 'CHALLENGE_WINDOW'}
        canChallenge={hud.canHumanChallenge}
        challengesRemaining={hud.humanChallenges}
        windowSecRemaining={hud.challengeWindowSecRemaining}
        announcement={hud.lineJudgeAnnouncement}
        pointBanner={hud.pointBanner}
        isBlunder={hud.lastLineCall?.callType === 'EGREGIOUS_BLUNDER'}
        touchActive={touchActive}
        onChallenge={() => viewportRef.current?.requestHumanChallenge()}
        onSkip={() => viewportRef.current?.skipChallengeWindowOrBreak()}
      />

      {hudVis.showTopScoreboard && hud.phase === 'HAWKEYE_REPLAY' && replay && replay.stage < 3 && (
        <div className="hawkeye-overlay">
          <div className="hud-card hawkeye-top-pill">
            <span>HAWK-EYE IRS · 240 Hz 軌跡重播</span>
            <span>
              挑戰方：{replay.outcome.challenger === 'playerA' ? '我方' : '對手'} · 原判{' '}
              {replay.outcome.calledInBounds ? 'IN' : 'OUT'}
            </span>
          </div>
          {replay.stage >= 2 && (
            <div className="hud-card hawkeye-macro-readout">
              <span className="macro-title">40 mm 白線外緣 vs 13.5 mm 球托投影</span>
              <span className={replay.outcome.trueInBounds ? 'badge-in' : 'badge-out'}>
                {formatHawkEyeCallLabel(
                  replay.outcome.trueInBounds,
                  replay.outcome.absDistanceToLineMm,
                )}{' '}
                {replay.outcome.absDistanceToLineMm.toFixed(1)} mm
              </span>
            </div>
          )}
        </div>
      )}

      <ChargeArcHUD
        visible={canShowChargeBar}
        chargeRatio={hud.holdChargeRatio}
        shotLabel={hud.holdPreviewLabel}
        goldenRange={hud.holdGoldenRange}
        chargeZone={hud.holdChargeZone}
      />

      <SmashSpeedBanner
        key={smashBanner?.key ?? 0}
        visible={modeCfg.smashBannerEnabled && hudVis.showTopScoreboard && smashBanner !== null}
        speedKmh={smashBanner?.speedKmh ?? 0}
      />

      {/* Bottom-Left: Biomechanics Stamina & Split-Step (hidden in REALISTIC mode, during rally and modals) */}
      {hudVis.showTopScoreboard && activePlayMode !== 'REALISTIC' && hud.phase !== 'IN_RALLY' && (
      <div className="hud-card hud-bottom-left">
        <div className="panel-heading">
          <span>生物力學體能與啟動步</span>
          <span>{Math.round(hud.humanBurstStamina)}%</span>
        </div>
        <div className="stamina-bar-bg">
          <div
            className="stamina-bar-fill"
            style={{
              width: `${Math.max(0, Math.min(100, hud.humanBurstStamina))}%`,
              background:
                hud.humanBurstStamina > 35
                  ? 'linear-gradient(90deg, #10b981, #34d399)'
                  : 'linear-gradient(90deg, #ef4444, #f59e0b)',
            }}
          />
        </div>
        <div className="fatigue-row">
          <span>整場累積疲勞</span>
          <span>{hud.humanFatigue.toFixed(1)}%</span>
        </div>
        <div className="fatigue-bar-bg">
          <div
            className="fatigue-bar-fill"
            style={{ width: `${Math.max(0, Math.min(100, hud.humanFatigue))}%` }}
          />
        </div>
        <div className={`split-pill ${splitBadge.cls}`}>{splitBadge.text}</div>
      </div>
      )}

      {/* Bottom-Right: Collapsible Controls Guide (hidden in REALISTIC, touch mode, rally, modals) */}
      {hudVis.showTopScoreboard && activePlayMode !== 'REALISTIC' && !touchActive && hud.phase !== 'IN_RALLY' && (
        <div className={`hud-card hud-bottom-right ${showKeyGuide && !touchActive ? 'with-shortcut-bar' : ''}`}>
          <div className="panel-heading">
            <span>操作按鍵說明（鍵鼠／手把）</span>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setShowKeyGuide((v) => !v)}
            >
              {showKeyGuide ? '收合 [H]' : '展開 [H]'}
            </button>
          </div>
          {showKeyGuide && (
            <div className="key-guide-grid">
              <div><kbd>WASD</kbd> / <kbd>方向鍵</kbd></div><div>場地移動（具慣性）</div>
              <div><kbd>Shift</kbd> / <kbd>Q</kbd></div><div>啟動步 Split-Step / 移動中跨步</div>
              <div><kbd>E</kbd> / <kbd>Space</kbd></div><div>魚躍撲救 / 跳殺（倒數時跳過）</div>
              <div><kbd>滑鼠左鍵</kbd></div><div>攻擊（撲球／殺球／平抽）</div>
              <div><kbd>滑鼠中鍵</kbd> / <kbd>F</kbd></div><div>高遠球／挑球</div>
              <div><kbd>滑鼠右鍵</kbd> / <kbd>X</kbd></div><div>過渡／小球（依位置判定）</div>
              <div><kbd>長按蓄力</kbd></div><div>全鍵蓄力＋停頓假動作（切鍵變招）</div>
              <div><kbd>V</kbd> / <kbd>G</kbd></div><div>鷹眼挑戰 / 3段測試球（含離譜判決）</div>
              <div><kbd>B</kbd> / <kbd>L</kbd></div><div>切換步伐輔助 / 高遠球視野測試</div>
              <div><kbd>T</kbd> / <kbd>M</kbd> / <kbd>O</kbd></div><div>觸控疊層預覽 / 靜音 / 效能面板</div>
            </div>
          )}
        </div>
      )}

      {hudVis.showTouchOverlay &&
        touchActive &&
        (hud.phase === 'SERVE_READY' ||
          hud.phase === 'IN_RALLY' ||
          hud.phase === 'CHALLENGE_WINDOW') && (
          <TouchControlsOverlay
            controller={touchController}
            playMode={activePlayMode}
            ultimateReady={Boolean(hud.humanUltimateReady)}
            ultimateArmed={Boolean(hud.armedUltimate)}
            armedSecRemaining={hud.armedUltimate?.remainingSec ?? 0}
            ultimateIcon={ARCADE_ULTIMATE_CATALOG[hud.equippedUltimateId ?? 'METEOR_SMASH'].icon}
            ultimateShortLabel={ARCADE_ULTIMATE_CATALOG[hud.equippedUltimateId ?? 'METEOR_SMASH'].shortLabel}
            isServeTurn={hud.phase === 'SERVE_READY' && hud.isHumanTurnToServe}
            isServePhase={hud.phase === 'SERVE_READY'}
            modalLocked={hud.phase === 'CHALLENGE_WINDOW' && hud.canHumanChallenge}
            canRenderChargeBar={canShowChargeBar}
            onUnlockAudio={() => viewportRef.current?.unlockAudio()}
            onTriggerHaptic={(style) => {
              void triggerHaptic(style);
            }}
          />
        )}

      {/* M7.4 Fix 7: Minimal Desktop Translucent Shortcut Bar (<= 28 px, toggleable with H) */}
      {hudVis.showTopScoreboard && !touchActive && showKeyGuide && (
        <div className="desktop-shortcut-bar" data-testid="desktop-shortcut-bar">
          WASD 移動｜左鍵 殺/抽｜中鍵 高遠/挑｜右鍵 過渡/小球｜Space 跳殺｜Shift 啟動步/跨步｜C 視角｜Esc 暫停｜H 隱藏提示
        </div>
      )}

      {/* M7.3 Centered Exclusive System Modal Overlay (z-index: 50, zero HUD overlap) */}
      {hudVis.showModalBackdrop && activeModal !== null && (
        <div className="modal-backdrop-overlay" role="dialog" aria-modal="true">
          <div className="hud-card system-modal-card">
            {activeModal === 'PAUSE' && (
              <>
                <div className="panel-heading">
                  <span>比賽已暫停</span>
                  <span>
                    {hud.humanScore} : {hud.aiScore}（G{hud.currentGame}）
                  </span>
                </div>
                <p className="lobby-hint-text">已自動鎖定物理計算與音訊，點擊下方按鈕繼續比賽。</p>
                <div className="cam-row">
                  <button type="button" className="btn btn-primary" onClick={handleResumeMatch}>
                    繼續比賽
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      handleResumeMatch();
                      setShowSettings(true);
                    }}
                  >
                    打開設定
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      handleResumeMatch();
                      viewportRef.current?.resetMatch();
                    }}
                  >
                    重開一局
                  </button>
                  <button type="button" className="btn" onClick={() => onSwitchMode('lobby')}>
                    返回大廳
                  </button>
                </div>
                {!touchActive && (
                  <div className="key-guide-grid" style={{ marginTop: 8 }}>
                    <div><kbd>WASD</kbd> / <kbd>方向鍵</kbd></div><div>移動</div>
                    <div><kbd>左鍵</kbd> / <kbd>中鍵</kbd> / <kbd>右鍵</kbd></div><div>殺抽 / 高遠挑 / 過渡小球</div>
                    <div><kbd>Space</kbd> / <kbd>Shift</kbd></div><div>跳殺 / 啟動步與跨步</div>
                    <div><kbd>C</kbd> / <kbd>Esc</kbd> / <kbd>H</kbd></div><div>切視角 / 暫停 / 隱藏快捷列</div>
                  </div>
                )}
              </>
            )}

            {activeModal === 'SETTINGS' && (
              <div className="settings-modal-shell">
                <div className="settings-modal-header">
                  <span className="settings-modal-title">
                    賽制、視角與裝置設定 · {hud.matchMode === 'doubles' ? '2v2 雙打' : '1v1 單打'}
                  </span>
                  <div className="settings-modal-header-right">
                    <span className="fps-badge">{fps} FPS</span>
                    <button
                      type="button"
                      className="btn btn-compact"
                      data-testid="settings-close-btn"
                      onClick={() => {
                        setShowSettings(false);
                        setMobileMenuOpen(false);
                      }}
                    >
                      關閉
                    </button>
                  </div>
                </div>
                <div
                  className="settings-modal-body"
                  ref={settingsBodyRef}
                  onScroll={updateSettingsScrollHint}
                >
                  <div className="cam-row">
                    <span className="bar-label">主音量：</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={volume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVolume(v);
                        viewportRef.current?.setAudioVolume(v);
                      }}
                      aria-label="主音量"
                      data-testid="settings-volume-slider"
                      style={{ flex: 1, accentColor: '#38bdf8' }}
                    />
                    <button
                      type="button"
                      className={`btn btn-compact ${muted ? 'btn-active' : ''}`}
                      onClick={() => {
                        const next = !muted;
                        setMuted(next);
                        viewportRef.current?.setAudioMuted(next);
                      }}
                    >
                      {muted ? '🔇 靜音' : `🔊 ${Math.round(volume * 100)}%`}
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">視角：</span>
                    <button
                      type="button"
                      className={`btn btn-compact ${cameraMode === 'chase' ? 'btn-active' : ''}`}
                      onClick={() => handleCameraChange('chase')}
                    >
                      追尾
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${cameraMode === 'first_person' ? 'btn-active' : ''}`}
                      onClick={() => handleCameraChange('first_person')}
                    >
                      第一人稱
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${cameraMode === 'broadcast' ? 'btn-active' : ''}`}
                      onClick={() => handleCameraChange('broadcast')}
                    >
                      轉播
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">第一人稱持拍：</span>
                    <button
                      type="button"
                      className={`btn btn-compact ${fpvRacketMode === 'racket' ? 'btn-active' : ''}`}
                      onClick={() => handleFpvRacketModeChange('racket')}
                    >
                      俐落球拍
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${fpvRacketMode === 'clean' ? 'btn-active' : ''}`}
                      onClick={() => handleFpvRacketModeChange('clean')}
                    >
                      純淨無拍視角
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">AI 強度：</span>
                    {AI_DIFFICULTY_ORDER.map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`btn btn-compact ${difficulty === d ? 'btn-active' : ''}`}
                        onClick={() => handleDifficultyChange(d)}
                      >
                        {AI_DIFFICULTY_META[d].label}
                      </button>
                    ))}
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">賽制：</span>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftMatchMode === 'singles' ? 'btn-active' : ''}`}
                      onClick={() => setDraftMatchMode('singles')}
                    >
                      1v1 單打
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftMatchMode === 'doubles' ? 'btn-active' : ''}`}
                      onClick={() => setDraftMatchMode('doubles')}
                    >
                      2v2 雙打
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftRulePreset === 'BWF_21' ? 'btn-active' : ''}`}
                      onClick={() => setDraftRulePreset('BWF_21')}
                    >
                      BWF 21
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftRulePreset === 'BWF_15' ? 'btn-active' : ''}`}
                      onClick={() => setDraftRulePreset('BWF_15')}
                    >
                      BWF 15
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">司線：</span>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftLineJudgeMode === 'realistic' ? 'btn-active' : ''}`}
                      onClick={() => setDraftLineJudgeMode('realistic')}
                    >
                      擬真司線 (±35mm)
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${draftLineJudgeMode === 'exact' ? 'btn-active' : ''}`}
                      onClick={() => setDraftLineJudgeMode('exact')}
                    >
                      絕對精準司線
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">步伐輔助：</span>
                    {(['off', 'standard', 'assisted'] as FootworkAssistMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`btn btn-compact ${hud.assistMode === m ? 'btn-active' : ''}`}
                        onClick={() => viewportRef.current?.setAssistMode(m)}
                      >
                        {formatAssistModeLabel(m)}
                      </button>
                    ))}
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">落點標記：</span>
                    <button
                      type="button"
                      className={`btn btn-compact ${landingStyle === 'soft_realistic' ? 'btn-active' : ''}`}
                      onClick={() => handleLandingStyleChange('soft_realistic')}
                    >
                      柔和擬真
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${landingStyle === 'shadow_only' ? 'btn-active' : ''}`}
                      onClick={() => handleLandingStyleChange('shadow_only')}
                    >
                      僅真實陰影
                    </button>
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">畫質：</span>
                    {(['HIGH', 'BALANCED', 'POWER_SAVER'] as const).map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        className={`btn btn-compact ${qualityTier === tier ? 'btn-active' : ''}`}
                        onClick={() => {
                          setQualityTier(tier);
                          saveGraphicsQuality(tier);
                          viewportRef.current?.setGraphicsQuality(tier);
                        }}
                      >
                        {QUALITY_TIER_LABELS[tier]}
                      </button>
                    ))}
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">球體縮放：</span>
                    {([1.0, 1.5, 2.0, 2.2] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        className={`btn btn-compact ${Math.abs(shuttleScale - sc) < 0.05 ? 'btn-active' : ''}`}
                        onClick={() => {
                          setShuttleScale(sc);
                          viewportRef.current?.setShuttleScale(sc);
                        }}
                      >
                        {`${sc.toFixed(1)}x`}
                      </button>
                    ))}
                  </div>
                  <div className="cam-row">
                    <span className="bar-label">穿線磅數：</span>
                    <input
                      type="range"
                      min={22}
                      max={34}
                      step={1}
                      value={stringTensionLbs}
                      data-testid="settings-tension-slider"
                      onChange={(e) => {
                        const lbs = Number(e.target.value);
                        setStringTensionLbs(lbs);
                        viewportRef.current?.setStringTensionLbs(lbs);
                      }}
                      aria-label="穿線磅數"
                      style={{ flex: 1, accentColor: '#34d399' }}
                    />
                    <span className="audio-pct">{stringTensionLbs} lbs</span>
                  </div>
                  <div className="cam-row">
                    {([24, 26, 28, 30] as const).map((lbs) => (
                      <button
                        key={lbs}
                        type="button"
                        className={`btn btn-compact ${stringTensionLbs === lbs ? 'btn-active' : ''}`}
                        onClick={() => {
                          setStringTensionLbs(lbs);
                          viewportRef.current?.setStringTensionLbs(lbs);
                        }}
                      >
                        {lbs} lbs
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`btn btn-compact ${cameraShakeEnabled ? 'btn-active' : ''}`}
                      onClick={() => {
                        const next = !cameraShakeEnabled;
                        setCameraShakeEnabled(next);
                        saveCameraShakeEnabled(next);
                        viewportRef.current?.setCameraShakeEnabled(next);
                      }}
                    >
                      打擊震動：{cameraShakeEnabled ? '開' : '關'}
                    </button>
                  </div>
                  <ProRacketShowcase
                    racketId={racketModelId}
                    stringTensionLbs={stringTensionLbs}
                    compact
                    onSelectRacket={(id) => {
                      setRacketModelId(id);
                      viewportRef.current?.setRacketModel(id);
                    }}
                  />
                  <div className="cam-row">
                    {!isPureMobileTouch && (
                      <button
                        type="button"
                        className="btn btn-compact"
                        onClick={() => {
                          toggleTouchPreview();
                          setMobileMenuOpen(false);
                          setShowSettings(false);
                        }}
                      >
                        {touchActive ? '切回鍵鼠' : '開啟觸控'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setShowSettings(false);
                        setIsPaused(false);
                        viewportRef.current?.setPaused(false);
                        viewportRef.current?.resetMatch();
                      }}
                    >
                      重開本局
                    </button>
                    <button
                      type="button"
                      className="btn btn-compact btn-primary"
                      onClick={() => {
                        handleApplyRulesAndRestart();
                        setMobileMenuOpen(false);
                        setIsPaused(false);
                        viewportRef.current?.setPaused(false);
                      }}
                    >
                      套用新規則
                    </button>
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => onSwitchMode('lobby')}
                    >
                      返回大廳
                    </button>
                  </div>
                </div>
                {settingsHasMoreBelow && (
                  <div className="settings-scroll-fade" aria-hidden="true">
                    <span className="settings-scroll-cue">⌄ 下滑更多設定</span>
                  </div>
                )}
              </div>
            )}

            {activeModal === 'INTERVAL_BREAK' && (
              <>
                <div className="panel-heading">
                  <span>第 {hud.currentGame} 局 · 技術暫停</span>
                  <span>
                    {hud.humanScore} : {hud.aiScore}
                  </span>
                </div>
                <div className="line-judge-call">{hud.intervalBanner ?? `第 ${hud.currentGame} 局 · 技術暫停`}</div>
                <p className="lobby-hint-text" data-testid="interval-longest-rally">
                  本局目前比分 {hud.humanScore} : {hud.aiScore}（連拍最長 {hud.gameLongestRally} 拍）
                </p>
                <div className="cam-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => viewportRef.current?.skipChallengeWindowOrBreak()}
                  >
                    {formatUiText('繼續比賽 [Space]', '繼續比賽', touchActive)}
                  </button>
                </div>
              </>
            )}

            {activeModal === 'GAME_END_SUMMARY' && hud.gameEndSummary && (
              <>
                <div className="panel-heading">
                  <span>第 {hud.gameEndSummary.gameNumber} 局結束</span>
                  <span>
                    局數 {hud.gameEndSummary.humanGamesWon} : {hud.gameEndSummary.aiGamesWon}
                  </span>
                </div>
                <div className="line-judge-call">
                  {hud.gameEndSummary.winner === 'human'
                    ? `你拿下第 ${hud.gameEndSummary.gameNumber} 局！`
                    : `對手拿下第 ${hud.gameEndSummary.gameNumber} 局`}
                </div>
                <div className="hawkeye-verdict-banner verdict-in" style={{ background: 'rgba(15, 23, 42, 0.85)', borderColor: 'rgba(56, 189, 248, 0.65)' }}>
                  <div className="verdict-main">
                    {hud.gameEndSummary.humanScore} : {hud.gameEndSummary.aiScore}
                  </div>
                  <div className="verdict-detail">
                    <span>致勝分 {hud.gameEndSummary.humanWinners}</span>
                    <span>對手失誤 {hud.gameEndSummary.aiErrors}</span>
                    <span>最長多拍 {hud.gameEndSummary.longestRally} 拍</span>
                  </div>
                </div>
                {hud.gameEndSummary.sidesWillSwap && (
                  <p className="lobby-hint-text">雙方換邊（場館風場將於下一局反轉）</p>
                )}
                <div className="cam-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => viewportRef.current?.skipChallengeWindowOrBreak()}
                  >
                    {formatUiText('進入下一局 [Space]', '進入下一局', touchActive)}
                  </button>
                </div>
              </>
            )}

            {activeModal === 'HAWKEYE_RESULT' && replay && (
              <>
                <div className="panel-heading">
                  <span>HAWK-EYE IRS 官方判決</span>
                  <span>
                    挑戰方：{replay.outcome.challenger === 'playerA' ? '我方' : '對手'}
                  </span>
                </div>
                <div
                  className={`hawkeye-verdict-banner ${
                    replay.outcome.trueInBounds ? 'verdict-in' : 'verdict-out'
                  }`}
                >
                  <div className="verdict-main">{replay.outcome.trueInBounds ? 'IN' : 'OUT'}</div>
                  <div className="verdict-detail">
                    {formatHawkEyeCallLabel(
                      replay.outcome.trueInBounds,
                      replay.outcome.absDistanceToLineMm,
                    )}{' '}
                    {replay.outcome.absDistanceToLineMm.toFixed(1)} mm ·{' '}
                    {replay.outcome.overturned
                      ? '挑戰成功！改判得分（保留次數）'
                      : `挑戰失敗！維持原判（剩餘 ${replay.outcome.challengesRemainingAfter} 次）`}
                  </div>
                </div>
              </>
            )}

            {activeModal === 'MATCH_END' && (
              <div className="match-end-summary-shell" data-testid="match-end-summary">
                <div className="panel-heading">
                  <span>整場比賽結束</span>
                  <span>
                    總局數 {hud.humanGamesWon} : {hud.aiGamesWon}
                  </span>
                </div>
                <div className="line-judge-call">
                  {hud.matchWinner === 'human' ? '恭喜獲勝！' : '對手獲勝'} ({hud.humanGamesWon} :{' '}
                  {hud.aiGamesWon})
                </div>
                {hud.matchEndSummary && (
                  <div
                    className="hawkeye-verdict-banner verdict-in"
                    style={{
                      background: 'rgba(15, 23, 42, 0.85)',
                      borderColor:
                        hud.matchWinner === 'human'
                          ? 'rgba(52, 211, 153, 0.65)'
                          : 'rgba(248, 113, 113, 0.6)',
                    }}
                  >
                    <div className="match-end-game-chips">
                      {hud.matchEndSummary.gameScores.map((gs) => (
                        <span
                          key={gs.game}
                          className={`match-end-game-chip ${
                            gs.winner === 'human' ? 'chip-win' : 'chip-loss'
                          }`}
                        >
                          G{gs.game} {gs.human} : {gs.ai}
                        </span>
                      ))}
                    </div>
                    <div className="verdict-detail">
                      <span>總致勝分 {hud.matchEndSummary.totalHumanWinners}</span>
                      <span>對手總失誤 {hud.matchEndSummary.totalAiErrors}</span>
                      <span>整場最長多拍 {hud.matchEndSummary.longestRally} 拍</span>
                    </div>
                  </div>
                )}
                {settlement && (
                  <div className="match-reward-box" data-testid="match-reward-box">
                    <strong>獲得金幣 +{settlement.totalCoinsEarned.toLocaleString()}</strong>
                    <div className="match-reward-meta">
                      <span>對戰 +{settlement.matchCoins}</span>
                      {settlement.firstClearCoins > 0 && <span>巡迴首通 +{settlement.firstClearCoins.toLocaleString()}</span>}
                      {settlement.starCoins > 0 && (
                        <span>
                          生涯 {settlement.starsEarned}★ +{settlement.starCoins.toLocaleString()}
                        </span>
                      )}
                      {settlement.unlockedWokFree && (
                        <span className="match-reward-unlock">🎁 首勝免費解鎖「黑鐵炒鍋」！</span>
                      )}
                    </div>
                  </div>
                )}
                <div className="cam-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setIsPaused(false);
                      viewportRef.current?.setPaused(false);
                      viewportRef.current?.resetMatch();
                    }}
                  >
                    再來一局
                  </button>
                  <button type="button" className="btn" onClick={() => onSwitchMode('lobby')}>
                    返回大廳
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
