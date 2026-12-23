import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  type AiDifficulty,
  type FootworkAssistMode,
  type LineJudgeMode,
  type MatchMode,
  type RulePresetId,
} from '@aeroshuttle/shared';
import { useEffect, useState } from 'react';
import type { InputModePreference } from '../input/TouchInputController.js';
import type { FirstPersonRacketMode } from '../scene/FirstPersonRacketViewmodel.js';
import type { LandingIndicatorStyle } from '../scene/footworkAssistVisuals.js';
import type { GraphicsQualityTier } from '../scene/GraphicsQualityManager.js';
import { GameSegmentedControl, GameSlider, GameToggleSwitch } from './GameControls.js';
import {
  IconArrowRight,
  IconCheck,
  IconClose,
  IconCpu,
  IconExit,
  IconEye,
  IconKey,
  IconRefresh,
  IconSliders,
  IconVolume2,
  IconVolumeMute,
} from './UiIcons.js';

export type SettingsTabId = 'MATCH' | 'CAMERA' | 'AV' | 'SYSTEM';
export type SettingsContext = 'lobby' | 'offline' | 'online';

export interface SystemSettingsModalProps {
  context: SettingsContext;
  initialTab?: SettingsTabId;
  fps: number;
  matchModeBadge?: '1V1' | '2V2';
  roomCode?: string;
  isPureMobileTouch?: boolean;
  // MATCH (Offline)
  difficulty?: AiDifficulty;
  onDifficultyChange?: (d: AiDifficulty) => void;
  draftMatchMode?: MatchMode;
  onDraftMatchModeChange?: (m: MatchMode) => void;
  draftRulePreset?: RulePresetId;
  onDraftRulePresetChange?: (p: RulePresetId) => void;
  draftLineJudgeMode?: LineJudgeMode;
  onDraftLineJudgeModeChange?: (m: LineJudgeMode) => void;
  assistMode?: FootworkAssistMode;
  onAssistModeChange?: (m: FootworkAssistMode) => void;
  // MATCH (Online rescue)
  pingLabel?: string;
  pingMs?: number;
  pingDotColor?: string;
  copiedCode?: boolean;
  copiedInviteUrl?: boolean;
  onCopyRoomCode?: () => void;
  onCopyInviteUrl?: () => void;
  onRequestResync?: () => void;
  onProposeRematch?: () => void;
  // CAMERA
  cameraMode?: 'chase' | 'first_person' | 'broadcast';
  onCameraModeChange?: (m: 'chase' | 'first_person' | 'broadcast') => void;
  fpvRacketMode?: FirstPersonRacketMode;
  onFpvRacketModeChange?: (m: FirstPersonRacketMode) => void;
  landingStyle?: LandingIndicatorStyle;
  onLandingStyleChange?: (s: LandingIndicatorStyle) => void;
  shuttleScale?: number;
  onShuttleScaleChange?: (s: number) => void;
  cameraShakeEnabled?: boolean;
  onCameraShakeChange?: (enabled: boolean) => void;
  // AV
  volume: number;
  onVolumeChange: (v: number) => void;
  muted: boolean;
  onMutedChange: (m: boolean) => void;
  qualityTier: GraphicsQualityTier;
  onQualityTierChange: (t: GraphicsQualityTier) => void;
  inputPref?: InputModePreference;
  onInputPrefChange?: (pref: InputModePreference) => void;
  touchActive?: boolean;
  onToggleTouchPreview?: () => void;
  // SYSTEM
  redeemInput?: string;
  onRedeemInputChange?: (val: string) => void;
  onRedeemSubmit?: () => void;
  redeemStatus?: string | null;
  labUnlocked?: boolean;
  onEnterSandbox?: () => void;
  // Quick actions & footer
  onGoToWorkshop?: () => void;
  onRestartMatch?: () => void;
  onReturnToLobby?: () => void;
  onApplyAndReturn: () => void;
  onClose: () => void;
  testId?: string;
}

