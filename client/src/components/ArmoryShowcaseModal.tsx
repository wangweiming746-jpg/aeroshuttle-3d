import {
  ARCADE_ULTIMATE_CATALOG,
  ARCADE_WEAPON_CATALOG,
  ARCADE_WEAPON_ORDER,
  RACKET_CATALOG,
  RACKET_MODEL_ORDER,
  type ArcadeWeaponId,
  type RacketModelId,
  type RacketRarity,
} from '@aeroshuttle/shared';
import { useRef } from 'react';
import type { InspectItemKind } from '../scene/RacketRackProp.js';
import { GameSegmentedControl, GameSlider } from './GameControls.js';
import { RacketArtworkSvg, WeaponArtworkSvg } from './ShopArtwork.js';
import {
  IconCheck,
  IconClose,
  IconCoins,
  IconMusicNote,
  IconRacket,
  IconSparkles,
} from './UiIcons.js';

export type ArmoryTab = 'RACKETS' | 'WEAPONS';

export interface ArmoryShowcaseModalProps {
  tab: ArmoryTab;
  onTabChange: (tab: ArmoryTab) => void;
  inspectedRacket: RacketModelId;
  onInspectRacket: (id: RacketModelId) => void;
  inspectedWeapon: ArcadeWeaponId;
  onInspectWeapon: (id: ArcadeWeaponId) => void;
  equippedRacketId: RacketModelId;
  equippedWeaponId?: ArcadeWeaponId | null;
  unlockedRackets: readonly RacketModelId[];
  unlockedWeapons: readonly ArcadeWeaponId[];
  trialCounts: Partial<Record<ArcadeWeaponId, number>>;
  coins: number;
  tensionLbs: number;
  onTensionChange: (lbs: number) => void;
  onPluckTension: (lbs: number) => void;
  onRotate: (dx: number, dy: number) => void;
  onEquipRacket: (id: RacketModelId) => void;
  onBuyRacket: (id: RacketModelId) => void;
  onEquipWeapon: (id: ArcadeWeaponId) => void;
  onBuyWeaponCoins: (id: ArcadeWeaponId) => void;
  onBuyWeaponStore: (sku: string) => void;
  onTrialWeaponAd: (id: ArcadeWeaponId) => void;
  onClose: () => void;
  onInspectChange?: (kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId) => void;
}

const RARITY_COLOR: Record<RacketRarity, string> = {
  COMMON: '#94A3B8',
  RARE: '#00E5FF',
  EPIC: '#C084FC',
  LEGENDARY: '#FFB800',
};

const RARITY_TAG: Record<RacketRarity, string> = {
  COMMON: 'INITIAL',
  RARE: 'CONTROL',
  EPIC: 'SPEED',
  LEGENDARY: 'LEGENDARY',
};

const TENSION_NODES = [24, 26, 28, 30] as const;

function getTensionDescriptor(lbs: number): string {
  if (lbs <= 24) return '高彈省力柔韌';
  if (lbs <= 26) return '均衡控球手感';
  if (lbs <= 28) return '清脆俐落出球';
  return '極致彈性脆響';
}

function computeRacketScores(id: RacketModelId): { smash: number; control: number; speed: number } {
  const m = RACKET_CATALOG[id].physicsModifiers;
  // Normalize physical modifiers onto a crisp 0..100 visual bar scale
  const smash = Math.max(25, Math.min(98, Math.round(62 + (m.speedMult - 1) * 320)));
  const control = Math.max(
    25,
    Math.min(98, Math.round(68 + (m.sweetSpotScale - 1) * 230 + (1 - m.offCenterDispersionMult) * 90)),
  );
  const speed = Math.max(25, Math.min(98, Math.round(70 + (1 - m.staminaCostMult) * 190)));
  return { smash, control, speed };
}

function shortEnglishTitle(fullName: string, brand: string): string {
  return fullName.replace(new RegExp(`^${brand}\\s+`, 'i'), '').toUpperCase();
}

