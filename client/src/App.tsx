import {
  RedeemCodeVerifier,
  type AiDifficulty,
  type GamePlayMode,
  type MatchMode,
  type PlayerProfile,
} from '@aeroshuttle/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { OrientationGuard } from './components/OrientationGuard.js';
import { getDefaultServerUrl } from './net/networkTransport.js';
import { enterFullscreenLandscape, onHardwareBackButton } from './platform/NativeBridge.js';
import { LocalProfileRepository, ProfileService } from './profile/LocalProfileRepository.js';
import { MockLocalStoreAdapter, MockRewardedAdAdapter } from './profile/MockAdapters.js';
import { OfflineMatchViewport } from './scene/OfflineMatchViewport.js';
import { loadAiDifficulty, saveAiDifficulty } from './utils/aiDifficultyStorage.js';
import { loadAudioPrefs, saveAudioPrefs } from './utils/audioPrefsStorage.js';
import { loadReconnectSession, parseRoomCodeFromSearch } from './utils/roomInvite.js';
import {
  LobbyView,
  type OfflineLaunchConfig,
  type OnlineLaunchIntent,
} from './views/LobbyView.js';
import { OfflineMatchView } from './views/OfflineMatchView.js';
import { OnlineMatchView } from './views/OnlineMatchView.js';
import { SandboxView } from './views/SandboxView.js';

type ActiveRoute = 'lobby' | 'offline' | 'sandbox' | 'online';

