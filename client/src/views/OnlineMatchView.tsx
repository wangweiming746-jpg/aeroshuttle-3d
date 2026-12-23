import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  normalizeAiDifficulty,
  type FootworkAssistMode,
  type HitQuality,
  type RacketModelId,
  type RulePresetId,
} from '@aeroshuttle/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArenaWindBadge, computeRelativeWind } from '../components/ArenaWindBadge.js';
import { ChargeArcHUD } from '../components/ChargeArcHUD.js';
import { HawkEyePromptBar } from '../components/HawkEyePromptBar.js';
import { PerformancePanel } from '../components/PerformancePanel.js';
import { ProRacketShowcase } from '../components/ProRacketShowcase.js';
import { SmashSpeedBanner } from '../components/SmashSpeedBanner.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { IconExitFullscreen, IconFullscreen, IconSettings } from '../components/UiIcons.js';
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
import {
  type ActiveModal,
  canShowOverheadIndicator,
  deriveCanRenderChargeBar,
  deriveHudVisibility,
} from '../utils/hudState.js';
import type { PerfMetrics } from '../utils/perfTracker.js';
import { ToastController, type ToastMessage } from '../utils/toastManager.js';
import { buildRoomInviteUrl, getPingQuality } from '../utils/roomInvite.js';
import { formatStageStatus, formatUiText } from '../utils/uiCopy.js';
import { formatAssistModeLabel } from '../assist/footworkAssist.js';
import { formatShotCategoryLabel } from '../match/offlineMatchController.js';
import {
  WebSocketTransport,
  type SimulatedLatencyMs,
} from '../net/networkTransport.js';
import { OnlineMatchClient, type OnlineHUDState } from '../net/onlineMatchClient.js';
import type { CameraMode } from '../sandbox/launcherConfig.js';
import {
  loadCameraShakeEnabled,
  saveCameraShakeEnabled,
  type SmartCameraTelemetry,
} from '../scene/cameraRig.js';
import { loadStringTensionLbs } from '../audio/BwfBlastAudioEngine.js';
import { loadEquippedRacketId } from '../scene/ProRacketBuilder.js';
import { OnlineMatchViewport } from '../scene/OnlineMatchViewport.js';
import type { OnlineLaunchIntent } from './LobbyView.js';

export interface OnlineMatchViewProps {
  launchIntent: OnlineLaunchIntent;
  onExitToLobby: () => void;
}

const LATENCY_OPTIONS: readonly SimulatedLatencyMs[] = [0, 50, 100, 150];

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

