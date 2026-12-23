import {
  AI_DIFFICULTY_META,
  AI_DIFFICULTY_ORDER,
  CAREER_CHAPTER_LABELS,
  CAREER_STAGES,
  DAILY_REWARD_COINS,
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
import { useEffect, useState } from 'react';
import {
  type InputModePreference,
  loadInputModePreference,
  saveInputModePreference,
} from '../input/TouchInputController.js';
import { getDefaultServerUrl } from '../net/networkTransport.js';
import type { ProfileService } from '../profile/LocalProfileRepository.js';
import {
  type GraphicsQualityTier,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';
import type { InspectItemKind } from '../scene/RacketRackProp.js';
import type { LivingStageMode } from '../scene/OfflineMatchViewport.js';
import { loadAiDifficulty, saveAiDifficulty } from '../utils/aiDifficultyStorage.js';
import { loadAudioPrefs, saveAudioPrefs } from '../utils/audioPrefsStorage.js';
import { parseRoomCodeFromSearch } from '../utils/roomInvite.js';
import type { RedeemCodeVerifier } from '@aeroshuttle/shared';
import { ArmoryShowcaseModal } from '../components/ArmoryShowcaseModal.js';
import { GameSegmentedControl } from '../components/GameControls.js';
import { StorefrontModal } from '../components/StorefrontModal.js';
import { SystemSettingsModal } from '../components/SystemSettingsModal.js';
import {
  IconClose,
  IconCoins,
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
  initialPanel?: 'HOME' | 'WORKSHOP';
  profileService?: ProfileService;
  redeemVerifier?: RedeemCodeVerifier;
  profile?: PlayerProfile;
  onProfileChange?: (next: PlayerProfile) => void;
  onAudioPrefsChange?: (prefs: { volume: number; muted: boolean }) => void;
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
  initialPanel = 'HOME',
  profileService,
  redeemVerifier,
  profile,
  onProfileChange,
  onAudioPrefsChange,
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
  const [panel, setPanel] = useState<LobbyPanel>(initialPanel);
  const [audioPrefs, setAudioPrefs] = useState(() => loadAudioPrefs());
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
    if (initialPanel === 'WORKSHOP') {
      setPanel('WORKSHOP');
      onStageModeChange?.('LOBBY_WORKSHOP');
    }
  }, [initialPanel]);

  useEffect(() => {
    if (panel === 'HOME' || panel === 'SETTINGS') return;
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
      {/* Stage 3/3 Clean 3-Zone Living Arena Lobby (65%+ Central Viewport Open to 3D Court) */}
      {panel !== 'WORKSHOP' && panel !== 'STORE' && (
        <>
          {/* Zone 1: Minimal Top Bar (<= 46px) */}
          <header className="lobby-topbar" data-testid="lobby-topbar">
            <div className="lobby-topbar-left">
              <div className="lobby-logo-slash">
                <span className="lobby-logo-name">AEROSHUTTLE 3D</span>
                <span className="lobby-logo-mode">
                  {playMode === 'REALISTIC' ? 'PRO 劇院寫實' : 'ARCADE 娛樂大招'}
                </span>
              </div>
              {!isOnline && <div className="living-offline-chip">離線</div>}
            </div>

            <nav className="lobby-topbar-right" aria-label="大廳工具列">
              <div className="lobby-top-wallet" data-testid="lobby-wallet">
                <span className="living-coin-dot" aria-hidden="true">
                  <IconCoins size={14} />
                </span>
                <strong>{coins.toLocaleString()}</strong>
                <button
                  type="button"
                  className="lobby-daily-chip"
                  onClick={() => {
                    if (!profileService) return;
                    const r = profileService.claimDailyReward();
                    onProfileChange?.(r.profile);
                    flashToast(r.message);
                  }}
                >
                  每日 +{DAILY_REWARD_COINS}
                </button>
              </div>
              <button
                type="button"
                className="lobby-top-btn is-gold"
                aria-expanded={false}
                onClick={() => openPanel('STORE')}
              >
                <IconStore size={14} />
                <span>商店</span>
              </button>
              <button
                type="button"
                className={`lobby-top-btn ${panel === 'FRIENDS' ? 'is-active' : ''}`}
                data-testid="lobby-friends-btn"
                aria-expanded={panel === 'FRIENDS'}
                onClick={() => openPanel(panel === 'FRIENDS' ? 'HOME' : 'FRIENDS')}
              >
                <IconUsers size={14} />
                <span>好友連線</span>
              </button>
              <button
                type="button"
                className={`lobby-top-btn ${panel === 'SETTINGS' ? 'is-active' : ''}`}
                data-testid="lobby-settings-btn"
                aria-expanded={panel === 'SETTINGS'}
                onClick={() => openPanel(panel === 'SETTINGS' ? 'HOME' : 'SETTINGS')}
              >
                <IconSettings size={14} />
                <span>設定</span>
              </button>
            </nav>
          </header>

          {/* Zone 2: Slim Left Navigation Rail (<= 160px) */}
          <aside className="lobby-left-rail" data-testid="lobby-left-rail">
            <div className="lobby-mode-card" role="group" aria-label="遊戲模式切換">
              <button
                type="button"
                className={`lobby-mode-tab ${playMode === 'REALISTIC' ? 'is-active-pro' : ''}`}
                data-testid="lobby-mode-realistic"
                aria-pressed={playMode === 'REALISTIC'}
                onClick={() => handleModeSwitch('REALISTIC')}
              >
                <IconShield size={14} />
                <span>
                  <strong>PRO</strong>
                  <small>劇院寫實</small>
                </span>
              </button>
              <button
                type="button"
                className={`lobby-mode-tab ${playMode === 'ARCADE' ? 'is-active-arcade' : ''}`}
                data-testid="lobby-mode-arcade"
                aria-pressed={playMode === 'ARCADE'}
                onClick={() => handleModeSwitch('ARCADE')}
              >
                <IconSparkles size={14} />
                <span>
                  <strong>ARCADE</strong>
                  <small>娛樂大招</small>
                </span>
              </button>
            </div>

            <button
              type="button"
              className="lobby-entry-card"
              data-testid="lobby-workshop-btn"
              aria-expanded={false}
              onClick={() => openPanel('WORKSHOP')}
            >
              <span className="lobby-entry-icon">
                <IconRacket size={18} />
              </span>
              <span className="lobby-entry-text">
                <strong>裝備工坊</strong>
                <small>ARMORY</small>
              </span>
            </button>

            <button
              type="button"
              className={`lobby-entry-card ${panel === 'TOUR' ? 'is-active' : ''}`}
              data-testid="lobby-tour-btn"
              aria-expanded={panel === 'TOUR'}
              onClick={() => openPanel(panel === 'TOUR' ? 'HOME' : 'TOUR')}
            >
              <span className="lobby-entry-icon">
                <IconTrophy size={18} />
              </span>
              <span className="lobby-entry-text">
                <strong>巡迴生涯</strong>
                <small>TOUR</small>
              </span>
            </button>
          </aside>

          {/* Zone 3: Bottom-Right Chamfered Launch Config Card (260-290px) */}
          {panel === 'HOME' && (
            <section className="lobby-launch-card" data-testid="lobby-launch-card">
              <div className="lobby-launch-row">
                <span className="lobby-launch-label">賽制</span>
                <GameSegmentedControl<MatchMode>
                  ariaLabel="賽制"
                  value={offlineMatchMode}
                  onChange={setOfflineMatchMode}
                  options={[
                    { value: 'singles', label: '1v1' },
                    { value: 'doubles', label: '2v2' },
                  ]}
                />
              </div>
              <div className="lobby-launch-row">
                <span className="lobby-launch-label">AI</span>
                <GameSegmentedControl<AiDifficulty>
                  ariaLabel="AI 強度"
                  compact
                  value={aiDifficulty}
                  onChange={(d) => {
                    setAiDifficulty(d);
                    saveAiDifficulty(d);
                  }}
                  options={AI_DIFFICULTY_ORDER.map((d) => ({
                    value: d,
                    label: AI_DIFFICULTY_META[d].label,
                  }))}
                />
              </div>
              <button
                type="button"
                className="lobby-play-cta"
                data-testid="lobby-play-btn"
                onClick={() =>
                  onEnterOffline(offlineMatchMode, aiDifficulty, {
                    matchMode: offlineMatchMode,
                    aiDifficulty,
                    playMode,
                  })
                }
              >
                <IconPlay size={17} />
                <span>立即開打</span>
                <small>PLAY</small>
              </button>
            </section>
          )}
        </>
      )}

      {/* Independent Full-Screen 3D Armory Showcase (52% / 48% Open Split) */}
      {panel === 'WORKSHOP' && (
        <ArmoryShowcaseModal
          tab={workshopTab}
          onTabChange={setWorkshopTab}
          inspectedRacket={inspectedRacket}
          onInspectRacket={setInspectedRacket}
          inspectedWeapon={inspectedWeapon}
          onInspectWeapon={setInspectedWeapon}
          equippedRacketId={profile?.equippedRacketId ?? 'starter_alloy'}
          equippedWeaponId={profile?.equippedArcadeWeaponId ?? null}
          unlockedRackets={unlockedRackets}
          unlockedWeapons={unlockedWeapons}
          trialCounts={trialCounts}
          coins={coins}
          tensionLbs={tensionLbs}
          onTensionChange={(v) => {
            setTensionLbs(v);
            if (profileService) onProfileChange?.(profileService.setStringTension(v));
          }}
          onPluckTension={(v) => {
            onPluckTensionPreview?.(v);
            flashToast(`已試音 ${v} lbs 線床`);
          }}
          onRotate={(dx, dy) => onRotateWorkshopInspect?.(dx, dy)}
          onEquipRacket={(rid) => {
            if (!profileService) return;
            const r = profileService.equipRacket(rid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onBuyRacket={(rid) => {
            if (!profileService) return;
            const r = profileService.buyRacket(rid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onEquipWeapon={(wid) => {
            if (!profileService) return;
            const r = profileService.equipArcadeWeapon(wid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onBuyWeaponCoins={(wid) => {
            if (!profileService) return;
            const r = profileService.buyArcadeWeaponWithCoins(wid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onBuyWeaponStore={(sku) => {
            if (!profileService) return;
            void profileService
              .purchaseStoreProduct(sku as 'weapon_plasma_saber')
              .then((r) => {
                onProfileChange?.(r.profile);
                flashToast(r.message);
              });
          }}
          onTrialWeaponAd={(wid) => {
            if (!profileService) return;
            void profileService
              .grantWeaponTrialViaAd(wid, (left) => setAdCountdown(left > 0 ? left : null))
              .then((r) => {
                setAdCountdown(null);
                onProfileChange?.(r.profile);
                flashToast(r.message);
              });
          }}
          onInspectChange={(kind, id) => onInspectWorkshopItem?.(kind, id)}
          onClose={() => openPanel('HOME')}
        />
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

      {/* Full-Screen 3-Column Commercial Storefront Showcase */}
      {panel === 'STORE' && (
        <StorefrontModal
          profile={profile}
          coins={coins}
          onBuyStoreSku={(sku) => {
            if (!profileService) return;
            void profileService
              .purchaseStoreProduct(sku as 'all_access_bundle')
              .then((r) => {
                onProfileChange?.(r.profile);
                flashToast(r.message);
              });
          }}
          onBuyWeaponCoins={(wid) => {
            if (!profileService) return;
            const r = profileService.buyArcadeWeaponWithCoins(wid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onTrialWeaponAd={(wid) => {
            if (!profileService) return;
            void profileService
              .grantWeaponTrialViaAd(wid, (left) => setAdCountdown(left > 0 ? left : null))
              .then((r) => {
                setAdCountdown(null);
                onProfileChange?.(r.profile);
                flashToast(r.message);
              });
          }}
          onBuyRacket={(rid) => {
            if (!profileService) return;
            const r = profileService.buyRacket(rid);
            onProfileChange?.(r.profile);
            flashToast(r.message);
          }}
          onClaimMilestone={(id) => {
            if (!profileService) return;
            const r = profileService.claimStarterMilestone(id as 'first_win');
            onProfileChange?.(r.profile);
            if (r.ok) flashToast(`+${r.coinsGranted.toLocaleString()} 金幣`);
          }}
          onGoToEquip={(kind, id) => {
            if (kind === 'ARCADE_WEAPON') {
              setWorkshopTab('WEAPONS');
              setInspectedWeapon(id as ArcadeWeaponId);
            } else {
              setWorkshopTab('RACKETS');
              setInspectedRacket(id as RacketModelId);
            }
            setPanel('WORKSHOP');
            onStageModeChange?.('LOBBY_WORKSHOP');
            onInspectWorkshopItem?.(kind, id);
          }}
          onClose={() => openPanel('HOME')}
        />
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

      {/* Unified Commercial Full-Screen System Settings Modal (92% x 88%, defaults to AV tab) */}
      {panel === 'SETTINGS' && (
        <SystemSettingsModal
          context="lobby"
          initialTab="AV"
          testId="lobby-settings-panel"
          fps={60}
          isPureMobileTouch={isPureMobileTouch}
          difficulty={aiDifficulty}
          onDifficultyChange={(d) => {
            setAiDifficulty(d);
            saveAiDifficulty(d);
          }}
          draftMatchMode={offlineMatchMode}
          onDraftMatchModeChange={setOfflineMatchMode}
          draftRulePreset={presetId}
          onDraftRulePresetChange={setPresetId}
          volume={audioPrefs.volume}
          onVolumeChange={(v) => {
            const next = { ...audioPrefs, volume: v };
            setAudioPrefs(next);
            saveAudioPrefs(next);
            onAudioPrefsChange?.(next);
          }}
          muted={audioPrefs.muted}
          onMutedChange={(m) => {
            const next = { ...audioPrefs, muted: m };
            setAudioPrefs(next);
            saveAudioPrefs(next);
            onAudioPrefsChange?.(next);
          }}
          qualityTier={qualityTier}
          onQualityTierChange={(tier) => {
            setQualityTier(tier);
            saveGraphicsQuality(tier);
          }}
          inputPref={inputPref}
          onInputPrefChange={(m) => {
            setInputPref(m);
            saveInputModePreference(m);
          }}
          redeemInput={redeemInput}
          onRedeemInputChange={setRedeemInput}
          onRedeemSubmit={() => void handleRedeem()}
          redeemStatus={redeemStatus}
          labUnlocked={Boolean(profile?.labUnlocked)}
          onEnterSandbox={onEnterSandbox}
          onApplyAndReturn={() => openPanel('HOME')}
          onClose={() => openPanel('HOME')}
        />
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