export function App() {
  const [route, setRoute] = useState<ActiveRoute>('lobby');
  const [offlineMatchMode, setOfflineMatchMode] = useState<MatchMode>('singles');
  const [offlineAiDifficulty, setOfflineAiDifficulty] = useState<AiDifficulty>(() => loadAiDifficulty());
  const [offlinePlayMode, setOfflinePlayMode] = useState<GamePlayMode>('REALISTIC');
  const [offlineLaunchCfg, setOfflineLaunchCfg] = useState<OfflineLaunchConfig | null>(null);
  const [initialLobbyPanel, setInitialLobbyPanel] = useState<'HOME' | 'WORKSHOP'>('HOME');

  const profileService = useMemo(
    () =>
      new ProfileService(
        new LocalProfileRepository(),
        new MockLocalStoreAdapter(),
        new MockRewardedAdAdapter({ durationSec: 3, tickDelayMs: 1000 }),
      ),
    [],
  );
  const redeemVerifier = useMemo(() => new RedeemCodeVerifier(), []);
  const [profile, setProfile] = useState<PlayerProfile>(() => profileService.getProfile());

  const [initialInviteCode] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseRoomCodeFromSearch(window.location.search) : null,
  );
  const [reconnectHint] = useState(() => loadReconnectSession());
  const [onlineIntent, setOnlineIntent] = useState<OnlineLaunchIntent | null>(null);
  const [confirmExitOpen, setConfirmExitOpen] = useState<boolean>(false);
  const [splashVisible, setSplashVisible] = useState<boolean>(true);

  // Single persistent WebGLRenderer host shared across Living Arena Lobby & Offline Match
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const [sharedViewport, setSharedViewport] = useState<OfflineMatchViewport | null>(null);
  const usesLivingStage = route === 'lobby' || route === 'offline';

  useEffect(() => {
    void enterFullscreenLandscape();
    const timer = setTimeout(() => setSplashVisible(false), 650);
    const unsub = onHardwareBackButton(() => {
      setConfirmExitOpen((prev) => !prev);
    });
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  useEffect(() => {
    const host = stageHostRef.current;
    if (!usesLivingStage) {
      if (sharedViewport) {
        sharedViewport.dispose();
        setSharedViewport(null);
      }
      return;
    }
    if (!host || sharedViewport) {
      return;
    }
    try {
      const vp = new OfflineMatchViewport(host, { onHUDUpdate: () => {} }, 'singles');
      vp.setRacketModel(profile.equippedRacketId);
      vp.setStringTensionLbs(profile.stringTensionLbs);
      vp.setArcadeEquipment(profile.equippedArcadeWeaponId, profile.equippedUltimateId);
      vp.setPlayMode(profile.preferredPlayMode);
      const audioPrefs = loadAudioPrefs();
      vp.setAudioVolume(audioPrefs.volume);
      vp.setAudioMuted(audioPrefs.muted);
      vp.setStageMode('LOBBY_HOME');
      setSharedViewport(vp);
    } catch {
      // Headless / WebGL-unavailable environment fallback
      setSharedViewport(null);
    }
  }, [usesLivingStage]);

  useEffect(() => {
    if (!sharedViewport) return;
    if (route === 'lobby') {
      sharedViewport.setPaused(false);
      sharedViewport.setStageMode('LOBBY_HOME');
      sharedViewport.setCallbacks({ onHUDUpdate: () => {} });
    }
  }, [route, sharedViewport]);

  const handleProfileChange = (next: PlayerProfile) => {
    setProfile(next);
    setOfflinePlayMode(next.preferredPlayMode);
    if (sharedViewport) {
      sharedViewport.setRacketModel(next.equippedRacketId);
      sharedViewport.setStringTensionLbs(next.stringTensionLbs);
      sharedViewport.setArcadeEquipment(next.equippedArcadeWeaponId, next.equippedUltimateId);
    }
  };

  useEffect(() => {
    return () => {
      sharedViewport?.dispose();
    };
  }, []);

  const exitOverlay = confirmExitOpen ? (
    <div className="native-back-modal" role="dialog" aria-label="確認離開目前畫面">
      <div className="hud-card native-back-card">
        <h3>{route === 'lobby' ? '已在遊戲大廳' : '暫停並返回大廳？'}</h3>
        <p>
          {route === 'lobby'
            ? '偵測到返回鍵操作。為避免誤觸關閉，請直接選擇模式開始或手動切換應用程式。'
            : '若返回大廳，目前對戰或沙盒進度將結束。確定要離開嗎？'}
        </p>
        <div className="cam-row">
          <button type="button" className="btn btn-primary" onClick={() => setConfirmExitOpen(false)}>
            繼續遊玩
          </button>
          {route !== 'lobby' && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setConfirmExitOpen(false);
                setRoute('lobby');
              }}
            >
              返回大廳
            </button>
          )}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {/* Persistent Living Arena 3D Canvas (zero WebGLRenderer rebuild between Lobby/Workshop/Tour/Match) */}
      {usesLivingStage && (
        <div
          ref={stageHostRef}
          className="living-stage-canvas-host"
          aria-hidden="true"
        />
      )}

      {route === 'lobby' && (
        <LobbyView
          initialPanel={initialLobbyPanel}
          profileService={profileService}
          redeemVerifier={redeemVerifier}
          profile={profile}
          onProfileChange={handleProfileChange}
          onAudioPrefsChange={(prefs) => {
            saveAudioPrefs(prefs);
            sharedViewport?.setAudioVolume(prefs.volume);
            sharedViewport?.setAudioMuted(prefs.muted);
          }}
          initialRoomCode={initialInviteCode}
          reconnectCandidate={
            reconnectHint
              ? {
                  roomCode: reconnectHint.roomCode,
                  playerName: reconnectHint.playerName,
                  serverUrl: reconnectHint.serverUrl || getDefaultServerUrl(),
                  reconnectToken: reconnectHint.reconnectToken,
                }
              : null
          }
          onStageModeChange={(m) => sharedViewport?.setStageMode(m)}
          onPreviewArenaTheme={(t) => sharedViewport?.applyArenaTheme(t)}
          onInspectWorkshopItem={(kind, id) => sharedViewport?.setWorkshopInspectItem(kind, id)}
          onRotateWorkshopInspect={(dx, dy) => sharedViewport?.rotateWorkshopInspect(dx, dy)}
          onPluckTensionPreview={(lbs) => sharedViewport?.playStringPluckPreview(lbs)}
          onEnterOffline={(mMode, aiDiff, extra) => {
            setInitialLobbyPanel('HOME');
            setOfflineMatchMode(mMode);
            setOfflineAiDifficulty(aiDiff);
            setOfflinePlayMode(extra?.playMode ?? profile.preferredPlayMode);
            setOfflineLaunchCfg(extra ?? null);
            saveAiDifficulty(aiDiff);
            setRoute('offline');
          }}
          onEnterSandbox={() => {
            setInitialLobbyPanel('HOME');
            setRoute('sandbox');
          }}
          onEnterOnline={(intent) => {
            setInitialLobbyPanel('HOME');
            setOnlineIntent(intent);
            setRoute('online');
          }}
        />
      )}

      {route === 'offline' && (
        <OfflineMatchView
          initialMatchMode={offlineMatchMode}
          initialAiDifficulty={offlineAiDifficulty}
          initialPlayMode={offlinePlayMode}
          sharedViewport={sharedViewport}
          tourStop={offlineLaunchCfg?.tourStop ?? null}
          careerStage={offlineLaunchCfg?.careerStage ?? null}
          profileService={profileService}
          onProfileChange={handleProfileChange}
          onGoToWorkshop={() => {
            setInitialLobbyPanel('WORKSHOP');
            setRoute('lobby');
          }}
          onSwitchMode={(next) => {
            setInitialLobbyPanel('HOME');
            setRoute(next === 'sandbox' ? 'sandbox' : 'lobby');
          }}
        />
      )}

      {route === 'sandbox' && (
        <SandboxView
          onSwitchMode={(next) => setRoute(next === 'match' ? 'offline' : 'lobby')}
        />
      )}

      {route === 'online' && onlineIntent && (
        <OnlineMatchView
          launchIntent={onlineIntent}
          onGoToWorkshop={() => {
            setInitialLobbyPanel('WORKSHOP');
            setRoute('lobby');
          }}
          onExitToLobby={() => {
            setInitialLobbyPanel('HOME');
            setRoute('lobby');
          }}
        />
      )}

      <OrientationGuard />
      {exitOverlay}
      {splashVisible && (
        <div className="app-splash-overlay" aria-hidden="true">
          <div className="app-splash-card">
            <div className="app-splash-logo">AEROSHUTTLE 3D</div>
            <div className="app-splash-sub">240 Hz 擬真羽球物理引擎載入完成</div>
            <div className="app-splash-bar">
              <div className="app-splash-fill" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