export function OnlineMatchView({ launchIntent, onExitToLobby }: OnlineMatchViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<OnlineMatchViewport | null>(null);
  const netClientRef = useRef<OnlineMatchClient | null>(null);

  const [hud, setHud] = useState<OnlineHUDState | null>(null);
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
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [landingStyle, setLandingStyle] = useState<LandingIndicatorStyle>(() =>
    loadLandingIndicatorStyle(),
  );
  const [fpvRacketMode, setFpvRacketMode] = useState<FirstPersonRacketMode>(() =>
    loadFirstPersonRacketMode(),
  );
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const settingsBodyRef = useRef<HTMLDivElement | null>(null);
  const [settingsHasMoreBelow, setSettingsHasMoreBelow] = useState<boolean>(true);
  const updateSettingsScrollHint = () => {
    const el = settingsBodyRef.current;
    if (!el) return;
    setSettingsHasMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  };
  const toastController = useMemo(() => new ToastController(2000), []);
  const [toastMsg, setToastMsg] = useState<ToastMessage | null>(null);
  const lastAnnouncementRef = useRef<string | null>(null);
  const prevWindSignRef = useRef<number | null>(null);
  const [windPulse, setWindPulse] = useState<boolean>(false);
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
  const [showNetDebug, setShowNetDebug] = useState<boolean>(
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

  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedInviteUrl, setCopiedInviteUrl] = useState<boolean>(false);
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
    const host = hostRef.current;
    if (!host) return;

    const transport = new WebSocketTransport(launchIntent.serverUrl);
    const netClient = new OnlineMatchClient(transport);
    netClient.setServerUrlHint(launchIntent.serverUrl);
    netClientRef.current = netClient;

    const unsubStatus = transport.onStatusChange((status) => {
      if (status === 'connected' && !netClient.getRoomCode()) {
        if (launchIntent.kind === 'create') {
          netClient.createRoom(launchIntent.playerName, launchIntent.options);
        } else if (launchIntent.kind === 'join') {
          netClient.joinRoom(
            launchIntent.roomCode,
            launchIntent.playerName,
            launchIntent.reconnectToken,
          );
        } else {
          netClient.quickMatch(launchIntent.playerName, launchIntent.options);
        }
      }
    });

    const viewport = new OnlineMatchViewport(host, netClient, {
      onHUDUpdate: (nextHud, measuredFps, nextCam, nextPerf) => {
        setHud(nextHud);
        setFps(measuredFps);
        if (nextCam) setCamTelemetry(nextCam);
        if (nextPerf) setPerfMetrics(nextPerf);
      },
    });
    viewportRef.current = viewport;
    viewport.setShuttleScale(shuttleScale);
    viewport.setLandingIndicatorStyle(landingStyle);
    viewport.setFirstPersonRacketMode(fpvRacketMode);
    viewport.setTouchMode(touchActive);

    const lifecycle = new AppLifecycleManager({
      onBackground: () => {
        viewport.suspendAudio();
        viewport.cancelActiveCharge();
        touchController.resetAll();
        toastController.clear();
      },
      onForeground: () => {
        viewport.resetNextFrameDelta();
        viewport.resumeAudio();
      },
    });

    return () => {
      lifecycle.dispose();
      unsubStatus();
      viewport.attachTouchController(null);
      viewport.dispose();
      netClient.dispose();
      viewportRef.current = null;
      netClientRef.current = null;
    };
  }, [launchIntent]);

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
        setShowNetDebug(false);
      }
      return next;
    });
  };

  useEffect(() => {
    const unsub = toastController.subscribe(setToastMsg);
    return () => {
      unsub();
      toastController.dispose();
    };
  }, [toastController]);

  useEffect(() => {
    const phase = hud?.phase;
    if (!phase || phase === 'IN_RALLY' || phase === 'SERVE_READY' || phase === 'MATCH_OVER') {
      toastController.clear();
      lastAnnouncementRef.current = null;
      return;
    }
    const ann = hud?.lineJudgeAnnouncement ?? null;
    if (ann && ann !== lastAnnouncementRef.current) {
      lastAnnouncementRef.current = ann;
      const clean = formatUiText(ann, ann, touchActive);
      const tone = /出界|掛網|違例|OUT/.test(clean) ? 'warning' : 'info';
      toastController.show(clean, tone);
    }
  }, [hud?.phase, hud?.lineJudgeAnnouncement, touchActive, toastController]);

  const handleCameraChange = (mode: CameraMode) => {
    setCameraMode(mode);
    viewportRef.current?.setCameraMode(mode);
  };

  const handleLandingStyleChange = (style: LandingIndicatorStyle) => {
    setLandingStyle(style);
    viewportRef.current?.setLandingIndicatorStyle(style);
  };

  const handleFpvRacketModeChange = (mode: FirstPersonRacketMode) => {
    setFpvRacketMode(mode);
    viewportRef.current?.setFirstPersonRacketMode(mode);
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
    if (!hud) return undefined;
    const curSign = hud.windZ >= 0 ? 1 : -1;
    const facingZ: 1 | -1 = hud.mySlot === 'playerB' ? -1 : 1;
    if (prevWindSignRef.current !== null && prevWindSignRef.current !== curSign) {
      const rel = computeRelativeWind(0, hud.windZ, facingZ);
      setWindPulse(true);
      toastController.show(`換邊完成：風向反轉為 ${rel.label}`, 'info');
      const timer = setTimeout(() => setWindPulse(false), 1500);
      prevWindSignRef.current = curSign;
      return () => clearTimeout(timer);
    }
    prevWindSignRef.current = curSign;
    return undefined;
  }, [hud?.windZ, hud?.mySlot, toastController]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      setRuntimeDeviceMode('DESKTOP');
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Escape') {
        setShowSettings((v) => !v);
      } else if (e.code === 'KeyH') {
        setShowKeyGuide((v) => !v);
      } else if (e.code === 'KeyN') {
        setShowNetDebug((v) => !v);
      } else if (e.code === 'KeyV') {
        netClientRef.current?.requestChallenge();
      } else if (e.code === 'KeyG') {
        netClientRef.current?.triggerDebugEdgeShot();
      } else if (e.code === 'KeyB') {
        netClientRef.current?.cycleAssistMode();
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
        const curPhase = netClientRef.current?.getHUDState().phase;
        if (curPhase === 'CHALLENGE_WINDOW' || curPhase === 'INTERVAL') {
          netClientRef.current?.skipWait();
        }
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

  const copyRoomCode = () => {
    if (!hud?.roomCode) return;
    navigator.clipboard?.writeText(hud.roomCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  const copyInviteUrl = () => {
    if (!hud?.roomCode || typeof window === 'undefined') return;
    const url = buildRoomInviteUrl(window.location.origin, window.location.pathname, hud.roomCode);
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedInviteUrl(true);
    setTimeout(() => setCopiedInviteUrl(false), 1600);
  };

  const safeLeaveRoom = () => {
    netClientRef.current?.leaveRoom();
    onExitToLobby();
  };

  const replay = hud?.hawkEyeReplay ?? null;
  const lastHit = hud?.lastHitFeedback ?? null;
  const qMeta = lastHit ? qualityMeta(lastHit.quality) : null;

  useEffect(() => {
    if (!hud || hud.phase !== 'IN_RALLY' || showSettings || mobileMenuOpen) {
      setSmashBanner(null);
      return;
    }
    if (
      lastHit &&
      lastHit.quality === 'sweet_spot' &&
      (lastHit.shotCategory === 'smash' ||
        lastHit.shotCategory === 'jump_smash' ||
        lastHit.shotCategory === 'net_kill')
    ) {
      const sig = `${hud.scores.playerA}:${hud.scores.playerB}:${lastHit.launchSpeedKmh.toFixed(1)}:${lastHit.shotCategory}`;
      if (sig !== lastSmashSeenRef.current) {
        lastSmashSeenRef.current = sig;
        setSmashBanner({ speedKmh: lastHit.launchSpeedKmh, key: Date.now() });
        const timer = setTimeout(() => setSmashBanner(null), 1100);
        return () => clearTimeout(timer);
      }
    }
    return undefined;
  }, [lastHit, hud?.phase, hud?.scores.playerA, hud?.scores.playerB, showSettings, mobileMenuOpen]);
  const splitBadge =
    hud?.splitStepStatus === 'boost'
      ? { text: `⚡ SPLIT-STEP 加速中 (${hud.splitStepBoostMs} ms)`, cls: 'split-boost' }
      : hud?.splitStepStatus === 'hop'
        ? { text: '啟動步騰空…', cls: 'split-hop' }
        : hud?.splitStepStatus === 'missed'
          ? { text: '啟動步節奏偏離（沉重）', cls: 'split-missed' }
          : hud?.footworkAction === 'lunge'
            ? { text: '跨步救球硬直中', cls: 'split-missed' }
            : hud?.footworkAction === 'dive'
              ? { text: '魚躍撲救硬直中', cls: 'split-missed' }
              : {
                  text: formatUiText(
                    '待命（對手擊球瞬間按 Shift / Q）',
                    '待命（對手擊球前點啟動步）',
                    touchActive,
                  ),
                  cls: 'split-idle',
                };

  const onlineAiLabel = hud
    ? AI_DIFFICULTY_META[normalizeAiDifficulty(hud.aiDifficulty)].capsuleLabel
    : 'AI·進階';
  const onlineServiceCourt: 'RIGHT' | 'LEFT' = hud
    ? hud.scores[hud.server] % 2 === 0
      ? 'RIGHT'
      : 'LEFT'
    : 'RIGHT';
  const onlineStageStatus = hud
    ? formatStageStatus(
        hud.phase,
        hud.isMyTurnToServe,
        onlineServiceCourt,
        hud.lastLineCall,
        touchActive,
      )
    : null;

  const requiredPlayers = hud?.matchMode === 'doubles' ? 4 : 2;
  const teamALabel =
    hud?.matchMode === 'doubles'
      ? 'Team A'
      : hud?.players.find((p) => p.slot === 'playerA')?.playerName ?? '玩家 A';
  const teamBLabel =
    hud?.matchMode === 'doubles'
      ? 'Team B'
      : hud?.players.find((p) => p.slot === 'playerB')?.playerName ?? '等待加入';

  const activeModal: ActiveModal =
    hud?.roomError || hud?.phase === 'WAITING_FOR_OPPONENT'
      ? 'ROOM_PANEL'
      : hud?.phase === 'MATCH_OVER'
        ? 'MATCH_END'
        : hud?.phase === 'HAWKEYE_REPLAY' && replay?.stage === 3
          ? 'HAWKEYE_RESULT'
          : showSettings || mobileMenuOpen
            ? 'SETTINGS'
            : null;
  const hudVis = deriveHudVisibility(activeModal);
  const canShowChargeBar = deriveCanRenderChargeBar({
    isCharging: Boolean(hud?.isHoldingSwing),
    isPaused: false,
    activeModal,
    matchPhase: hud?.phase ?? 'WAITING_FOR_OPPONENT',
    isLocalServing:
      hud?.phase === 'SERVE_READY'
        ? Boolean(
            hud.matchMode === 'doubles'
              ? hud.activeServerSlot === hud.mySlotId
              : hud.server === hud.mySlot,
          )
        : true,
  });

  useEffect(() => {
    viewportRef.current?.setUiModalActive(
      activeModal !== null ||
        hud?.phase === 'CHALLENGE_WINDOW' ||
        hud?.phase === 'HAWKEYE_REPLAY',
    );
  }, [activeModal, hud?.phase]);

  useEffect(() => {
    if (activeModal !== null) {
      toastController.clear();
    }
  }, [activeModal, toastController]);

  const hideWindForReplay = hud?.phase === 'HAWKEYE_REPLAY';
  const hideStageForPrompt = Boolean(hud?.phase === 'CHALLENGE_WINDOW' && hud?.canMyChallenge);
  const conciseDeadBallBanner =
    hud &&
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
      <div className="canvas-host" ref={hostRef} />

      {/* M7.3 + M7.7 Unified Top Vertical Flex Stack */}
      {hudVis.showTopScoreboard && hud && (
        <div className="hud-top-stack">
          <div className="hud-scoreboard-row">
            {isCompactMobile && (
              <div className="mobile-score-capsule">
                <span className="mobile-capsule-side">
                  <span className={`serve-dot ${hud.server === 'playerA' ? 'serve-dot-on' : ''}`} />
                  <span>{hud.mySlot === 'playerA' ? '我方' : 'A'}</span>
                  <span className="mobile-capsule-games">{hud.gamesWon.playerA}</span>
                  <span className="mobile-capsule-score">{hud.scores.playerA}</span>
                </span>
                <span className="score-vs">:</span>
                <span className="mobile-capsule-side">
                  <span className="mobile-capsule-score">{hud.scores.playerB}</span>
                  <span className="mobile-capsule-games">{hud.gamesWon.playerB}</span>
                  <span>{hud.mySlot === 'playerB' ? '我方' : 'B'}</span>
                  <span className={`serve-dot ${hud.server === 'playerB' ? 'serve-dot-on' : ''}`} />
                </span>
                <span className="mobile-capsule-meta">
                  {hud.roomCode || 'LIVE'} · {hud.networkStats.pingMs}ms
                  {hud.matchMode === 'doubles' ? ` · ${onlineAiLabel}` : ''}
                </span>
              </div>
            )}
            {!hideWindForReplay && (
              <ArenaWindBadge
                windZ={hud.windZ}
                playerFacingZ={hud.mySlot === 'playerB' ? -1 : 1}
                flippedPulse={windPulse}
              />
            )}
          </div>

          {hudVis.showStageBanner && !hideStageForPrompt && onlineStageStatus && (
            <div className="stage-status-pill">{onlineStageStatus}</div>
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

          {hud?.serveSyncing && (
            <div className="serve-sync-pill" role="status">
              發球同步中…
            </div>
          )}

          {hud?.opponentLeftNotice && (
            <div className="match-toast-banner toast-warning" role="status">
              {hud.opponentLeftNotice}
            </div>
          )}

          {hud?.incomingRematchProposal && (
            <div className="hud-card rematch-toast-card" style={{ pointerEvents: 'auto' }}>
              <span>{hud.incomingRematchProposal.fromName} 提議重開一局，是否同意？</span>
              <div className="cam-row">
                <button
                  type="button"
                  className="btn btn-compact btn-primary"
                  onClick={() => netClientRef.current?.respondRematch(true)}
                >
                  同意重開
                </button>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => netClientRef.current?.respondRematch(false)}
                >
                  婉拒
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* M7.4 Fix 4: First-Person Overhead High-Shuttle Indicator (strictly gated) */}
      {canShowOverheadIndicator({
        matchPhase: hud?.phase ?? 'WAITING_FOR_OPPONENT',
        isPaused: false,
        activeModal,
        cameraMode,
        shuttleInFlight: Boolean(camTelemetry.overheadIndicator?.visible),
        isProjectedAboveViewportTop: Boolean(camTelemetry.overheadIndicator?.visible),
        timeToLandSec: camTelemetry.overheadIndicator?.timeToLandSec ?? null,
      }) &&
        camTelemetry.overheadIndicator && (
          <div
            className="fpv-overhead-arrow"
            style={{
              left: `${50 + camTelemetry.overheadIndicator.ndcX * 42}%`,
            }}
          >
            <span>▲ 來球 {camTelemetry.overheadIndicator.heightM.toFixed(1)}m</span>
            {camTelemetry.overheadIndicator.timeToLandSec !== null && (
              <span>{camTelemetry.overheadIndicator.timeToLandSec.toFixed(1)}s</span>
            )}
          </div>
        )}

      {isCompactMobile && hud && hudVis.showTopScoreboard && (
        <div className="mobile-top-actions">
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

      {/* Top-Left: Online Broadcast Scoreboard */}
      {hudVis.showTopScoreboard && (
      <div className="hud-card hud-top-left">
        <div className="brand-row">
          <span className="brand-title">AEROSHUTTLE // 線上對戰</span>
          <span className="rule-pill">
            {hud?.matchMode === 'doubles' ? '2v2 雙打' : '1v1 單打'}
          </span>
          <span className="rule-pill">
            {hud?.rulePresetId === 'BWF_15'
              ? 'BWF 15'
              : hud?.rulePresetId === 'BWF_11_BO3'
                ? '11分(3戰2勝)'
                : hud?.rulePresetId === 'BWF_11_SINGLE'
                  ? '11分單局'
                  : 'BWF 21'}
          </span>
          {hud?.matchMode === 'doubles' && <span className="rule-pill">{onlineAiLabel}</span>}
          <span className="fps-badge">{fps} FPS</span>
        </div>

        <div className="scoreboard-row">
          <div className={`score-chip ${hud?.server === 'playerA' ? 'score-serving' : ''}`}>
            <span className={`serve-dot ${hud?.server === 'playerA' ? 'serve-dot-on' : ''}`} />
            <span className="score-side">
              {teamALabel} {hud?.mySlot === 'playerA' ? '(我方)' : ''}
            </span>
            <span className="games-badge">{hud?.gamesWon.playerA ?? 0}</span>
            <span className="score-num">{hud?.scores.playerA ?? 0}</span>
            <ChallengePips count={hud?.challengesRemaining.playerA ?? 2} />
          </div>
          <span className="score-vs">:</span>
          <div className={`score-chip ${hud?.server === 'playerB' ? 'score-serving' : ''}`}>
            <ChallengePips count={hud?.challengesRemaining.playerB ?? 2} />
            <span className="score-num">{hud?.scores.playerB ?? 0}</span>
            <span className="games-badge">{hud?.gamesWon.playerB ?? 0}</span>
            <span className="score-side">
              {teamBLabel} {hud?.mySlot === 'playerB' ? '(我方)' : ''}
            </span>
            <span className={`serve-dot ${hud?.server === 'playerB' ? 'serve-dot-on' : ''}`} />
          </div>
        </div>

        <div className="meta-strip">
          <span>房號：{hud?.roomCode || '連線中…'}</span>
          <span>第 {hud?.currentGame ?? 1} 局</span>
          {hud?.matchMode === 'doubles' && (
            <span className="role-indicator">
              發 {hud.activeServerSlot.replace('player', '')} → 接{' '}
              {hud.activeReceiverSlot.replace('player', '')}
            </span>
          )}
          {hud?.matchMode === 'doubles' && hud.doublesOwnership && (
            <span
              className="role-indicator"
              style={{
                color: hud.doublesOwnership === 'mine' ? '#4ade80' : '#38bdf8',
              }}
            >
              {hud.doublesOwnership === 'mine' ? '● 我方接球' : '● 隊友接球（補位）'}
            </span>
          )}
          <span>
            風 {hud ? (hud.windZ >= 0 ? `+${hud.windZ.toFixed(1)}` : hud.windZ.toFixed(1)) : '0.0'}
          </span>
        </div>

        <div className="cam-row">
          <button type="button" className="btn" onClick={safeLeaveRoom}>
            離開房間
          </button>
          <button type="button" className="btn" onClick={() => setShowSettings(true)}>
            設定
          </button>
          {hud?.roomCode && (
            <button type="button" className="btn btn-active" onClick={copyRoomCode}>
              {copiedCode ? '已複製 ✓' : `房號 ${hud.roomCode}`}
            </button>
          )}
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
          {!touchActive && hud?.debugEdgeEnabled && hud.mySlotId === 'playerA1' && (
            <button
              type="button"
              className="btn"
              onClick={() => netClientRef.current?.triggerDebugEdgeShot()}
            >
              測邊緣球 [G]
            </button>
          )}
          <button
            type="button"
            className={`btn ${hud && !hud.assistLocked && hud.assistMode !== 'off' ? 'btn-active' : ''}`}
            disabled={hud?.assistLocked}
            onClick={() => netClientRef.current?.cycleAssistMode()}
            title={
              hud?.assistLocked
                ? '此為純手動競技房，房主已鎖定關閉步伐輔助'
                : '切換三段式步伐輔助（關閉 / 標準 / 新手）'
            }
          >
            {hud?.assistLocked
              ? '🔒 純手動房'
              : formatUiText(
                  `輔助：${formatAssistModeLabel((hud?.assistMode ?? 'standard') as FootworkAssistMode)} [B]`,
                  `輔助：${formatAssistModeLabel((hud?.assistMode ?? 'standard') as FootworkAssistMode)}`,
                  touchActive,
                )}
          </button>
          {hud && !hud.assistLocked && hud.assistMode === 'assisted' && (
            <button
              type="button"
              className={`btn btn-compact ${hud.autoSplitEnabled ? 'btn-active' : ''}`}
              onClick={() => netClientRef.current?.setAutoSplitEnabled(!hud.autoSplitEnabled)}
              title={formatUiText(
                '新手模式可選：自動觸發 50% 啟動步（手動 Q/Shift 仍享 100% 加成）',
                '新手模式可選：自動觸發 50% 啟動步（手動按鈕仍享 100% 加成）',
                touchActive,
              )}
            >
              自動啟動步 {hud.autoSplitEnabled ? '開' : '關'}
            </button>
          )}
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
        <div className="cam-row">
          <span className="bar-label">球體倍率：</span>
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
      </div>
      )}

      {/* Top-Right: Hit Quality + Collapsible Network Debug Panel (hidden during rally & modals) */}
      {hudVis.showTopScoreboard && hud?.phase !== 'IN_RALLY' && (
      <div className="hud-top-right-stack">
        <div className="hud-card hud-top-right-inline">
          <div className="panel-heading">
            <span>即時擊球品質與球速</span>
            <span>飛行 {(hud?.shuttleSpeedKmh ?? 0).toFixed(0)} km/h</span>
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
                  <span className="metric-value">{lastHit.launchSpeedKmh.toFixed(1)} km/h</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="status-pill">
              <span className="metric-label">擊球回饋</span>
              <span>對打後即時顯示</span>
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

        <div className="hud-card hud-net-debug">
          <div className="panel-heading">
            <span>網路除錯監控 ({hud?.connectionStatus ?? 'connecting'})</span>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setShowNetDebug((v) => !v)}
            >
              {formatUiText(showNetDebug ? '收合 [N]' : '展開 [N]', showNetDebug ? '收合' : '展開', touchActive)}
            </button>
          </div>
          {showNetDebug && (
            <>
              <div className="telemetry-grid">
                <div className="metric-item">
                  <span className="metric-label">Ping / Jitter</span>
                  <span className="metric-value">
                    {hud?.networkStats.pingMs ?? 0} ms / ±{hud?.networkStats.jitterMs ?? 0} ms
                  </span>
                </div>
                <div className="metric-item">
                  <span className="metric-label">校正 / 回滾次數</span>
                  <span className="metric-value">
                    {hud?.reconciliationCount ?? 0} / {hud?.rollbackCount ?? 0}
                  </span>
                </div>
              </div>
              <div className="panel-heading">
                <span>人工延遲模擬器 (RTT)</span>
                <span>{hud?.simulatedRttMs ?? 0} ms</span>
              </div>
              <div className="cam-row">
                {LATENCY_OPTIONS.map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    className={`btn btn-compact ${hud?.simulatedRttMs === ms ? 'btn-active' : ''}`}
                    onClick={() => viewportRef.current?.setSimulatedLatency(ms)}
                  >
                    {ms}ms
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      )}

      {/* Center In-Court Overlays (only when no blocking system modal active) */}
      {hudVis.showTopScoreboard &&
        hud?.opponentDisconnectedSec !== null &&
        hud?.opponentDisconnectedSec !== undefined && (
          <div className="hud-card center-banner">
            球員斷線，保留重連視窗中（剩餘 {Math.ceil(hud.opponentDisconnectedSec)} 秒）…
          </div>
        )}

      {/* M7.4 Fix 3: Single Authoritative Hawk-Eye Prompt Bar */}
      <HawkEyePromptBar
        visible={hudVis.showTopScoreboard && hud?.phase === 'CHALLENGE_WINDOW'}
        canChallenge={Boolean(hud?.canMyChallenge)}
        challengesRemaining={hud ? hud.challengesRemaining[hud.mySlot] : 0}
        windowSecRemaining={hud?.challengeWindowSecRemaining ?? 0}
        announcement={hud?.lineJudgeAnnouncement ?? null}
        pointBanner={hud?.pointBanner ?? null}
        isBlunder={hud?.lastLineCall?.callType === 'EGREGIOUS_BLUNDER'}
        touchActive={touchActive}
        onChallenge={() => netClientRef.current?.requestChallenge()}
        onSkip={() => netClientRef.current?.skipWait()}
      />

      {hudVis.showTopScoreboard && hud?.phase === 'HAWKEYE_REPLAY' && replay && replay.stage < 3 && (
        <div className="hawkeye-overlay">
          <div className="hud-card hawkeye-top-pill">
            <span>HAWK-EYE IRS · 權威伺服器同步重播</span>
            <span>
              挑戰方：{replay.outcome.challenger === hud.mySlot ? '我方' : '對手'} · 原判{' '}
              {replay.outcome.calledInBounds ? 'IN' : 'OUT'}
            </span>
          </div>
          {replay.stage >= 2 && (
            <div className="hud-card hawkeye-macro-readout">
              <span className="macro-title">40 mm 白線外緣 vs 13.5 mm 球托投影</span>
              <span className={replay.outcome.trueInBounds ? 'badge-in' : 'badge-out'}>
                {replay.outcome.trueInBounds ? '壓線 IN' : '出界 OUT'}{' '}
                {replay.outcome.absDistanceToLineMm.toFixed(1)} mm
              </span>
            </div>
          )}
        </div>
      )}

      {hudVis.showTopScoreboard && hud?.phase === 'INTERVAL' && (
        <div className="hud-card challenge-window-card">
          <div className="line-judge-call">{hud.intervalBanner ?? '技術暫停'}</div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => netClientRef.current?.skipWait()}
          >
            {formatUiText('繼續比賽 [Space]', '繼續比賽', touchActive)}
          </button>
        </div>
      )}

      <ChargeArcHUD
        visible={canShowChargeBar}
        chargeRatio={hud?.holdChargeRatio ?? 0}
        shotLabel={hud?.holdPreviewLabel ?? null}
        goldenRange={hud?.holdGoldenRange ?? [0.85, 0.94]}
        chargeZone={hud?.holdChargeZone ?? 'controllable'}
      />

      <SmashSpeedBanner
        key={smashBanner?.key ?? 0}
        visible={hudVis.showTopScoreboard && smashBanner !== null}
        speedKmh={smashBanner?.speedKmh ?? 0}
      />

      {/* Bottom-Left: Biomechanics Stamina & Split-Step (hidden during rally & modals) */}
      {hudVis.showTopScoreboard && hud?.phase !== 'IN_RALLY' && (
      <div className="hud-card hud-bottom-left">
        <div className="panel-heading">
          <span>生物力學體能與啟動步</span>
          <span>{Math.round(hud?.humanBurstStamina ?? 100)}%</span>
        </div>
        <div className="stamina-bar-bg">
          <div
            className="stamina-bar-fill"
            style={{
              width: `${Math.max(0, Math.min(100, hud?.humanBurstStamina ?? 100))}%`,
              background:
                (hud?.humanBurstStamina ?? 100) > 35
                  ? 'linear-gradient(90deg, #10b981, #34d399)'
                  : 'linear-gradient(90deg, #ef4444, #f59e0b)',
            }}
          />
        </div>
        <div className="fatigue-row">
          <span>整場累積疲勞</span>
          <span>{(hud?.humanFatigue ?? 0).toFixed(1)}%</span>
        </div>
        <div className="fatigue-bar-bg">
          <div
            className="fatigue-bar-fill"
            style={{ width: `${Math.max(0, Math.min(100, hud?.humanFatigue ?? 0))}%` }}
          />
        </div>
        <div className={`split-pill ${splitBadge.cls}`}>{splitBadge.text}</div>
      </div>
      )}

      {/* Bottom-Right: Collapsible Keybind Guide (hidden in touch mode & during rally/modals) */}
      {hudVis.showTopScoreboard && !touchActive && hud?.phase !== 'IN_RALLY' && (
        <div className="hud-card hud-bottom-right">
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
              <div><kbd>WASD</kbd> / <kbd>方向鍵</kbd></div><div>場地移動（Client Prediction）</div>
              <div><kbd>Shift</kbd> / <kbd>Q</kbd></div><div>啟動步 Split-Step / 移動中跨步</div>
              <div><kbd>E</kbd> / <kbd>Space</kbd></div><div>魚躍撲救 / 跳殺（倒數時跳過）</div>
              <div><kbd>滑鼠左鍵</kbd></div><div>攻擊（撲球／殺球／平抽）</div>
              <div><kbd>滑鼠中鍵</kbd> / <kbd>F</kbd></div><div>高遠球／挑球</div>
              <div><kbd>滑鼠右鍵</kbd> / <kbd>X</kbd></div><div>過渡／小球（依位置判定）</div>
              <div><kbd>長按蓄力</kbd></div><div>全鍵蓄力＋停頓假動作（切鍵變招）</div>
              <div><kbd>V</kbd> / <kbd>N</kbd></div><div>同步鷹眼挑戰 / 收合網路除錯</div>
              <div><kbd>T</kbd> / <kbd>B</kbd> / <kbd>M</kbd> / <kbd>O</kbd></div><div>觸控 / 輔助 / 靜音 / 效能</div>
            </div>
          )}
        </div>
      )}

      {hudVis.showTouchOverlay &&
        touchActive &&
        hud &&
        (hud.phase === 'SERVE_READY' ||
          hud.phase === 'IN_RALLY' ||
          hud.phase === 'CHALLENGE_WINDOW') && (
          <TouchControlsOverlay
            controller={touchController}
            isServeTurn={
              hud.phase === 'SERVE_READY' &&
              (hud.matchMode === 'doubles'
                ? hud.activeServerSlot === hud.mySlotId
                : hud.server === hud.mySlot)
            }
            isServePhase={hud.phase === 'SERVE_READY'}
            modalLocked={hud.phase === 'CHALLENGE_WINDOW' && Boolean(hud.canMyChallenge)}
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
          WASD 移動｜左鍵 殺/抽｜中鍵 高遠/挑｜右鍵 過渡/小球｜Space 跳殺｜Shift 啟動步/跨步｜C 視角｜Esc 設定｜H 隱藏提示
        </div>
      )}

      {/* M7.3 Centered Exclusive System Modal Overlay (z-index: 50, zero HUD overlap) */}
      {hudVis.showModalBackdrop && activeModal !== null && (
        <div className="modal-backdrop-overlay" role="dialog" aria-modal="true">
          <div className="hud-card system-modal-card">
            {activeModal === 'ROOM_PANEL' && (
              <>
                {hud?.roomError ? (
                  <>
                    <div className="line-judge-call">{hud.roomError}</div>
                    <button type="button" className="btn btn-primary" onClick={safeLeaveRoom}>
                      返回大廳重試
                    </button>
                  </>
                ) : (
                  <>
                    <div className="panel-heading">
                      <span className="line-judge-call" style={{ marginBottom: 0 }}>
                        {hud?.roomCode
                          ? `房間 ${hud.roomCode}（${hud.players.length}/${requiredPlayers} 人）`
                          : '正在連線至權威伺服器…'}
                      </span>
                      {hud && (
                        <span className="ping-pill">
                          <span
                            className="ping-dot"
                            style={{ background: getPingQuality(hud.networkStats.pingMs).dotColorHex }}
                          />
                          {hud.networkStats.pingMs} ms
                        </span>
                      )}
                    </div>

                    {hud?.opponentLeftNotice && (
                      <div className="lobby-error">{hud.opponentLeftNotice}</div>
                    )}

                    {hud && (
                      <div className="roster-waiting-list">
                        {hud.players.map((p) => {
                          const pSlot = p.slotId ?? (p.slot === 'playerA' ? 'playerA1' : 'playerB1');
                          const pq = getPingQuality(p.pingMs ?? 0);
                          return (
                            <div key={pSlot} className="rally-pill roster-member-row">
                              <span>
                                <strong>{pSlot.replace('player', '')}</strong> · {p.playerName}
                                {p.isHost ? ' (房主)' : ''}
                                {p.isBot ? ' (AI)' : p.connected ? '' : ' (斷線)'}
                              </span>
                              <span className="roster-member-meta">
                                {!p.isBot && (
                                  <>
                                    <span className="ping-dot" style={{ background: pq.dotColorHex }} />
                                    <span>{p.pingMs ?? 0}ms</span>
                                    <span className={p.ready ? 'badge-ready' : 'badge-unready'}>
                                      {p.ready ? '已準備' : '未準備'}
                                    </span>
                                  </>
                                )}
                                {hud.mySlotId === 'playerA1' && pSlot !== 'playerA1' && (
                                  <button
                                    type="button"
                                    className="btn btn-compact"
                                    onClick={() => netClientRef.current?.kickPlayer(pSlot)}
                                  >
                                    踢出
                                  </button>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {hud?.roomCode && (
                      <div className="cam-row">
                        <button type="button" className="btn btn-primary" onClick={copyRoomCode}>
                          {copiedCode ? '已複製房號 ✓' : `複製房號 ${hud.roomCode}`}
                        </button>
                        <button type="button" className="btn btn-active" onClick={copyInviteUrl}>
                          {copiedInviteUrl ? '已複製邀請網址 ✓' : '複製邀請網址'}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => netClientRef.current?.swapSeat()}
                        >
                          換隊／換邊
                        </button>
                        <button
                          type="button"
                          className={`btn ${
                            hud.players.find((p) => (p.slotId ?? p.slot) === hud.mySlotId)?.ready
                              ? 'btn-active'
                              : ''
                          }`}
                          onClick={() => netClientRef.current?.toggleReady()}
                        >
                          {hud.players.find((p) => (p.slotId ?? p.slot) === hud.mySlotId)?.ready
                            ? '已準備 ✓'
                            : '準備開打'}
                        </button>
                      </div>
                    )}

                    {hud && hud.mySlotId === 'playerA1' && hud.roomCode && (
                      <div className="settings-section-box">
                        <div className="bar-label" style={{ fontWeight: 700 }}>
                          房主即時開房規則（變更同步全員）：
                        </div>
                        <div className="cam-row">
                          <span className="bar-label">對戰：</span>
                          {(['singles', 'doubles'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`btn btn-compact ${hud.matchMode === m ? 'btn-active' : ''}`}
                              onClick={() => netClientRef.current?.updateRoomOptions({ matchMode: m })}
                            >
                              {m === 'singles' ? '1v1 單打' : '2v2 雙打'}
                            </button>
                          ))}
                        </div>
                        <div className="cam-row">
                          <span className="bar-label">局制：</span>
                          {(
                            [
                              ['BWF_21', '21分(3戰2勝)'],
                              ['BWF_11_BO3', '11分(3戰2勝)'],
                              ['BWF_11_SINGLE', '11分單局'],
                              ['BWF_15', '15分制'],
                            ] as Array<[RulePresetId, string]>
                          ).map(([pid, lbl]) => (
                            <button
                              key={pid}
                              type="button"
                              className={`btn btn-compact ${hud.rulePresetId === pid ? 'btn-active' : ''}`}
                              onClick={() => netClientRef.current?.updateRoomOptions({ presetId: pid })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <div className="cam-row">
                          <button
                            type="button"
                            className={`btn btn-compact ${hud.windEnabled ? 'btn-active' : ''}`}
                            onClick={() =>
                              netClientRef.current?.updateRoomOptions({ windEnabled: !hud.windEnabled })
                            }
                          >
                            風場：{hud.windEnabled ? '開啟' : '關閉'}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-compact ${hud.hawkEyeEnabled ? 'btn-active' : ''}`}
                            onClick={() =>
                              netClientRef.current?.updateRoomOptions({
                                hawkEyeEnabled: !hud.hawkEyeEnabled,
                              })
                            }
                          >
                            鷹眼：{hud.hawkEyeEnabled ? '開啟' : '關閉'}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-compact ${hud.assistPolicy === 'manual_only' ? 'btn-active' : ''}`}
                            onClick={() =>
                              netClientRef.current?.updateRoomOptions({
                                assistPolicy: hud.assistPolicy === 'open' ? 'manual_only' : 'open',
                              })
                            }
                          >
                            輔助：{hud.assistPolicy === 'open' ? '各自自訂' : '全房關閉'}
                          </button>
                        </div>
                        {hud.matchMode === 'doubles' && (
                          <div className="cam-row">
                            <span className="bar-label">AI 強度：</span>
                            {AI_DIFFICULTY_ORDER.map((d) => (
                              <button
                                key={d}
                                type="button"
                                className={`btn btn-compact ${hud.aiDifficulty === d ? 'btn-active' : ''}`}
                                onClick={() =>
                                  netClientRef.current?.updateRoomOptions({ aiDifficulty: d })
                                }
                              >
                                {AI_DIFFICULTY_META[d].label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="cam-row">
                      {hud?.mySlotId === 'playerA1' && hud.roomCode && (
                        <button
                          type="button"
                          className="btn btn-hawkeye"
                          onClick={() => netClientRef.current?.fillBotsAndStart()}
                        >
                          AI 補滿空位立即開賽
                        </button>
                      )}
                      <button type="button" className="btn" onClick={safeLeaveRoom}>
                        安全離開房間
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {activeModal === 'SETTINGS' && (
              <div className="settings-modal-shell">
                <div className="settings-modal-header">
                  <span className="settings-modal-title">
                    房號 {hud?.roomCode || '---'} · {hud?.matchMode === 'doubles' ? '2v2' : '1v1'} · 對戰設定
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

                {/* 1. 連線狀態與救援專區 */}
                <div className="settings-section-box">
                  <div className="panel-heading">
                    <span>連線狀態與救援專區</span>
                    {hud && (
                      <span className="ping-pill">
                        <span
                          className="ping-dot"
                          style={{ background: getPingQuality(hud.networkStats.pingMs).dotColorHex }}
                        />
                        {getPingQuality(hud.networkStats.pingMs).label} · {hud.networkStats.pingMs} ms
                      </span>
                    )}
                  </div>
                  <div className="cam-row">
                    {hud?.roomCode && (
                      <>
                        <button type="button" className="btn btn-compact btn-active" onClick={copyRoomCode}>
                          {copiedCode ? '已複製房號 ✓' : `房號 ${hud.roomCode}`}
                        </button>
                        <button type="button" className="btn btn-compact" onClick={copyInviteUrl}>
                          {copiedInviteUrl ? '已複製網址 ✓' : '複製邀請網址'}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="cam-row">
                    <button
                      type="button"
                      className="btn btn-compact btn-primary"
                      onClick={() => {
                        netClientRef.current?.requestResync();
                        toastController.show('已向伺服器強制同步最新狀態與發球權', 'info');
                        setShowSettings(false);
                        setMobileMenuOpen(false);
                      }}
                    >
                      強制同步狀態 (Resync)
                    </button>
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => {
                        netClientRef.current?.proposeRematch();
                        toastController.show('已送出重開一局邀請給對手', 'info');
                        setShowSettings(false);
                        setMobileMenuOpen(false);
                      }}
                    >
                      提議重開一局
                    </button>
                    <button type="button" className="btn btn-compact" onClick={safeLeaveRoom}>
                      安全離開房間
                    </button>
                  </div>
                </div>

                {/* 2. 個人操作與視聽設定（即時生效） */}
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
                  <span className="bar-label">落點標記：</span>
                  <button
                    type="button"
                    className={`btn btn-compact ${landingStyle === 'soft_realistic' ? 'btn-active' : ''}`}
                    onClick={() => handleLandingStyleChange('soft_realistic')}
                  >
                    柔和光暈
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
                  <span className="bar-label">穿線磅數：</span>
                  <input
                    type="range"
                    min={22}
                    max={34}
                    step={1}
                    value={stringTensionLbs}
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
                  <span className="bar-label">步伐輔助：</span>
                  <button
                    type="button"
                    className={`btn btn-compact ${hud && !hud.assistLocked && hud.assistMode !== 'off' ? 'btn-active' : ''}`}
                    disabled={hud?.assistLocked}
                    onClick={() => netClientRef.current?.cycleAssistMode()}
                  >
                    {hud?.assistLocked
                      ? '🔒 房主鎖定關閉'
                      : formatAssistModeLabel((hud?.assistMode ?? 'standard') as FootworkAssistMode)}
                  </button>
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
                </div>
                {!touchActive && (
                  <div className="key-guide-grid" style={{ marginTop: 8 }}>
                    <div><kbd>WASD</kbd> / <kbd>方向鍵</kbd></div><div>移動</div>
                    <div><kbd>左鍵</kbd> / <kbd>中鍵</kbd> / <kbd>右鍵</kbd></div><div>殺抽 / 高遠挑 / 過渡小球</div>
                    <div><kbd>Space</kbd> / <kbd>Shift</kbd></div><div>跳殺 / 啟動步與跨步</div>
                    <div><kbd>C</kbd> / <kbd>Esc</kbd> / <kbd>H</kbd></div><div>切視角 / 選單 / 隱藏快捷列</div>
                  </div>
                )}
                </div>
                {settingsHasMoreBelow && (
                  <div className="settings-scroll-fade" aria-hidden="true">
                    <span className="settings-scroll-cue">⌄ 下滑更多設定</span>
                  </div>
                )}
              </div>
            )}

            {activeModal === 'HAWKEYE_RESULT' && replay && (
              <>
                <div className="panel-heading">
                  <span>HAWK-EYE IRS · 權威同步判決</span>
                  <span>
                    挑戰方：{replay.outcome.challenger === hud?.mySlot ? '我方' : '對手'}
                  </span>
                </div>
                <div
                  className={`hawkeye-verdict-banner ${
                    replay.outcome.trueInBounds ? 'verdict-in' : 'verdict-out'
                  }`}
                >
                  <div className="verdict-main">{replay.outcome.trueInBounds ? 'IN' : 'OUT'}</div>
                  <div className="verdict-detail">
                    {replay.outcome.trueInBounds ? '壓線界內' : '界外'}{' '}
                    {replay.outcome.absDistanceToLineMm.toFixed(1)} mm ·{' '}
                    {replay.outcome.overturned
                      ? '挑戰成功！改判得分（保留次數）'
                      : `挑戰失敗！維持原判（剩餘 ${replay.outcome.challengesRemainingAfter} 次）`}
                  </div>
                </div>
              </>
            )}

            {activeModal === 'MATCH_END' && hud && (
              <>
                <div className="line-judge-call">
                  {hud.matchWinner === hud.mySlot ? '恭喜我方獲勝！' : '對手獲勝'} ({hud.gamesWon.playerA} :{' '}
                  {hud.gamesWon.playerB})
                </div>
                <div className="cam-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => netClientRef.current?.requestRematch()}
                  >
                    再來一局
                  </button>
                  <button type="button" className="btn" onClick={onExitToLobby}>
                    返回大廳
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
