import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  ARCADE_ULTIMATE_CATALOG,
  ARCADE_WEAPON_CATALOG,
  ARCADE_WEAPON_ORDER,
  CAREER_CHAPTER_LABELS,
  CAREER_STAGES,
  DAILY_REWARD_COINS,
  RACKET_CATALOG,
  RACKET_MODEL_ORDER,
  STARTER_MILESTONES,
  STORE_PRODUCTS,
  WORLD_TOUR_STOPS,
  type AiDifficulty,
  type ArcadeWeaponId,
  type ArenaThemeId,
  type CareerStageSpec,
  type GamePlayMode,
  type MatchMode,
  type PlayerProfile,
  type RacketModelId,
  type RoomRuleOptions,
  type RulePresetId,
  type WorldTourStopSpec,
} from '@aeroshuttle/shared';
import { useEffect, useRef, useState } from 'react';
import {
  type InputModePreference,
  loadInputModePreference,
  saveInputModePreference,
} from '../input/TouchInputController.js';
import { getDefaultServerUrl } from '../net/networkTransport.js';
import type { ProfileService } from '../profile/LocalProfileRepository.js';
import {
  type GraphicsQualityTier,
  QUALITY_TIER_LABELS,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';
import type { InspectItemKind } from '../scene/RacketRackProp.js';
import type { LivingStageMode } from '../scene/OfflineMatchViewport.js';
import { loadAiDifficulty, saveAiDifficulty } from '../utils/aiDifficultyStorage.js';
import { parseRoomCodeFromSearch } from '../utils/roomInvite.js';
import type { RedeemCodeVerifier } from '@aeroshuttle/shared';
import {
  IconClose,
  IconCoins,
  IconMusicNote,
  IconPlay,
  IconRacket,
  IconSettings,
  IconShield,
  IconSparkles,
  IconStore,
  IconTrophy,
  IconUsers,
} from '../components/UiIcons.js';

export type OnlineLaunchIntent =
  | { kind: 'create'; playerName: string; serverUrl: string; options: RoomRuleOptions }
  | { kind: 'join'; playerName: string; serverUrl: string; roomCode: string; reconnectToken?: string }
  | { kind: 'quick'; playerName: string; serverUrl: string; options: RoomRuleOptions };

export interface OfflineLaunchConfig {
  matchMode: MatchMode;
  aiDifficulty: AiDifficulty;
  playMode: GamePlayMode;
  tourStop?: WorldTourStopSpec | null;
  careerStage?: CareerStageSpec | null;
}

export interface LobbyViewProps {
  profileService?: ProfileService;
  redeemVerifier?: RedeemCodeVerifier;
  profile?: PlayerProfile;
  onProfileChange?: (next: PlayerProfile) => void;
  initialRoomCode?: string | null;
  reconnectCandidate?: {
    roomCode: string;
    playerName: string;
    serverUrl: string;
    reconnectToken: string;
  } | null;
  onStageModeChange?: (mode: LivingStageMode) => void;
  onPreviewArenaTheme?: (themeId: ArenaThemeId) => void;
  onInspectWorkshopItem?: (kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId) => void;
  onRotateWorkshopInspect?: (dx: number, dy: number) => void;
  onPluckTensionPreview?: (lbs: number) => void;
  onEnterOffline: (
    matchMode: MatchMode,
    aiDifficulty: AiDifficulty,
    extra?: OfflineLaunchConfig,
  ) => void;
  onEnterSandbox: () => void;
  onEnterOnline: (intent: OnlineLaunchIntent) => void;
}

type LobbyPanel = 'HOME' | 'WORKSHOP' | 'TOUR' | 'SETTINGS' | 'FRIENDS' | 'STORE';

export function LobbyView({
  profileService,
  redeemVerifier,
  profile,
  onProfileChange,
  initialRoomCode,
  reconnectCandidate,
  onStageModeChange,
  onPreviewArenaTheme,
  onInspectWorkshopItem,
  onRotateWorkshopInspect,
  onPluckTensionPreview,
  onEnterOffline,
  onEnterSandbox,
  onEnterOnline,
}: LobbyViewProps) {
  const [panel, setPanel] = useState<LobbyPanel>('HOME');
  const [playMode, setPlayMode] = useState<GamePlayMode>(profile?.preferredPlayMode ?? 'REALISTIC');
  const [offlineMatchMode, setOfflineMatchMode] = useState<MatchMode>('singles');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>(() => loadAiDifficulty());
  const [selectedTourId, setSelectedTourId] = useState<string>(WORLD_TOUR_STOPS[0].id);
  const [tourSubTab, setTourSubTab] = useState<'TOUR' | 'CAREER'>('TOUR');
  const [workshopTab, setWorkshopTab] = useState<'RACKETS' | 'WEAPONS'>('RACKETS');
  const [inspectedRacket, setInspectedRacket] = useState<RacketModelId>(
    profile?.equippedRacketId ?? 'starter_alloy',
  );
  const [inspectedWeapon, setInspectedWeapon] = useState<ArcadeWeaponId>('WOK_IRON');
  const [tensionLbs, setTensionLbs] = useState<number>(profile?.stringTensionLbs ?? 26);
  const [toast, setToast] = useState<string | null>(null);
  const [adCountdown, setAdCountdown] = useState<number | null>(null);
  const [redeemInput, setRedeemInput] = useState<string>('');
  const [redeemStatus, setRedeemStatus] = useState<string | null>(null);

  // Friends 6-code online room state (hidden inside corner modal)
  const [playerName, setPlayerName] = useState<string>('Player');
  const [roomCode, setRoomCode] = useState<string>(() => {
    if (initialRoomCode) return initialRoomCode.toUpperCase();
    if (typeof window !== 'undefined') {
      return parseRoomCodeFromSearch(window.location.search) ?? '';
    }
    return '';
  });
  const [onlineMatchMode, setOnlineMatchMode] = useState<MatchMode>('singles');
  const [presetId, setPresetId] = useState<RulePresetId>('BWF_21');
  const [formError, setFormError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [inputPref, setInputPref] = useState<InputModePreference>(() => loadInputModePreference());
  const [qualityTier, setQualityTier] = useState<GraphicsQualityTier>(() => loadGraphicsQuality());
  const [isPureMobileTouch] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const fineHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    return coarse && !fineHover;
  });

  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const serverUrl = getDefaultServerUrl();

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOn = () => setIsOnline(true);
    const onOff = () => setIsOnline(false);
    window.addEventListener('online', onOn);
    window.addEventListener('offline', onOff);
    return () => {
      window.removeEventListener('online', onOn);
      window.removeEventListener('offline', onOff);
    };
  }, []);

  useEffect(() => {
    if (initialRoomCode) {
      setPanel('FRIENDS');
    }
  }, [initialRoomCode]);

  const openPanel = (next: LobbyPanel) => {
    setPanel(next);
    if (next === 'WORKSHOP') {
      onStageModeChange?.('LOBBY_WORKSHOP');
      profileService?.claimStarterMilestone('milestone_first_visit');
      if (profileService) onProfileChange?.(profileService.getProfile());
      onInspectWorkshopItem?.(
        workshopTab === 'WEAPONS' ? 'ARCADE_WEAPON' : 'PRO_RACKET',
        workshopTab === 'WEAPONS' ? inspectedWeapon : inspectedRacket,
      );
    } else if (next === 'TOUR') {
      onStageModeChange?.('LOBBY_TOUR');
      const stop = WORLD_TOUR_STOPS.find((s) => s.id === selectedTourId) ?? WORLD_TOUR_STOPS[0];
      onPreviewArenaTheme?.(stop.arenaTheme);
    } else {
      onStageModeChange?.('LOBBY_HOME');
    }
  };

  const handleModeSwitch = (mode: GamePlayMode) => {
    setPlayMode(mode);
    if (profileService) {
      onProfileChange?.(profileService.setPlayMode(mode));
    }
    onPreviewArenaTheme?.(mode === 'REALISTIC' ? 'THEATER_REALISTIC' : 'PRO_TOUR_ARCADE');
  };

  const handleRedeem = async () => {
    if (!redeemVerifier || !profileService) {
      setRedeemStatus('目前未啟用兌換服務');
      return;
    }
    const res = await redeemVerifier.verify(redeemInput);
    if (!res.ok) {
      if (res.reason === 'COOLDOWN') {
        setRedeemStatus(`嘗試次數過多，請於 ${res.cooldownRemainingSec} 秒後再試`);
      } else if (res.reason === 'EMPTY') {
        setRedeemStatus('請先輸入序號');
      } else {
        setRedeemStatus(`序號無效（剩餘嘗試 ${res.attemptsLeft} 次）`);
      }
      return;
    }
    const applied = profileService.applyRedeemAction(res.action);
    onProfileChange?.(applied.profile);
    setRedeemInput('');
    setRedeemStatus(applied.message);
    flashToast(applied.message);
  };

  const coins = profile?.coins ?? 5000;
  const unlockedRackets = profile?.unlockedRackets ?? ['starter_alloy'];
  const unlockedWeapons = profile?.unlockedWeapons ?? [];
  const trialCounts = profile?.weaponTrialCounts ?? {};
  const activeTourStop =
    WORLD_TOUR_STOPS.find((s) => s.id === selectedTourId) ?? WORLD_TOUR_STOPS[0];

  const roomOptions: RoomRuleOptions = {
    presetId,
    lineJudgeMode: 'realistic',
    debugEdgeEnabled: false,
    matchMode: onlineMatchMode,
    assistPolicy: 'open',
    egregiousErrorRate: 0.0005,
    aiDifficulty,
    windEnabled: true,
    hawkEyeEnabled: true,
    emptySlotPolicy: 'wait_human',
  };

  const handleJoinRoom = () => {
    const cleaned = roomCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setFormError('請輸入 6 碼房間代碼');
      return;
    }
    setFormError(null);
    onEnterOnline({
      kind: 'join',
      playerName: playerName.trim() || 'Player',
      serverUrl,
      roomCode: cleaned,
    });
  };

  useEffect(() => {
    if (panel === 'HOME') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        openPanel('HOME');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      className="living-lobby-root"
      data-testid="living-arena-lobby"
      data-play-mode={playMode}
    >
      {/* Transparent 3D Racket Rack drag surface when in Workshop */}
      {panel === 'WORKSHOP' && (
        <div
          className="living-workshop-drag-zone"
          data-testid="workshop-drag-zone"
          onPointerDown={(e) => {
            dragRef.current = { active: true, x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
            onRotateWorkshopInspect?.(dx, dy);
          }}
          onPointerUp={() => {
            dragRef.current.active = false;
          }}
          onPointerCancel={() => {
            dragRef.current.active = false;
          }}
          onPointerLeave={() => {
            dragRef.current.active = false;
          }}
        >
          <span className="living-drag-hint">拖曳 360° 旋轉檢視</span>
        </div>
      )}

      {/* Top-Left Corner Anchor: Brand + Coins + Daily +600 */}
      <header className="living-anchor living-top-left">
        <div className="living-brand-slash">
          <span className="living-brand-name">AEROSHUTTLE 3D</span>
          <span className="living-brand-mode">
            {playMode === 'REALISTIC' ? 'PRO 劇院寫實' : 'ARCADE 大招派對'}
          </span>
        </div>
        <div className="living-wallet-pill" data-testid="lobby-wallet">
          <span className="living-coin-dot" aria-hidden="true">
            <IconCoins size={15} />
          </span>
          <strong>{coins.toLocaleString()}</strong>
          <button
            type="button"
            className="living-mini-btn"
            onClick={() => {
              if (!profileService) return;
              const r = profileService.claimDailyReward();
              onProfileChange?.(r.profile);
              flashToast(r.message);
            }}
          >
            每日 +{DAILY_REWARD_COINS}
          </button>
          <button
            type="button"
            className="living-mini-btn living-mini-accent"
            aria-expanded={panel === 'STORE'}
            onClick={() => openPanel('STORE')}
          >
            <IconStore size={13} />
            <span>商店</span>
          </button>
        </div>
        {!isOnline && <div className="living-offline-chip">離線單機模式</div>}
      </header>

      {/* Top-Right Corner Anchor: Friends 6-Code Room + Settings */}
      <nav className="living-anchor living-top-right" aria-label="大廳工具列">
        <button
          type="button"
          className={`living-chip-btn ${panel === 'FRIENDS' ? 'is-active' : ''}`}
          data-testid="lobby-friends-btn"
          aria-expanded={panel === 'FRIENDS'}
          onClick={() => openPanel(panel === 'FRIENDS' ? 'HOME' : 'FRIENDS')}
        >
          <IconUsers size={15} />
          <span>好友連線</span>
        </button>
        <button
          type="button"
          className={`living-chip-btn ${panel === 'SETTINGS' ? 'is-active' : ''}`}
          data-testid="lobby-settings-btn"
          aria-expanded={panel === 'SETTINGS'}
          onClick={() => openPanel(panel === 'SETTINGS' ? 'HOME' : 'SETTINGS')}
        >
          <IconSettings size={15} />
          <span>設定</span>
        </button>
      </nav>

      {/* Bottom-Left Corner Anchor: Dual-Mode Toggle + Workshop + Tour/Career */}
      <div className="living-anchor living-bottom-left">
        <div className="living-mode-toggle" role="group" aria-label="遊戲模式切換">
          <button
            type="button"
            className={`living-mode-pill ${playMode === 'REALISTIC' ? 'is-active-pro' : ''}`}
            data-testid="lobby-mode-realistic"
            aria-pressed={playMode === 'REALISTIC'}
            onClick={() => handleModeSwitch('REALISTIC')}
          >
            <IconShield size={14} />
            <span>劇院寫實</span>
          </button>
          <button
            type="button"
            className={`living-mode-pill ${playMode === 'ARCADE' ? 'is-active-arcade' : ''}`}
            data-testid="lobby-mode-arcade"
            aria-pressed={playMode === 'ARCADE'}
            onClick={() => handleModeSwitch('ARCADE')}
          >
            <IconSparkles size={14} />
            <span>娛樂大招</span>
          </button>
        </div>
        <div className="living-nav-row">
          <button
            type="button"
            className={`living-nav-btn ${panel === 'WORKSHOP' ? 'is-active' : ''}`}
            data-testid="lobby-workshop-btn"
            aria-expanded={panel === 'WORKSHOP'}
            onClick={() => openPanel(panel === 'WORKSHOP' ? 'HOME' : 'WORKSHOP')}
          >
            <span className="living-nav-inner">
              <IconRacket size={15} />
              <span>裝備工坊</span>
            </span>
          </button>
          <button
            type="button"
            className={`living-nav-btn ${panel === 'TOUR' ? 'is-active' : ''}`}
            data-testid="lobby-tour-btn"
            aria-expanded={panel === 'TOUR'}
            onClick={() => openPanel(panel === 'TOUR' ? 'HOME' : 'TOUR')}
          >
            <span className="living-nav-inner">
              <IconTrophy size={15} />
              <span>巡迴／生涯</span>
            </span>
          </button>
        </div>
      </div>

      {/* Bottom-Right Corner Anchor: Quick Match Options + Slanted PLAY CTA */}
      {panel === 'HOME' && (
        <div className="living-anchor living-bottom-right">
          <div className="living-quick-opts" role="group" aria-label="快速開打設定">
            <button
              type="button"
              className={`living-mini-btn ${offlineMatchMode === 'singles' ? 'is-on' : ''}`}
              aria-pressed={offlineMatchMode === 'singles'}
              onClick={() => setOfflineMatchMode('singles')}
            >
              1v1
            </button>
            <button
              type="button"
              className={`living-mini-btn ${offlineMatchMode === 'doubles' ? 'is-on' : ''}`}
              aria-pressed={offlineMatchMode === 'doubles'}
              onClick={() => setOfflineMatchMode('doubles')}
            >
              2v2
            </button>
            {AI_DIFFICULTY_ORDER.map((d) => (
              <button
                key={d}
                type="button"
                className={`living-mini-btn ${aiDifficulty === d ? 'is-on' : ''}`}
                aria-pressed={aiDifficulty === d}
                onClick={() => {
                  setAiDifficulty(d);
                  saveAiDifficulty(d);
                }}
              >
                {AI_DIFFICULTY_META[d].label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="living-play-cta"
            data-testid="lobby-play-btn"
            onClick={() =>
              onEnterOffline(offlineMatchMode, aiDifficulty, {
                matchMode: offlineMatchMode,
                aiDifficulty,
                playMode,
              })
            }
          >
            <span className="living-play-main">
              <IconPlay size={16} />
              <span>立即開打</span>
            </span>
            <small>PLAY</small>
          </button>
        </div>
      )}

      {/* Workshop Side Dock (Physical Racket Rack + 24-30 lbs Pluck + 4 Rackets & 5 Weapons) */}
      {panel === 'WORKSHOP' && (
        <aside className="living-side-dock living-dock-right" data-testid="workshop-panel">
          <div className="living-dock-head">
            <h3>球拍架工坊</h3>
            <button type="button" className="living-mini-btn" onClick={() => openPanel('HOME')}>
              <IconClose size={13} />
              <span>返回</span>
            </button>
          </div>
          <div className="cam-row">
            <button
              type="button"
              className={`btn btn-compact ${workshopTab === 'RACKETS' ? 'btn-active' : ''}`}
              onClick={() => {
                setWorkshopTab('RACKETS');
                onInspectWorkshopItem?.('PRO_RACKET', inspectedRacket);
              }}
            >
              競技球拍 ({RACKET_MODEL_ORDER.length})
            </button>
            <button
              type="button"
              className={`btn btn-compact ${workshopTab === 'WEAPONS' ? 'btn-active' : ''}`}
              onClick={() => {
                setWorkshopTab('WEAPONS');
                onInspectWorkshopItem?.('ARCADE_WEAPON', inspectedWeapon);
              }}
            >
              娛樂武器 (5)
            </button>
          </div>

          <div className="living-dock-scroll">
            {workshopTab === 'RACKETS' ? (
              <div className="living-item-list">
                {RACKET_MODEL_ORDER.map((rid) => {
                  const s = RACKET_CATALOG[rid];
                  const owned = unlockedRackets.includes(rid);
                  const equipped = profile?.equippedRacketId === rid;
                  return (
                    <div
                      key={rid}
                      className={`living-item-card ${inspectedRacket === rid ? 'is-selected' : ''}`}
                      onClick={() => {
                        setInspectedRacket(rid);
                        onInspectWorkshopItem?.('PRO_RACKET', rid);
                      }}
                    >
                      <div className="living-item-top">
                        <strong>{s.displayLabel}</strong>
                        <span className="living-tag-chip">{s.brand}</span>
                      </div>
                      <div className="living-item-stats">
                        速 {s.physicsModifiers.speedMult >= 1 ? '+' : ''}
                        {Math.round((s.physicsModifiers.speedMult - 1) * 100)}% · 甜區{' '}
                        {s.physicsModifiers.sweetSpotScale >= 1 ? '+' : ''}
                        {Math.round((s.physicsModifiers.sweetSpotScale - 1) * 100)}% · 體耗{' '}
                        {s.physicsModifiers.staminaCostMult >= 1 ? '+' : ''}
                        {Math.round((s.physicsModifiers.staminaCostMult - 1) * 100)}%
                      </div>
                      <div className="living-item-actions">
                        {owned ? (
                          <button
                            type="button"
                            className={`btn btn-compact ${equipped ? 'btn-active' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!profileService) return;
                              const r = profileService.equipRacket(rid);
                              onProfileChange?.(r.profile);
                              flashToast(r.message);
                            }}
                          >
                            {equipped ? '已裝備' : '裝備'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-compact btn-primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!profileService) return;
                              const r = profileService.buyRacket(rid);
                              onProfileChange?.(r.profile);
                              flashToast(r.message);
                            }}
                          >
                            {s.priceCoins.toLocaleString()} 金幣
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="living-item-list">
                {ARCADE_WEAPON_ORDER.map((wid) => {
                  const w = ARCADE_WEAPON_CATALOG[wid];
                  const ult = ARCADE_ULTIMATE_CATALOG[w.ultimateId];
                  const owned = unlockedWeapons.includes(wid);
                  const trials = trialCounts[wid] ?? 0;
                  const equipped = profile?.equippedArcadeWeaponId === wid;
                  return (
                    <div
                      key={wid}
                      className={`living-item-card ${inspectedWeapon === wid ? 'is-selected' : ''}`}
                      onClick={() => {
                        setInspectedWeapon(wid);
                        onInspectWorkshopItem?.('ARCADE_WEAPON', wid);
                      }}
                    >
                      <div className="living-item-top">
                        <strong>{w.name}</strong>
                        <span className="living-tag-chip">{ult.shortLabel}</span>
                      </div>
                      <div className="living-item-stats">{w.description}</div>
                      <div className="living-item-actions">
                        {owned || trials > 0 ? (
                          <button
                            type="button"
                            className={`btn btn-compact ${equipped ? 'btn-active' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!profileService) return;
                              const r = profileService.equipArcadeWeapon(wid);
                              onProfileChange?.(r.profile);
                              flashToast(r.message);
                            }}
                          >
                            {equipped ? '已裝備' : owned ? '裝備' : `試用 (${trials} 場)`}
                          </button>
                        ) : w.unlockKind === 'FIRST_WIN_FREE' ? (
                          <span className="living-muted">首勝免費解鎖</span>
                        ) : w.unlockKind === 'COINS' ? (
                          <button
                            type="button"
                            className="btn btn-compact btn-primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!profileService) return;
                              const r = profileService.buyArcadeWeaponWithCoins(wid);
                              onProfileChange?.(r.profile);
                              flashToast(r.message);
                            }}
                          >
                            {w.priceCoins.toLocaleString()} 金幣
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-compact btn-primary"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!profileService || !w.sku) return;
                                void profileService
                                  .purchaseStoreProduct(w.sku as 'weapon_plasma_saber')
                                  .then((r) => {
                                    onProfileChange?.(r.profile);
                                    flashToast(r.message);
                                  });
                              }}
                            >
                              NT$ {w.priceTwd}
                            </button>
                            <button
                              type="button"
                              className="btn btn-compact"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!profileService) return;
                                void profileService
                                  .grantWeaponTrialViaAd(wid, (left) => setAdCountdown(left > 0 ? left : null))
                                  .then((r) => {
                                    setAdCountdown(null);
                                    onProfileChange?.(r.profile);
                                    flashToast(r.message);
                                  });
                              }}
                            >
                              廣告試用
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="living-tension-bar">
            <label htmlFor="tension-slider">穿線磅數：{tensionLbs} lbs</label>
            <input
              id="tension-slider"
              type="range"
              min={24}
              max={30}
              step={1}
              value={tensionLbs}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTensionLbs(v);
                if (profileService) onProfileChange?.(profileService.setStringTension(v));
              }}
            />
            <button
              type="button"
              className="btn btn-compact btn-active"
              data-testid="workshop-pluck-btn"
              onClick={() => {
                onPluckTensionPreview?.(tensionLbs);
                flashToast(`已試音 ${tensionLbs} lbs 線床`);
              }}
            >
              <IconMusicNote size={13} />
              <span>撥弦試音</span>
            </button>
          </div>
        </aside>
      )}

      {/* World Tour (6 Stops) & Career (3 Chapters x 5 Stages = 15) */}
      {panel === 'TOUR' && (
        <aside className="living-side-dock living-dock-right living-dock-wide" data-testid="tour-panel">
          <div className="living-dock-head">
            <h3>世界巡迴與生涯試煉</h3>
            <button type="button" className="living-mini-btn" onClick={() => openPanel('HOME')}>
              <IconClose size={13} />
              <span>返回</span>
            </button>
          </div>
          <div className="cam-row">
            <button
              type="button"
              className={`btn btn-compact ${tourSubTab === 'TOUR' ? 'btn-active' : ''}`}
              onClick={() => setTourSubTab('TOUR')}
            >
              世界巡迴 (6 站)
            </button>
            <button
              type="button"
              className={`btn btn-compact ${tourSubTab === 'CAREER' ? 'btn-active' : ''}`}
              onClick={() => setTourSubTab('CAREER')}
            >
              生涯試煉 (15 關)
            </button>
          </div>

          <div className="living-dock-scroll">
            {tourSubTab === 'TOUR' ? (
              <div className="living-tour-grid">
                {WORLD_TOUR_STOPS.map((stop) => {
                  const cleared = profile?.clearedTourStops.includes(stop.id) ?? false;
                  const selected = stop.id === selectedTourId;
                  return (
                    <div
                      key={stop.id}
                      className={`living-item-card ${selected ? 'is-selected' : ''}`}
                      onClick={() => {
                        setSelectedTourId(stop.id);
                        onPreviewArenaTheme?.(stop.arenaTheme);
                      }}
                    >
                      <div className="living-item-top">
                        <strong>
                          {stop.order}. {stop.name}
                        </strong>
                        <span className="living-tag-chip">
                          {cleared ? '已通關' : `${stop.firstClearCoins.toLocaleString()} 金`}
                        </span>
                      </div>
                      <div className="living-item-stats">{stop.subtitle}</div>
                      <button
                        type="button"
                        className="btn btn-compact btn-primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEnterOffline('singles', stop.aiDifficulty, {
                            matchMode: 'singles',
                            aiDifficulty: stop.aiDifficulty,
                            playMode: stop.playMode,
                            tourStop: stop,
                          });
                        }}
                      >
                        出賽 {stop.targetPoints} 分制
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="living-career-list">
                {([1, 2, 3] as const).map((ch) => (
                  <div key={ch} className="living-career-chapter">
                    <h4>{CAREER_CHAPTER_LABELS[ch]}</h4>
                    <div className="living-career-grid">
                      {CAREER_STAGES.filter((st) => st.chapter === ch).map((st) => {
                        const stars = profile?.careerStars[st.id] ?? 0;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            className="living-stage-tile"
                            onClick={() =>
                              onEnterOffline('singles', st.aiDifficulty, {
                                matchMode: 'singles',
                                aiDifficulty: st.aiDifficulty,
                                playMode: st.playMode,
                                careerStage: st,
                              })
                            }
                          >
                            <span className="living-stage-idx">{st.stageIndex}</span>
                            <span className="living-stage-title">{st.title}</span>
                            <span className="living-stage-stars">
                              {'★'.repeat(stars)}
                              {'☆'.repeat(3 - stars)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {tourSubTab === 'TOUR' && (
            <div className="living-muted">目前預覽場館：{activeTourStop.name}</div>
          )}
        </aside>
      )}

      {/* Store Modal (MockLocalStoreAdapter — ready for M10 Billing v8) */}
      {panel === 'STORE' && (
        <aside className="living-side-dock living-dock-right" data-testid="store-panel">
          <div className="living-dock-head">
            <h3>特惠商店</h3>
            <button type="button" className="living-mini-btn" onClick={() => openPanel('HOME')}>
              <IconClose size={13} />
              <span>關閉</span>
            </button>
          </div>
          <div className="living-dock-scroll">
            <div className="living-item-list">
              {STORE_PRODUCTS.map((p) => {
                const owned = profile?.purchasedSkus.includes(p.id) ?? false;
                return (
                  <div key={p.id} className="living-item-card">
                    <div className="living-item-top">
                      <strong>{p.title}</strong>
                      <span className="living-tag-chip">{p.priceLabel}</span>
                    </div>
                    <div className="living-item-stats">{p.description}</div>
                    <button
                      type="button"
                      disabled={owned}
                      className={`btn btn-compact ${owned ? '' : 'btn-primary'}`}
                      onClick={() => {
                        if (!profileService) return;
                        void profileService.purchaseStoreProduct(p.id).then((r) => {
                          onProfileChange?.(r.profile);
                          flashToast(r.message);
                        });
                      }}
                    >
                      {owned ? '已擁有' : `購買 ${p.priceLabel}`}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="living-milestones">
              <h4>新手里程碑</h4>
              {STARTER_MILESTONES.map((m) => {
                const claimed = profile?.claimedMilestones.includes(m.id) ?? false;
                return (
                  <div key={m.id} className="living-milestone-row">
                    <span>{m.label}</span>
                    <button
                      type="button"
                      className="btn btn-compact"
                      disabled={claimed}
                      onClick={() => {
                        if (!profileService) return;
                        const r = profileService.claimStarterMilestone(m.id);
                        onProfileChange?.(r.profile);
                        if (r.ok) flashToast(`+${r.coinsGranted.toLocaleString()} 金幣`);
                      }}
                    >
                      {claimed ? '已領取' : `+${m.coins.toLocaleString()}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      )}

      {/* Friends 6-Code Online Room Modal (Preserved Render Multiplayer) */}
      {panel === 'FRIENDS' && (
        <aside className="living-side-dock living-dock-right" data-testid="friends-room-panel">
          <div className="living-dock-head">
            <h3>好友連線（6 碼房）</h3>
            <button type="button" className="living-mini-btn" onClick={() => openPanel('HOME')}>
              <IconClose size={13} />
              <span>關閉</span>
            </button>
          </div>
          <div className="living-form-stack">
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
            <div className="cam-row">
              <button
                type="button"
                className={`btn btn-compact ${onlineMatchMode === 'singles' ? 'btn-active' : ''}`}
                onClick={() => setOnlineMatchMode('singles')}
              >
                1v1 單打
              </button>
              <button
                type="button"
                className={`btn btn-compact ${onlineMatchMode === 'doubles' ? 'btn-active' : ''}`}
                onClick={() => setOnlineMatchMode('doubles')}
              >
                2v2 雙打
              </button>
              {(['BWF_21', 'BWF_15', 'BWF_11_SINGLE'] as const).map((pr) => (
                <button
                  key={pr}
                  type="button"
                  className={`btn btn-compact ${presetId === pr ? 'btn-active' : ''}`}
                  onClick={() => setPresetId(pr)}
                >
                  {pr === 'BWF_21' ? '21分' : pr === 'BWF_15' ? '15分' : '11分'}
                </button>
              ))}
            </div>
            <div className="cam-row">
              <input
                type="text"
                maxLength={6}
                aria-label="6 碼房間代碼"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                placeholder="輸入 6 碼房號"
                className="living-room-input"
              />
              <button type="button" className="btn btn-compact btn-active" onClick={handleJoinRoom}>
                加入房間
              </button>
            </div>
            {formError && <div className="living-error-text">{formError}</div>}
            <div className="cam-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  onEnterOnline({
                    kind: 'create',
                    playerName: playerName.trim() || 'Player',
                    serverUrl,
                    options: roomOptions,
                  })
                }
              >
                建立 6 碼房
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  onEnterOnline({
                    kind: 'quick',
                    playerName: playerName.trim() || 'Player',
                    serverUrl,
                    options: roomOptions,
                  })
                }
              >
                快速配對
              </button>
            </div>
            {reconnectCandidate && (
              <button
                type="button"
                className="btn btn-compact btn-active"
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
                斷線重連 {reconnectCandidate.roomCode}
              </button>
            )}
          </div>
        </aside>
      )}

      {/* Settings Drawer (Quality, Input, Offline Redeem Code Box, Folded Lab) */}
      {panel === 'SETTINGS' && (
        <aside className="living-side-dock living-dock-right" data-testid="lobby-settings-panel">
          <div className="living-dock-head">
            <h3>設定</h3>
            <button type="button" className="living-mini-btn" onClick={() => openPanel('HOME')}>
              <IconClose size={13} />
              <span>關閉</span>
            </button>
          </div>
          <div className="living-dock-scroll">
            <div className="living-form-stack">
              {!isPureMobileTouch && (
                <div className="lobby-field">
                  <span>操作裝置</span>
                  <div className="cam-row">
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
                        {m === 'auto' ? '自動' : m === 'desktop' ? '鍵鼠' : '觸控'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="lobby-field">
                <span>畫質預設</span>
                <div className="cam-row">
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

              <div className="lobby-field living-redeem-box" data-testid="redeem-code-section">
                <span>序號兌換</span>
                <div className="cam-row">
                  <input
                    type="text"
                    aria-label="活動序號"
                    value={redeemInput}
                    onChange={(e) => setRedeemInput(e.target.value)}
                    placeholder="輸入活動序號"
                    autoComplete="off"
                    spellCheck={false}
                    className="living-room-input"
                  />
                  <button
                    type="button"
                    className="btn btn-compact btn-active"
                    onClick={() => void handleRedeem()}
                  >
                    兌換
                  </button>
                </div>
                {redeemStatus && <small className="living-muted">{redeemStatus}</small>}
              </div>

              <details className="lobby-dev-details" data-testid="lobby-lab-drawer">
                <summary>{profile?.labUnlocked ? '物理實驗室（已啟用）' : '進階選項'}</summary>
                <div className="lobby-dev-body">
                  <button
                    type="button"
                    className="btn btn-compact btn-active"
                    onClick={onEnterSandbox}
                  >
                    開啟物理實驗室
                  </button>
                </div>
              </details>
            </div>
          </div>
        </aside>
      )}

      {/* 3-Second Mock Rewarded Ad Overlay */}
      {adCountdown !== null && (
        <div className="living-ad-overlay" role="dialog" aria-label="模擬廣告倒數">
          <div className="living-ad-card">
            <h3>正在準備試用獎勵</h3>
            <p className="living-ad-count">{adCountdown}</p>
            <small>倒數結束後立即解鎖試用武器（模擬廣告）</small>
          </div>
        </div>
      )}

      {toast && (
        <div className="living-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
