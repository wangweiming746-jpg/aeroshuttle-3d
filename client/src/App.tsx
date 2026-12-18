import type { AiDifficulty, MatchMode } from '@aeroshuttle/shared';
import { useEffect, useState } from 'react';
import { OrientationGuard } from './components/OrientationGuard.js';
import { enterFullscreenLandscape, onHardwareBackButton } from './platform/NativeBridge.js';
import { loadAiDifficulty, saveAiDifficulty } from './utils/aiDifficultyStorage.js';
import { getDefaultServerUrl } from './net/networkTransport.js';
import { loadReconnectSession, parseRoomCodeFromSearch } from './utils/roomInvite.js';
import { LobbyView, type OnlineLaunchIntent } from './views/LobbyView.js';
import { OfflineMatchView } from './views/OfflineMatchView.js';
import { OnlineMatchView } from './views/OnlineMatchView.js';
import { SandboxView } from './views/SandboxView.js';

type ActiveRoute = 'lobby' | 'offline' | 'sandbox' | 'online';

export function App() {
  const [route, setRoute] = useState<ActiveRoute>('lobby');
  const [offlineMatchMode, setOfflineMatchMode] = useState<MatchMode>('singles');
  const [offlineAiDifficulty, setOfflineAiDifficulty] = useState<AiDifficulty>(() => loadAiDifficulty());
  const [initialInviteCode] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseRoomCodeFromSearch(window.location.search) : null,
  );
  const [reconnectHint] = useState(() => loadReconnectSession());
  const [onlineIntent, setOnlineIntent] = useState<OnlineLaunchIntent | null>(null);
  const [confirmExitOpen, setConfirmExitOpen] = useState<boolean>(false);
  const [splashVisible, setSplashVisible] = useState<boolean>(true);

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

  let content = (
    <LobbyView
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
      onEnterOffline={(mMode, aiDiff) => {
        setOfflineMatchMode(mMode);
        setOfflineAiDifficulty(aiDiff);
        saveAiDifficulty(aiDiff);
        setRoute('offline');
      }}
      onEnterSandbox={() => setRoute('sandbox')}
      onEnterOnline={(intent) => {
        setOnlineIntent(intent);
        setRoute('online');
      }}
    />
  );

  if (route === 'offline') {
    content = (
      <OfflineMatchView
        initialMatchMode={offlineMatchMode}
        initialAiDifficulty={offlineAiDifficulty}
        onSwitchMode={(next) => setRoute(next === 'sandbox' ? 'sandbox' : 'lobby')}
      />
    );
  } else if (route === 'sandbox') {
    content = (
      <SandboxView
        onSwitchMode={(next) => setRoute(next === 'match' ? 'offline' : 'lobby')}
      />
    );
  } else if (route === 'online' && onlineIntent) {
    content = (
      <OnlineMatchView
        launchIntent={onlineIntent}
        onExitToLobby={() => setRoute('lobby')}
      />
    );
  }

  return (
    <>
      {content}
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