const QUALITY_CARDS: ReadonlyArray<{
  id: GraphicsQualityTier;
  title: string;
  code: string;
  spec: string;
  badge?: string;
}> = [
  {
    id: 'HIGH',
    title: '高畫質',
    code: 'HIGH',
    spec: '60 FPS · 全特效動態光影',
  },
  {
    id: 'BALANCED',
    title: '平衡',
    code: 'BALANCED',
    spec: '60 FPS · 推薦手機均衡',
    badge: '推薦',
  },
  {
    id: 'POWER_SAVER',
    title: '省電',
    code: 'ECO',
    spec: '低發熱 · 關體積光與震動',
  },
];

const TABS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
  sub: string;
  renderIcon: () => React.ReactNode;
}> = [
  { id: 'MATCH', label: '對戰與規則', sub: 'MATCH', renderIcon: () => <IconSliders size={17} /> },
  { id: 'CAMERA', label: '視角與手感', sub: 'CAMERA', renderIcon: () => <IconEye size={17} /> },
  { id: 'AV', label: '畫面與音效', sub: 'AV', renderIcon: () => <IconVolume2 size={17} /> },
  { id: 'SYSTEM', label: '序號與系統', sub: 'SYSTEM', renderIcon: () => <IconCpu size={17} /> },
];