export function ArmoryShowcaseModal({
  tab,
  onTabChange,
  inspectedRacket,
  onInspectRacket,
  inspectedWeapon,
  onInspectWeapon,
  equippedRacketId,
  equippedWeaponId,
  unlockedRackets,
  unlockedWeapons,
  trialCounts,
  coins,
  tensionLbs,
  onTensionChange,
  onPluckTension,
  onRotate,
  onEquipRacket,
  onBuyRacket,
  onEquipWeapon,
  onBuyWeaponCoins,
  onBuyWeaponStore,
  onTrialWeaponAd,
  onClose,
  onInspectChange,
}: ArmoryShowcaseModalProps) {
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

  const racketSpec = RACKET_CATALOG[inspectedRacket];
  const weaponSpec = ARCADE_WEAPON_CATALOG[inspectedWeapon];
  const weaponUlt = ARCADE_ULTIMATE_CATALOG[weaponSpec.ultimateId];

  const accentHex = tab === 'RACKETS' ? RARITY_COLOR[racketSpec.rarity] : weaponSpec.accentHex;
  const watermark = tab === 'RACKETS' ? racketSpec.brand : 'ARCADE';

  const curScores = computeRacketScores(inspectedRacket);
  const eqScores = computeRacketScores(equippedRacketId);
  const isRacketOwned = unlockedRackets.includes(inspectedRacket);
  const isRacketEquipped = equippedRacketId === inspectedRacket;

  const isWeaponOwned = unlockedWeapons.includes(inspectedWeapon);
  const weaponTrials = trialCounts[inspectedWeapon] ?? 0;
  const isWeaponEquipped = equippedWeaponId === inspectedWeapon;

  const statRows: Array<{ label: string; score: number; delta: number }> = [
    { label: '爆發殺球', score: curScores.smash, delta: curScores.smash - eqScores.smash },
    { label: '控球甜區', score: curScores.control, delta: curScores.control - eqScores.control },
    { label: '揮速敏捷', score: curScores.speed, delta: curScores.speed - eqScores.speed },
  ];

  return (
    <div
      className="armory-root"
      data-testid="workshop-panel"
      style={{ '--armory-accent': accentHex } as React.CSSProperties}
    >
      {/* Top Bar */}
      <header className="armory-topbar">
        <div className="armory-top-left">
          <button
            type="button"
            className="sys-btn-secondary armory-back-btn"
            onClick={onClose}
          >
            <IconClose size={14} />
            <span>返回</span>
          </button>
          <div className="armory-title-group">
            <h2>裝備工坊</h2>
            <span>ARMORY // 3D SHOWCASE</span>
          </div>
        </div>

        <GameSegmentedControl<ArmoryTab>
          ariaLabel="裝備分類"
          compact
          value={tab}
          onChange={(next) => {
            onTabChange(next);
            if (next === 'RACKETS') onInspectChange?.('PRO_RACKET', inspectedRacket);
            else onInspectChange?.('ARCADE_WEAPON', inspectedWeapon);
          }}
          options={[
            { value: 'RACKETS', label: '競技球拍 (4)' },
            { value: 'WEAPONS', label: '娛樂武器 (5)' },
          ]}
        />

        <div className="living-wallet-pill armory-wallet">
          <span className="living-coin-dot" aria-hidden="true">
            <IconCoins size={15} />
          </span>
          <strong>{coins.toLocaleString()}</strong>
        </div>
      </header>

      {/* Main 52% / 48% Open Split Layout */}
      <div className="armory-split">
        {/* Left 52% Open Spotlight 3D Stage (Zero black box!) */}
        <div
          className="armory-stage-left"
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
            onRotate(dx, dy);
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
          <div className="armory-stage-glow" aria-hidden="true" />
          <div className="armory-watermark" aria-hidden="true">
            {watermark}
          </div>
          <div className="armory-floor-ring" aria-hidden="true" />
          <span className="armory-drag-hint">左右拖曳 360° 旋轉檢視</span>
        </div>

        {/* Right 48% 4-Layer No-Scroll Info Panel */}
        <aside className="armory-info-right">
          {tab === 'RACKETS' ? (
            <>
              {/* Layer 1: Style Header */}
              <div className="armory-layer armory-header-layer">
                <div className="armory-badge-row">
                  <span className="armory-style-badge">
                    <IconRacket size={13} />
                    <span>
                      {racketSpec.brand} · {racketSpec.styleLabel}
                    </span>
                  </span>
                  <span className="armory-rarity-pill">{RARITY_TAG[racketSpec.rarity]}</span>
                </div>
                <div className="armory-en-title">
                  {shortEnglishTitle(racketSpec.name, racketSpec.brand)}
                </div>
                <div className="armory-spec-row">
                  <span>{racketSpec.displayLabel}</span>
                  <span>{racketSpec.frameTypeLabel.split(' ')[0]}</span>
                  <span>{racketSpec.balanceLabel}</span>
                  <span>{racketSpec.weightClass}</span>
                </div>
              </div>

              {/* Layer 2: 3 Segmented Visual Stat Bars */}
              <div className="armory-layer armory-stats-layer" data-testid="armory-stat-bars">
                {statRows.map((row) => {
                  const filled = Math.round(row.score / 10);
                  const hasDelta = !isRacketEquipped && row.delta !== 0;
                  return (
                    <div key={row.label} className="armory-stat-row">
                      <span className="armory-stat-label">{row.label}</span>
                      <div className="armory-stat-segments" aria-label={`${row.label} ${row.score}`}>
                        {Array.from({ length: 10 }).map((_, idx) => (
                          <span
                            key={idx}
                            className={`armory-seg ${idx < filled ? 'is-filled' : ''}`}
                          />
                        ))}
                      </div>
                      <span className="armory-stat-num">
                        {row.score}
                        {hasDelta && (
                          <em className={row.delta > 0 ? 'is-up' : 'is-down'}>
                            {row.delta > 0 ? `+${row.delta}` : row.delta}
                          </em>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Layer 3: Single Marked Tension Slider (Zero duplicate 4 buttons!) */}
              <div className="armory-layer armory-tension-layer" data-testid="armory-tension-control">
                <div className="armory-tension-head">
                  <strong>穿線磅數</strong>
                  <span className="armory-tension-readout">
                    <b>{tensionLbs} lbs</b> · {getTensionDescriptor(tensionLbs)}
                  </span>
                </div>
                <div className="armory-tension-track-row">
                  <div className="armory-slider-col">
                    <GameSlider
                      value={tensionLbs}
                      min={24}
                      max={30}
                      step={1}
                      ticks={6}
                      ariaLabel="穿線磅數"
                      testId="armory-tension-slider"
                      onChange={onTensionChange}
                    />
                    <div className="armory-tension-nodes" aria-hidden="true">
                      {TENSION_NODES.map((n) => (
                        <span key={n} className={tensionLbs === n ? 'is-active' : ''}>
                          {n} lbs
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sys-action-chip is-cyan armory-pluck-btn"
                    data-testid="workshop-pluck-btn"
                    onClick={() => onPluckTension(tensionLbs)}
                  >
                    <IconMusicNote size={14} />
                    <span>撥弦試音</span>
                  </button>
                </div>
              </div>

              {/* Layer 4: Horizontal 4-Card Racket Strip + Primary CTA */}
              <div className="armory-layer armory-bottom-layer">
                <div className="armory-thumb-strip" role="radiogroup" aria-label="選擇球拍">
                  {RACKET_MODEL_ORDER.map((rid) => {
                    const spec = RACKET_CATALOG[rid];
                    const selected = rid === inspectedRacket;
                    const eq = rid === equippedRacketId;
                    const owned = unlockedRackets.includes(rid);
                    return (
                      <button
                        key={rid}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-testid={`armory-racket-${rid}`}
                        className={`armory-thumb-card ${selected ? 'is-selected' : ''} ${!owned ? 'is-locked' : ''}`}
                        style={{ '--card-accent': RARITY_COLOR[spec.rarity] } as React.CSSProperties}
                        onClick={() => {
                          onInspectRacket(rid);
                          onInspectChange?.('PRO_RACKET', rid);
                        }}
                      >
                        <div className="armory-thumb-art">
                          <RacketArtworkSvg racketId={rid} className="armory-thumb-svg" />
                        </div>
                        <span className="armory-thumb-name">{spec.displayLabel}</span>
                        {eq && <span className="armory-thumb-badge">已裝</span>}
                        {!owned && (
                          <span className="armory-thumb-price">
                            {(spec.priceCoins / 1000).toFixed(0)}k
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="armory-cta-row">
                  <span className="armory-cta-note">
                    {isRacketOwned ? '已擁有 · 可隨時切換' : `解鎖價格：${racketSpec.priceCoins.toLocaleString()} 金幣`}
                  </span>
                  {isRacketOwned ? (
                    <button
                      type="button"
                      className={`sys-btn-primary armory-main-cta ${isRacketEquipped ? 'is-equipped' : ''}`}
                      disabled={isRacketEquipped}
                      data-testid="armory-equip-btn"
                      onClick={() => onEquipRacket(inspectedRacket)}
                    >
                      {isRacketEquipped && <IconCheck size={15} />}
                      <span>{isRacketEquipped ? '已裝備' : '裝備此拍'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sys-btn-primary armory-main-cta is-gold"
                      data-testid="armory-buy-btn"
                      onClick={() => onBuyRacket(inspectedRacket)}
                    >
                      <IconCoins size={15} />
                      <span>{racketSpec.priceCoins.toLocaleString()} 解鎖</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Arcade Weapon Layers */}
              <div className="armory-layer armory-header-layer">
                <div className="armory-badge-row">
                  <span className="armory-style-badge">
                    <IconSparkles size={13} />
                    <span>ARCADE · 特殊武器</span>
                  </span>
                  <span className="armory-rarity-pill">ULTIMATE</span>
                </div>
                <div className="armory-en-title">{weaponSpec.name}</div>
                <div className="armory-spec-row">
                  <span>{weaponUlt.icon} {weaponUlt.name}</span>
                  <span>持續 {weaponUlt.durationSec.toFixed(1)}s</span>
                </div>
              </div>

              <div className="armory-layer armory-ult-card">
                <div className="armory-ult-head">
                  <span className="armory-ult-icon">{weaponUlt.icon}</span>
                  <div>
                    <strong>附帶大招：{weaponUlt.name}</strong>
                    <small>{weaponUlt.description}</small>
                  </div>
                </div>
                <p className="armory-ult-desc">{weaponSpec.description}</p>
              </div>

              <div className="armory-layer armory-bottom-layer">
                <div className="armory-thumb-strip is-five" role="radiogroup" aria-label="選擇娛樂武器">
                  {ARCADE_WEAPON_ORDER.map((wid) => {
                    const ws = ARCADE_WEAPON_CATALOG[wid];
                    const selected = wid === inspectedWeapon;
                    const eq = wid === equippedWeaponId;
                    return (
                      <button
                        key={wid}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`armory-thumb-card ${selected ? 'is-selected' : ''}`}
                        style={{ '--card-accent': ws.accentHex } as React.CSSProperties}
                        onClick={() => {
                          onInspectWeapon(wid);
                          onInspectChange?.('ARCADE_WEAPON', wid);
                        }}
                      >
                        <div className="armory-thumb-art">
                          <WeaponArtworkSvg weaponId={wid} className="armory-thumb-svg" />
                        </div>
                        <span className="armory-thumb-name">{ws.displayLabel}</span>
                        {eq && <span className="armory-thumb-badge">已裝</span>}
                      </button>
                    );
                  })}
                </div>

                <div className="armory-cta-row">
                  {isWeaponOwned || weaponTrials > 0 ? (
                    <>
                      <span className="armory-cta-note">
                        {isWeaponOwned ? '永久解鎖' : `試用剩餘 ${weaponTrials} 場`}
                      </span>
                      <button
                        type="button"
                        className={`sys-btn-primary armory-main-cta ${isWeaponEquipped ? 'is-equipped' : ''}`}
                        disabled={isWeaponEquipped}
                        onClick={() => onEquipWeapon(inspectedWeapon)}
                      >
                        {isWeaponEquipped ? '已裝備' : '裝備此武器'}
                      </button>
                    </>
                  ) : weaponSpec.unlockKind === 'FIRST_WIN_FREE' ? (
                    <span className="armory-cta-note">完成首場勝利即可免費解鎖</span>
                  ) : weaponSpec.unlockKind === 'COINS' ? (
                    <>
                      <span className="armory-cta-note">金幣限定武器</span>
                      <button
                        type="button"
                        className="sys-btn-primary armory-main-cta is-gold"
                        onClick={() => onBuyWeaponCoins(inspectedWeapon)}
                      >
                        <IconCoins size={15} />
                        <span>{weaponSpec.priceCoins.toLocaleString()} 解鎖</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="sys-btn-secondary"
                        onClick={() => onTrialWeaponAd(inspectedWeapon)}
                      >
                        廣告試用 ({weaponSpec.adTrialMatches} 場)
                      </button>
                      <button
                        type="button"
                        className="sys-btn-primary armory-main-cta is-gold"
                        onClick={() => {
                          if (weaponSpec.sku) onBuyWeaponStore(weaponSpec.sku);
                        }}
                      >
                        NT$ {weaponSpec.priceTwd}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
