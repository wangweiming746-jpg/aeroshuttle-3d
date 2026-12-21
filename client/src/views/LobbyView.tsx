import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  type AiDifficulty,
  type EmptySlotPolicy,
  type LineJudgeMode,
  type MatchMode,
  type RacketModelId,
  type RoomAssistPolicy,
  type RoomRuleOptions,
  type RulePresetId,
} from '@aeroshuttle/shared';
import { loadAiDifficulty, saveAiDifficulty } from '../utils/aiDifficultyStorage.js';
import { parseRoomCodeFromSearch } from '../utils/roomInvite.js';
import { useEffect, useState } from 'react';
import { ProRacketShowcase } from '../components/ProRacketShowcase.js';
import { loadStringTensionLbs, saveStringTensionLbs } from '../audio/BwfBlastAudioEngine.js';
import { loadEquippedRacketId, saveEquippedRacketId } from '../scene/ProRacketBuilder.js';
import {
  type InputModePreference,
  loadInputModePreference,
  saveInputModePreference,
} from '../input/TouchInputController.js';
import { getDefaultServerUrl } from '../net/networkTransport.js';
import {
  type GraphicsQualityTier,
  QUALITY_TIER_LABELS,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';

export type OnlineLaunchIntent =
  | { kind: 'create'; playerName: string; serverUrl: string; options: RoomRuleOptions }
  | { kind: 'join'; playerName: string; serverUrl: string; roomCode: string; reconnectToken?: string }
  | { kind: 'quick'; playerName: string; serverUrl: string; options: RoomRuleOptions };

export interface LobbyViewProps {
  initialRoomCode?: string | null;
  reconnectCandidate?: {
    roomCode: string;
    playerName: string;
    serverUrl: string;
    reconnectToken: string;
  } | null;
  onEnterOffline: (matchMode: MatchMode, aiDifficulty: AiDifficulty) => void;
  onEnterSandbox: () => void;
  onEnterOnline: (intent: OnlineLaunchIntent) => void;
}

export function LobbyView({
  initialRoomCode,
  reconnectCandidate,
  onEnterOffline,
  onEnterSandbox,
  onEnterOnline,
}: LobbyViewProps) {
  const [playerName, setPlayerName] = useState<string>('Player');
  const [roomCode, setRoomCode] = useState<string>(() => {
    if (initialRoomCode) return initialRoomCode.toUpperCase();
    if (typeof window !== 'undefined') {
      return parseRoomCodeFromSearch(window.location.search) ?? '';
    }
    return '';
  });
  const [inviteDetected] = useState<boolean>(() =>
    Boolean(
      initialRoomCode ||
        (typeof window !== 'undefined' && parseRoomCodeFromSearch(window.location.search)),
    ),
  );
  const [matchMode, setMatchMode] = useState<MatchMode>('singles');
  const [offlineMatchMode, setOfflineMatchMode] = useState<MatchMode>('singles');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>(() => loadAiDifficulty());
  const [presetId, setPresetId] = useState<RulePresetId>('BWF_21');
  const [lineJudgeMode, setLineJudgeMode] = useState<LineJudgeMode>('realistic');
  const [egregiousErrorRate, setEgregiousErrorRate] = useState<number>(0.0005);
  const [assistPolicy, setAssistPolicy] = useState<RoomAssistPolicy>('open');
  const [windEnabled, setWindEnabled] = useState<boolean>(true);
  const [hawkEyeEnabled, setHawkEyeEnabled] = useState<boolean>(true);
  const [emptySlotPolicy, setEmptySlotPolicy] = useState<EmptySlotPolicy>('wait_human');
  const [debugEdgeEnabled, setDebugEdgeEnabled] = useState<boolean>(false);
  const [serverUrl, setServerUrl] = useState<string>(() => getDefaultServerUrl());
  const [formError, setFormError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [inputPref, setInputPref] = useState<InputModePreference>(() => loadInputModePreference());
  const [qualityTier, setQualityTier] = useState<GraphicsQualityTier>(() => loadGraphicsQuality());
  const [equippedRacket, setEquippedRacket] = useState<RacketModelId>(() => loadEquippedRacketId());
  const [stringTensionLbs, setStringTensionLbs] = useState<number>(() => loadStringTensionLbs());
  const [isPureMobileTouch] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const fineHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    return coarse && !fineHover;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const options: RoomRuleOptions = {
    presetId,
    lineJudgeMode,
    debugEdgeEnabled,
    matchMode,
    assistPolicy,
    egregiousErrorRate,
    aiDifficulty,
    windEnabled,
    hawkEyeEnabled,
    emptySlotPolicy,
  };

  const handleJoin = () => {
    const cleaned = roomCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setFormError('請輸入 6 碼房間代碼');
      return;
    }
    setFormError(null);
    onEnterOnline({ kind: 'join', playerName: playerName.trim() || 'Player', serverUrl, roomCode: cleaned });
  };

  return (
    <div className="lobby-root">
      <div className="lobby-bg-glow" />
      <div className="lobby-container">
        <header className="lobby-header">
          <div className="lobby-badge">PROJECT: AEROSHUTTLE // M7 CROSS-PLATFORM PWA & TOUCH</div>
          <h1 className="lobby-title">極度擬真 3D 羽球競技</h1>
          <p className="lobby-subtitle">
            240 Hz RK4 氣動物理 · 1v1 / 2v2 BWF 雙打輪轉 · 3D 鷹眼系統 · 電腦鍵鼠與手機橫屏觸控跨平台連線
          </p>
          <div className="lobby-platform-bar">
            {!isPureMobileTouch && (
              <div className="lobby-platform-group lobby-input-group">
                <span className="lobby-platform-label">操作裝置</span>
                {(['auto', 'desktop', 'touch'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`btn btn-compact ${inputPref === m ? 'btn-active' : ''}`}
                    onClick={() => {
                      setInputPref(m);
                      saveInputModePreference(m);
                    }}
                  >
                    {m === 'auto' ? '自動偵測' : m === 'desktop' ? '電腦鍵鼠' : '手機觸控'}
                  </button>
                ))}
              </div>
            )}
            <div className="lobby-platform-group lobby-quality-group">
              <span className="lobby-platform-label">畫質預設</span>
              {(['HIGH', 'BALANCED', 'POWER_SAVER'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  className={`btn btn-compact ${qualityTier === tier ? 'btn-active' : ''}`}
                  onClick={() => {
                    setQualityTier(tier);
                    saveGraphicsQuality(tier);
                  }}
                >
                  {QUALITY_TIER_LABELS[tier]}
                </button>
              ))}
            </div>
          </div>
          {!isOnline && (
            <div className="lobby-offline-banner" role="status">
              目前處於離線狀態 — 仍可暢玩「離線 AI 單／雙打」與「發球機沙盒」；恢復連線後可進行線上對戰。
            </div>
          )}
        </header>

        <div className="lobby-grid lobby-landscape-2col">
          {/* Primary Left Column (on mobile landscape): Quick Offline AI 1v1 / 2v2 */}
          <section className="hud-card lobby-card lobby-offline-card" data-testid="lobby-offline-card">
            <div className="lobby-card-header">
              <span className="lobby-tag tag-offline">OFFLINE AI 1v1 / 2v2</span>
              <h2>快速離線 AI 對戰</h2>
              <p className="lobby-card-desc">
                單打或 2v2 雙打，完整 BWF 21/15 分制、3D 鷹眼與 HRTF 空間音效。
              </p>
            </div>
            <div className="cam-row">
              <button
                type="button"
                className={`btn ${offlineMatchMode === 'singles' ? 'btn-active' : ''}`}
                onClick={() => setOfflineMatchMode('singles')}
              >
                1v1 單打
              </button>
              <button
                type="button"
                className={`btn ${offlineMatchMode === 'doubles' ? 'btn-active' : ''}`}
                onClick={() => setOfflineMatchMode('doubles')}
              >
                2v2 雙打
              </button>
            </div>
            <div className="lobby-field">
              <span>AI 強度</span>
              <div className="cam-row">
                {AI_DIFFICULTY_ORDER.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`btn btn-compact ${aiDifficulty === d ? 'btn-active' : ''}`}
                    onClick={() => {
                      setAiDifficulty(d);
                      saveAiDifficulty(d);
                    }}
                  >
                    {AI_DIFFICULTY_META[d].label}
                  </button>
                ))}
              </div>
              <small className="lobby-hint-text">
                {AI_DIFFICULTY_META[aiDifficulty].description}
              </small>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="lobby-start-offline-btn"
              onClick={() => onEnterOffline(offlineMatchMode, aiDifficulty)}
            >
              開始離線 {offlineMatchMode === 'doubles' ? '2v2 雙打' : '1v1 單打'}
            </button>

            <details className="lobby-dev-details">
              <summary>專屬球拍架與穿線磅數預覽（{stringTensionLbs} lbs）</summary>
              <div className="lobby-dev-body">
                <ProRacketShowcase
                  racketId={equippedRacket}
                  stringTensionLbs={stringTensionLbs}
                  compact
                  onSelectRacket={(id) => {
                    setEquippedRacket(saveEquippedRacketId(id));
                  }}
                />
                <div className="cam-row">
                  <span className="bar-label">穿線：</span>
                  {([24, 26, 28, 30] as const).map((lbs) => (
                    <button
                      key={lbs}
                      type="button"
                      className={`btn btn-compact ${stringTensionLbs === lbs ? 'btn-active' : ''}`}
                      onClick={() => {
                        setStringTensionLbs(saveStringTensionLbs(lbs));
                      }}
                    >
                      {lbs} lbs
                    </button>
                  ))}
                </div>
              </div>
            </details>

            <details className="lobby-dev-details lobby-sandbox-drawer" data-testid="lobby-sandbox-drawer">
              <summary>開發者／物理實驗室（M2 發球機沙盒）</summary>
              <div className="lobby-dev-body">
                <p className="lobby-hint-text">
                  自由調整初速、仰角、旋轉與順逆風，搭配 0.1x 慢動作檢視 180° 翻轉與球網 CCD。
                </p>
                <button type="button" className="btn btn-compact btn-active" onClick={onEnterSandbox}>
                  進入發球機沙盒
                </button>
              </div>
            </details>
          </section>

          {/* Right Column: Online Multiplayer Card */}
          <section className="hud-card lobby-card lobby-card-primary" data-testid="lobby-online-card">
            <div className="lobby-card-header">
              <span className="lobby-tag tag-online">ONLINE 1v1 / 2v2</span>
              <h2>線上即時對戰</h2>
              <p className="lobby-card-desc">
                權威伺服器 240 Hz 物理同步、延遲補償與雙端同步 3D 鷹眼。
              </p>
            </div>

            <div className="lobby-form">
              <label className="lobby-field">
                <span>玩家暱稱</span>
                <input
                  type="text"
                  maxLength={16}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="輸入你的名稱"
                />
              </label>

              <div className="lobby-field">
                <span>對戰規模</span>
                <div className="cam-row">
                  <button
                    type="button"
                    className={`btn btn-compact ${matchMode === 'singles' ? 'btn-active' : ''}`}
                    onClick={() => setMatchMode('singles')}
                  >
                    1v1 單打
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${matchMode === 'doubles' ? 'btn-active' : ''}`}
                    onClick={() => setMatchMode('doubles')}
                  >
                    2v2 雙打
                  </button>
                </div>
              </div>

              <div className="lobby-field lobby-hide-short">
                <span>房主開房賽制</span>
                <div className="cam-row">
                  <button
                    type="button"
                    className={`btn btn-compact ${presetId === 'BWF_21' ? 'btn-active' : ''}`}
                    onClick={() => setPresetId('BWF_21')}
                  >
                    21 分制（3戰2勝）
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${presetId === 'BWF_11_BO3' ? 'btn-active' : ''}`}
                    onClick={() => setPresetId('BWF_11_BO3')}
                  >
                    11 分快打（3戰2勝）
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${presetId === 'BWF_11_SINGLE' ? 'btn-active' : ''}`}
                    onClick={() => setPresetId('BWF_11_SINGLE')}
                  >
                    11 分單局決勝
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${presetId === 'BWF_15' ? 'btn-active' : ''}`}
                    onClick={() => setPresetId('BWF_15')}
                  >
                    BWF 15 分制
                  </button>
                </div>
              </div>

              <div className="lobby-field lobby-hide-short">
                <span>場館風場與鷹眼系統</span>
                <div className="cam-row">
                  <button
                    type="button"
                    className={`btn btn-compact ${windEnabled ? 'btn-active' : ''}`}
                    onClick={() => setWindEnabled(true)}
                  >
                    風場開啟
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${!windEnabled ? 'btn-active' : ''}`}
                    onClick={() => setWindEnabled(false)}
                  >
                    無風公平
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${hawkEyeEnabled ? 'btn-active' : ''}`}
                    onClick={() => setHawkEyeEnabled(true)}
                  >
                    鷹眼開啟
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${!hawkEyeEnabled ? 'btn-active' : ''}`}
                    onClick={() => setHawkEyeEnabled(false)}
                  >
                    關閉鷹眼
                  </button>
                </div>
              </div>

              <div className="lobby-field lobby-hide-short">
                <span>司線初判模式</span>
                <div className="cam-row">
                  <button
                    type="button"
                    className={`btn btn-compact ${lineJudgeMode === 'realistic' ? 'btn-active' : ''}`}
                    onClick={() => setLineJudgeMode('realistic')}
                  >
                    擬真司線 (±35mm)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${lineJudgeMode === 'exact' ? 'btn-active' : ''}`}
                    onClick={() => setLineJudgeMode('exact')}
                  >
                    絕對精準司線
                  </button>
                </div>
              </div>

              {lineJudgeMode === 'realistic' && (
                <div className="lobby-field lobby-hide-short">
                  <span>極低機率離譜誤判（≤100mm）</span>
                  <div className="cam-row">
                    {([0.0001, 0.0005, 0.001] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`btn btn-compact ${Math.abs(egregiousErrorRate - r) < 1e-6 ? 'btn-active' : ''}`}
                        onClick={() => setEgregiousErrorRate(r)}
                      >
                        {(r * 100).toFixed(2)}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="lobby-field lobby-hide-short">
                <span>步伐輔助規範</span>
                <div className="cam-row">
                  <button
                    type="button"
                    className={`btn btn-compact ${assistPolicy === 'open' ? 'btn-active' : ''}`}
                    onClick={() => setAssistPolicy('open')}
                  >
                    各自自訂（預設）
                  </button>
                  <button
                    type="button"
                    className={`btn btn-compact ${assistPolicy === 'manual_only' ? 'btn-active' : ''}`}
                    onClick={() => setAssistPolicy('manual_only')}
                  >
                    全房關閉（純手動競技）
                  </button>
                </div>
              </div>

              {matchMode === 'doubles' && (
                <div className="lobby-field lobby-hide-short">
                  <span>2v2 空位與 AI 強度</span>
                  <div className="cam-row">
                    <button
                      type="button"
                      className={`btn btn-compact ${emptySlotPolicy === 'wait_human' ? 'btn-active' : ''}`}
                      onClick={() => setEmptySlotPolicy('wait_human')}
                    >
                      真人等待
                    </button>
                    <button
                      type="button"
                      className={`btn btn-compact ${emptySlotPolicy === 'fill_ai' ? 'btn-active' : ''}`}
                      onClick={() => setEmptySlotPolicy('fill_ai')}
                    >
                      AI 補位
                    </button>
                    {AI_DIFFICULTY_ORDER.map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`btn btn-compact ${aiDifficulty === d ? 'btn-active' : ''}`}
                        onClick={() => {
                          setAiDifficulty(d);
                          saveAiDifficulty(d);
                        }}
                      >
                        {AI_DIFFICULTY_META[d].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {reconnectCandidate && (
                <div className="lobby-offline-banner">
                  偵測到先前對戰房間 <strong>{reconnectCandidate.roomCode}</strong>（15 秒斷線重連保護）：
                  <button
                    type="button"
                    className="btn btn-compact btn-primary"
                    style={{ marginLeft: 8 }}
                    onClick={() =>
                      onEnterOnline({
                        kind: 'join',
                        playerName: reconnectCandidate.playerName,
                        serverUrl: reconnectCandidate.serverUrl,
                        roomCode: reconnectCandidate.roomCode,
                        reconnectToken: reconnectCandidate.reconnectToken,
                      })
                    }
                  >
                    一鍵重回對戰
                  </button>
                </div>
              )}

              {inviteDetected && roomCode && (
                <div className="lobby-offline-banner">
                  已從邀請網址自動帶入房號 <strong>{roomCode}</strong>，點擊下方「加入房間」即可進房。
                </div>
              )}

              <div className="lobby-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!isOnline}
                  onClick={() =>
                    onEnterOnline({
                      kind: 'create',
                      playerName: playerName.trim() || 'Host',
                      serverUrl,
                      options,
                    })
                  }
                >
                  建立線上房間
                </button>
                <button
                  type="button"
                  className="btn btn-hawkeye"
                  disabled={!isOnline}
                  onClick={() =>
                    onEnterOnline({
                      kind: 'quick',
                      playerName: playerName.trim() || 'Player',
                      serverUrl,
                      options,
                    })
                  }
                >
                  快速配對
                </button>
              </div>

              <div className="lobby-divider" />

              <div className="lobby-join-row">
                <input
                  type="text"
                  maxLength={8}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="輸入房號 (例如 A7K9P2)"
                />
                <button type="button" className="btn" disabled={!isOnline} onClick={handleJoin}>
                  加入房間
                </button>
              </div>

              {formError && <div className="lobby-error">{formError}</div>}

              <details className="lobby-dev-details">
                <summary>進階連線／開發者資訊</summary>
                <div className="lobby-dev-body">
                  <label className="lobby-field">
                    <span>WebSocket Server URL</span>
                    <input
                      type="text"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                    />
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={debugEdgeEnabled}
                      onChange={(e) => setDebugEdgeEnabled(e.target.checked)}
                    />
                    <span>啟用房主除錯邊緣球（僅供測試同步鷹眼）</span>
                  </label>
                </div>
              </details>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