export function SystemSettingsModal(props: SystemSettingsModalProps) {
  const {
    context,
    initialTab,
    fps,
    matchModeBadge,
    roomCode,
    isPureMobileTouch = false,
    difficulty = 'INTERMEDIATE',
    onDifficultyChange,
    draftMatchMode = 'singles',
    onDraftMatchModeChange,
    draftRulePreset = 'BWF_21',
    onDraftRulePresetChange,
    draftLineJudgeMode = 'realistic',
    onDraftLineJudgeModeChange,
    assistMode = 'standard',
    onAssistModeChange,
    pingLabel,
    pingMs,
    pingDotColor,
    copiedCode = false,
    copiedInviteUrl = false,
    onCopyRoomCode,
    onCopyInviteUrl,
    onRequestResync,
    onProposeRematch,
    cameraMode = 'chase',
    onCameraModeChange,
    fpvRacketMode = 'racket',
    onFpvRacketModeChange,
    landingStyle = 'soft_realistic',
    onLandingStyleChange,
    shuttleScale = 1.5,
    onShuttleScaleChange,
    cameraShakeEnabled = true,
    onCameraShakeChange,
    volume,
    onVolumeChange,
    muted,
    onMutedChange,
    qualityTier,
    onQualityTierChange,
    inputPref = 'auto',
    onInputPrefChange,
    touchActive = false,
    onToggleTouchPreview,
    redeemInput = '',
    onRedeemInputChange,
    onRedeemSubmit,
    redeemStatus,
    labUnlocked = false,
    onEnterSandbox,
    onGoToWorkshop,
    onRestartMatch,
    onReturnToLobby,
    onApplyAndReturn,
    onClose,
    testId,
  } = props;

  const defaultTab: SettingsTabId = initialTab ?? (context === 'lobby' ? 'AV' : 'MATCH');
  const [activeTab, setActiveTab] = useState<SettingsTabId>(defaultTab);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const inMatch = context !== 'lobby';
  const showInputRow = !isPureMobileTouch && (onInputPrefChange || onToggleTouchPreview);

  return (
    <div
      className="sys-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="系統設定"
      data-testid={testId ?? 'system-settings-modal'}
    >
      <div className="sys-settings-panel">
        <div className="sys-settings-toplight" aria-hidden="true" />

        {/* Fixed Top Bar (52px desktop / 44px compact landscape) */}
        <header className="sys-settings-header settings-modal-header">
          <div className="sys-settings-title-group">
            <h2 className="sys-settings-title">系統設定</h2>
            <span className="sys-settings-sub">SETTINGS // SYSTEM CONFIG</span>
            {inMatch && matchModeBadge && (
              <span className="sys-settings-mode-badge">{matchModeBadge}</span>
            )}
            {context === 'online' && roomCode && (
              <span className="sys-settings-mode-badge is-gold">ROOM {roomCode}</span>
            )}
          </div>
          <div className="sys-settings-header-right">
            <span className="sys-fps-badge">{fps} FPS</span>
            <button
              type="button"
              className="sys-close-btn"
              data-testid="settings-close-btn"
              aria-label="關閉設定"
              onClick={onClose}
            >
              <IconClose size={17} />
            </button>
          </div>
        </header>

        {/* Main Body: Left Vertical Tab Rail (180px) + Right 2-Column No-Scroll Matrix */}
        <div className="sys-settings-body">
          <nav className="sys-tab-rail" role="tablist" aria-label="設定分類" aria-orientation="vertical">
            {TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`settings-tab-${t.id.toLowerCase()}`}
                  className={`sys-tab-btn ${active ? 'is-active' : ''}`}
                  onClick={() => setActiveTab(t.id)}
                >
                  <span className="sys-tab-glow-bar" aria-hidden="true" />
                  <span className="sys-tab-icon">{t.renderIcon()}</span>
                  <span className="sys-tab-text">
                    <strong>{t.label}</strong>
                    <small>{t.sub}</small>
                  </span>
                </button>
              );
            })}
          </nav>

          <section
            className="sys-content-area"
            role="tabpanel"
            aria-label={TABS.find((t) => t.id === activeTab)?.label ?? '設定內容'}
          >
            {/* 1. MATCH */}
            {activeTab === 'MATCH' && (
              <div className="sys-matrix-grid" data-testid="settings-panel-match">
                {context === 'online' ? (
                  <>
                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>連線品質</strong>
                        <span>即時延遲與伺服器同步狀態</span>
                      </div>
                      <div className="sys-row-control">
                        <span className="sys-status-pill">
                          <span
                            className="sys-status-dot"
                            style={{ background: pingDotColor ?? '#22c55e' }}
                          />
                          {pingLabel ?? '連線良好'} · {pingMs ?? 0} ms
                        </span>
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>房號與邀請</strong>
                        <span>複製 6 碼代碼或直連邀請連結</span>
                      </div>
                      <div className="sys-row-control sys-btn-group">
                        <button
                          type="button"
                          className="sys-action-chip is-cyan"
                          onClick={onCopyRoomCode}
                        >
                          {copiedCode ? '已複製 ✓' : `房號 ${roomCode || '---'}`}
                        </button>
                        <button type="button" className="sys-action-chip" onClick={onCopyInviteUrl}>
                          {copiedInviteUrl ? '已複製網址 ✓' : '複製網址'}
                        </button>
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>步伐輔助</strong>
                        <span>接球引導與自動補位強度</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<FootworkAssistMode>
                          ariaLabel="步伐輔助"
                          compact
                          value={assistMode}
                          onChange={(m) => onAssistModeChange?.(m)}
                          options={[
                            { value: 'off', label: '關閉' },
                            { value: 'standard', label: '標準' },
                            { value: 'assisted', label: '輔助' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>強制同步狀態</strong>
                        <span>異常卡球時立即對齊伺服器</span>
                      </div>
                      <div className="sys-row-control">
                        <button type="button" className="sys-action-chip is-cyan" onClick={onRequestResync}>
                          <IconRefresh size={13} />
                          <span>Resync</span>
                        </button>
                      </div>
                    </div>

                    {onGoToWorkshop && (
                      <div className="sys-row-card sys-row-span2 sys-row-shortcut">
                        <div className="sys-row-meta">
                          <strong>球拍與裝備</strong>
                          <span>前往活球館 3D 球拍架工坊調整球拍與穿線磅數</span>
                        </div>
                        <button
                          type="button"
                          className="sys-action-chip is-gold"
                          onClick={onGoToWorkshop}
                        >
                          <span>前往更換球拍</span>
                          <IconArrowRight size={14} />
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="sys-row-card sys-row-span2">
                      <div className="sys-row-meta">
                        <strong>AI 強度</strong>
                        <span>決定對手球路精度、反應速度與進攻壓迫</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<AiDifficulty>
                          ariaLabel="AI 強度"
                          value={difficulty}
                          onChange={(d) => onDifficultyChange?.(d)}
                          options={AI_DIFFICULTY_ORDER.map((d) => ({
                            value: d,
                            label: AI_DIFFICULTY_META[d].label,
                          }))}
                        />
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>賽制</strong>
                        <span>套用後將以新陣容重開本局</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<MatchMode>
                          ariaLabel="賽制"
                          compact
                          value={draftMatchMode}
                          onChange={(m) => onDraftMatchModeChange?.(m)}
                          options={[
                            { value: 'singles', label: '1v1 單打' },
                            { value: 'doubles', label: '2v2 雙打' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>局分規則</strong>
                        <span>BWF 標準三戰兩勝制</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<RulePresetId>
                          ariaLabel="局分規則"
                          compact
                          value={draftRulePreset}
                          onChange={(p) => onDraftRulePresetChange?.(p)}
                          options={[
                            { value: 'BWF_21', label: '21 分' },
                            { value: 'BWF_15', label: '15 分' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>司線模式</strong>
                        <span>擬真模式可觸發 ±35mm 鷹眼挑戰</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<LineJudgeMode>
                          ariaLabel="司線模式"
                          compact
                          value={draftLineJudgeMode}
                          onChange={(m) => onDraftLineJudgeModeChange?.(m)}
                          options={[
                            { value: 'realistic', label: '擬真 ±35mm' },
                            { value: 'exact', label: '絕對精準' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="sys-row-card">
                      <div className="sys-row-meta">
                        <strong>步伐輔助</strong>
                        <span>自動引導啟動步與接球站位</span>
                      </div>
                      <div className="sys-row-control">
                        <GameSegmentedControl<FootworkAssistMode>
                          ariaLabel="步伐輔助"
                          compact
                          value={assistMode}
                          onChange={(m) => onAssistModeChange?.(m)}
                          options={[
                            { value: 'off', label: '關閉' },
                            { value: 'standard', label: '標準' },
                            { value: 'assisted', label: '輔助' },
                          ]}
                        />
                      </div>
                    </div>

                    {inMatch && onGoToWorkshop && (
                      <div className="sys-row-card sys-row-span2 sys-row-shortcut">
                        <div className="sys-row-meta">
                          <strong>裝備切換</strong>
                          <span>球拍已移至 3D 球拍架工坊，隨時可前往調整</span>
                        </div>
                        <button
                          type="button"
                          className="sys-action-chip is-gold"
                          data-testid="settings-goto-workshop-btn"
                          onClick={onGoToWorkshop}
                        >
                          <span>前往更換球拍</span>
                          <IconArrowRight size={14} />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* 2. CAMERA */}
            {activeTab === 'CAMERA' && (
              <div className="sys-matrix-grid" data-testid="settings-panel-camera">
                <div className="sys-row-card sys-row-span2">
                  <div className="sys-row-meta">
                    <strong>鏡頭視角</strong>
                    <span>依習慣切換追尾視野、沉浸第一人稱或轉播視角</span>
                  </div>
                  <div className="sys-row-control">
                    <GameSegmentedControl<'chase' | 'first_person' | 'broadcast'>
                      ariaLabel="鏡頭視角"
                      value={cameraMode}
                      onChange={(m) => onCameraModeChange?.(m)}
                      options={[
                        { value: 'chase', label: '追尾' },
                        { value: 'first_person', label: '第一人稱' },
                        { value: 'broadcast', label: '轉播' },
                      ]}
                    />
                  </div>
                </div>

                <div className="sys-row-card">
                  <div className="sys-row-meta">
                    <strong>第一人稱持拍</strong>
                    <span>前景雙手與球拍顯示方式</span>
                  </div>
                  <div className="sys-row-control">
                    <GameSegmentedControl<FirstPersonRacketMode>
                      ariaLabel="第一人稱持拍"
                      compact
                      value={fpvRacketMode}
                      onChange={(m) => onFpvRacketModeChange?.(m)}
                      options={[
                        { value: 'racket', label: '俐落球拍' },
                        { value: 'clean', label: '純淨無拍' },
                      ]}
                    />
                  </div>
                </div>

                <div className="sys-row-card">
                  <div className="sys-row-meta">
                    <strong>落點樣式</strong>
                    <span>地面預判標記與陰影強度</span>
                  </div>
                  <div className="sys-row-control">
                    <GameSegmentedControl<LandingIndicatorStyle>
                      ariaLabel="落點樣式"
                      compact
                      value={landingStyle}
                      onChange={(s) => onLandingStyleChange?.(s)}
                      options={[
                        { value: 'soft_realistic', label: '柔和擬真' },
                        { value: 'shadow_only', label: '僅陰影' },
                      ]}
                    />
                  </div>
                </div>

                <div className="sys-row-card">
                  <div className="sys-row-meta">
                    <strong>球體縮放</strong>
                    <span>提升高速來球辨識清晰度</span>
                  </div>
                  <div className="sys-row-control">
                    <GameSegmentedControl<number>
                      ariaLabel="球體縮放"
                      compact
                      value={shuttleScale}
                      onChange={(sc) => onShuttleScaleChange?.(sc)}
                      options={[
                        { value: 1.0, label: '1.0x' },
                        { value: 1.5, label: '1.5x' },
                        { value: 2.0, label: '2.0x' },
                        { value: 2.2, label: '2.2x' },
                      ]}
                    />
                  </div>
                </div>

                <div className="sys-row-card">
                  <div className="sys-row-meta">
                    <strong>打擊震動</strong>
                    <span>重殺與甜蜜點擊球微震回饋</span>
                  </div>
                  <div className="sys-row-control">
                    <GameToggleSwitch
                      ariaLabel="打擊震動"
                      checked={cameraShakeEnabled}
                      onChange={(v) => onCameraShakeChange?.(v)}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 3. AV */}
            {activeTab === 'AV' && (
              <div className="sys-matrix-grid" data-testid="settings-panel-av">
                <div className="sys-row-card sys-row-span2">
                  <div className="sys-row-meta">
                    <strong>主音量</strong>
                    <span>擊球爆響、地膠摩擦與大場館殘響總音量</span>
                  </div>
                  <div className="sys-row-control sys-volume-control">
                    <GameSlider
                      value={muted ? 0 : volume}
                      min={0}
                      max={1}
                      step={0.05}
                      ticks={10}
                      ariaLabel="主音量"
                      testId="settings-volume-slider"
                      valueLabel={muted ? '靜音' : `${Math.round(volume * 100)}%`}
                      onChange={(v) => {
                        if (muted && v > 0) onMutedChange(false);
                        onVolumeChange(v);
                      }}
                    />
                    <button
                      type="button"
                      className={`sys-mute-btn ${muted ? 'is-muted' : ''}`}
                      aria-label={muted ? '取消靜音' : '靜音'}
                      aria-pressed={muted}
                      onClick={() => onMutedChange(!muted)}
                    >
                      {muted ? <IconVolumeMute size={16} /> : <IconVolume2 size={16} />}
                    </button>
                  </div>
                </div>

                <div className="sys-quality-row sys-row-span2" role="radiogroup" aria-label="畫質預設">
                  {QUALITY_CARDS.map((card) => {
                    const selected = qualityTier === card.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-testid={`settings-quality-${card.id.toLowerCase()}`}
                        className={`sys-quality-card ${selected ? 'is-active' : ''}`}
                        onClick={() => onQualityTierChange(card.id)}
                      >
                        <div className="sys-quality-top">
                          <span className="sys-quality-code">{card.code}</span>
                          {card.badge && <span className="sys-quality-badge">{card.badge}</span>}
                        </div>
                        <strong>{card.title}</strong>
                        <small>{card.spec}</small>
                        <span className="sys-quality-indicator" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>

                {showInputRow && (
                  <div className="sys-row-card sys-row-span2">
                    <div className="sys-row-meta">
                      <strong>操作裝置</strong>
                      <span>切換鍵鼠控制或螢幕虛擬觸控搖桿</span>
                    </div>
                    <div className="sys-row-control">
                      {onInputPrefChange ? (
                        <GameSegmentedControl<InputModePreference>
                          ariaLabel="操作裝置"
                          compact
                          value={inputPref}
                          onChange={onInputPrefChange}
                          options={[
                            { value: 'auto', label: '自動' },
                            { value: 'desktop', label: '鍵鼠' },
                            { value: 'touch', label: '觸控' },
                          ]}
                        />
                      ) : (
                        <button
                          type="button"
                          className="sys-action-chip is-cyan"
                          onClick={onToggleTouchPreview}
                        >
                          {touchActive ? '切回鍵鼠' : '開啟觸控'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 4. SYSTEM */}
            {activeTab === 'SYSTEM' && (
              <div className="sys-matrix-grid" data-testid="settings-panel-system">
                {onRedeemSubmit && onRedeemInputChange ? (
                  <div className="sys-redeem-banner sys-row-span2" data-testid="redeem-code-section">
                    <div className="sys-redeem-left">
                      <span className="sys-redeem-icon">
                        <IconKey size={20} />
                      </span>
                      <div>
                        <strong>活動序號兌換</strong>
                        <small>離線驗證加鹽 SHA-256 序號，立即發放獎勵</small>
                      </div>
                    </div>
                    <div className="sys-redeem-form">
                      <input
                        type="text"
                        aria-label="活動序號"
                        value={redeemInput}
                        onChange={(e) => onRedeemInputChange(e.target.value)}
                        placeholder="輸入活動序號"
                        autoComplete="off"
                        spellCheck={false}
                        className="sys-redeem-input"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') onRedeemSubmit();
                        }}
                      />
                      <button
                        type="button"
                        className="sys-btn-primary sys-redeem-submit"
                        onClick={onRedeemSubmit}
                      >
                        兌換
                      </button>
                    </div>
                    {redeemStatus && (
                      <div className="sys-redeem-status" role="status" aria-live="polite">
                        {redeemStatus}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="sys-row-card sys-row-span2">
                    <div className="sys-row-meta">
                      <strong>活動序號兌換</strong>
                      <span>請返回大廳「系統設定 → 序號與系統」進行兌換</span>
                    </div>
                    {onReturnToLobby && (
                      <button
                        type="button"
                        className="sys-action-chip is-cyan"
                        onClick={onReturnToLobby}
                      >
                        返回大廳兌換
                      </button>
                    )}
                  </div>
                )}

                <details
                  className="sys-advanced-drawer sys-row-span2"
                  data-testid="lobby-lab-drawer"
                >
                  <summary>{labUnlocked ? '物理實驗室（已啟用）' : '進階選項'}</summary>
                  <div className="sys-advanced-body">
                    <div className="sys-row-meta">
                      <strong>240 Hz 物理實驗室</strong>
                      <span>測試氣動軌跡、網帶碰撞與球速參數</span>
                    </div>
                    {onEnterSandbox ? (
                      <button
                        type="button"
                        className="sys-action-chip is-cyan"
                        onClick={onEnterSandbox}
                      >
                        開啟物理實驗室
                      </button>
                    ) : (
                      <span className="sys-muted-tag">請由大廳開啟</span>
                    )}
                  </div>
                </details>
              </div>
            )}
          </section>
        </div>

        {/* Fixed Bottom Bar (54px desktop / 46px compact landscape) */}
        <footer className="sys-settings-footer">
          <div className="sys-footer-left">
            {inMatch && onReturnToLobby && (
              <button
                type="button"
                className="sys-btn-ghost"
                data-testid="settings-return-lobby-btn"
                onClick={onReturnToLobby}
              >
                <IconExit size={15} />
                <span>{context === 'online' ? '安全離開房間' : '返回大廳'}</span>
              </button>
            )}
          </div>
          <div className="sys-footer-right">
            {context === 'offline' && onRestartMatch && (
              <button
                type="button"
                className="sys-btn-secondary"
                data-testid="settings-restart-btn"
                onClick={onRestartMatch}
              >
                <IconRefresh size={15} />
                <span>重開本局</span>
              </button>
            )}
            {context === 'online' && onProposeRematch && (
              <button
                type="button"
                className="sys-btn-secondary"
                onClick={onProposeRematch}
              >
                <IconRefresh size={15} />
                <span>提議重開一局</span>
              </button>
            )}
            <button
              type="button"
              className="sys-btn-primary"
              data-testid="settings-apply-btn"
              onClick={onApplyAndReturn}
            >
              <IconCheck size={16} />
              <span>{inMatch ? '套用並返回對戰' : '完成設定'}</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
