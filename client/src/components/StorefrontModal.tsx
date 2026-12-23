import {
  ARCADE_ULTIMATE_CATALOG,
  ARCADE_WEAPON_CATALOG,
  ARCADE_WEAPON_ORDER,
  RACKET_CATALOG,
  RACKET_MODEL_ORDER,
  STARTER_MILESTONES,
  STORE_PRODUCTS,
  type ArcadeWeaponId,
  type PlayerProfile,
  type RacketModelId,
} from '@aeroshuttle/shared';
import { useState } from 'react';
import type { InspectItemKind } from '../scene/RacketRackProp.js';
import { GameSegmentedControl } from './GameControls.js';
import { BundleArtworkSvg, RacketArtworkSvg, WeaponArtworkSvg } from './ShopArtwork.js';
import { IconArrowRight, IconCheck, IconClose, IconCoins, IconSparkles } from './UiIcons.js';

export type StoreCategory = 'FEATURED' | 'WEAPONS' | 'RACKETS' | 'BUNDLES';

export interface StorefrontModalProps {
  profile?: PlayerProfile;
  coins: number;
  onBuyStoreSku: (sku: string) => void;
  onBuyWeaponCoins: (id: ArcadeWeaponId) => void;
  onTrialWeaponAd: (id: ArcadeWeaponId) => void;
  onBuyRacket: (id: RacketModelId) => void;
  onClaimMilestone: (id: string) => void;
  onGoToEquip: (kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId) => void;
  onClose: () => void;
}

const FEATURED_WEAPON_IDS: readonly ArcadeWeaponId[] = [
  'PLASMA_SABER',
  'FLAME_DRAGON',
  'CHRONO_SCEPTER',
];

const WEAPON_RARITY: Record<ArcadeWeaponId, { cls: string; badge: string }> = {
  PLASMA_SABER: { cls: 'is-epic', badge: '限定武器' },
  FLAME_DRAGON: { cls: 'is-legendary', badge: '傳奇武器' },
  CHRONO_SCEPTER: { cls: 'is-mythic', badge: '限定武器' },
  BANANA_FAN: { cls: 'is-rare', badge: '金幣武器' },
  WOK_IRON: { cls: 'is-common', badge: '首勝免費' },
};

export function StorefrontModal({
  profile,
  coins,
  onBuyStoreSku,
  onBuyWeaponCoins,
  onTrialWeaponAd,
  onBuyRacket,
  onClaimMilestone,
  onGoToEquip,
  onClose,
}: StorefrontModalProps) {
  const [category, setCategory] = useState<StoreCategory>('FEATURED');
  const unlockedWeapons = profile?.unlockedWeapons ?? [];
  const unlockedRackets = profile?.unlockedRackets ?? ['starter_alloy'];
  const purchasedSkus = profile?.purchasedSkus ?? [];
  const claimedMilestones = profile?.claimedMilestones ?? [];

  const renderWeaponCard = (wid: ArcadeWeaponId) => {
    const w = ARCADE_WEAPON_CATALOG[wid];
    const ult = ARCADE_ULTIMATE_CATALOG[w.ultimateId];
    const owned = unlockedWeapons.includes(wid);
    const r = WEAPON_RARITY[wid];

    return (
      <article key={wid} className={`shop-card ${r.cls}`} data-testid={`shop-weapon-${wid}`}>
        <span className="shop-corner-tag">{r.badge}</span>
        <div className="shop-card-visual">
          <WeaponArtworkSvg weaponId={wid} className="shop-card-svg" />
        </div>
        <div className="shop-card-body">
          <h3 className="shop-card-title">{w.name}</h3>
          <div className="shop-ult-badge">
            <span>{ult.icon}</span>
            <span>附帶：{ult.name}大招</span>
          </div>
          <p className="shop-card-desc">{ult.description}</p>
        </div>
        <div className="shop-card-footer">
          {owned ? (
            <button
              type="button"
              className="shop-cta-btn is-owned"
              onClick={() => onGoToEquip('ARCADE_WEAPON', wid)}
            >
              <IconCheck size={14} />
              <span>已解鎖 · 前往裝備</span>
            </button>
          ) : w.unlockKind === 'FIRST_WIN_FREE' ? (
            <span className="shop-free-label">首場勝利免費領取</span>
          ) : w.unlockKind === 'COINS' ? (
            <button
              type="button"
              className="shop-cta-btn is-gold"
              onClick={() => onBuyWeaponCoins(wid)}
            >
              <IconCoins size={14} />
              <span>{w.priceCoins.toLocaleString()}</span>
            </button>
          ) : (
            <div className="shop-footer-split">
              <button
                type="button"
                className="shop-cta-trial"
                onClick={() => onTrialWeaponAd(wid)}
              >
                試用
              </button>
              <button
                type="button"
                className="shop-cta-btn is-gold"
                onClick={() => {
                  if (w.sku) onBuyStoreSku(w.sku);
                }}
              >
                <span>NT$ {w.priceTwd}</span>
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  const renderRacketCard = (rid: RacketModelId) => {
    const s = RACKET_CATALOG[rid];
    const owned = unlockedRackets.includes(rid);
    const cls =
      s.rarity === 'LEGENDARY'
        ? 'is-legendary'
        : s.rarity === 'EPIC'
          ? 'is-epic'
          : 'is-rare';
    const badge =
      s.rarity === 'LEGENDARY' ? '傳奇球拍' : s.rarity === 'EPIC' ? '職業破風' : '平衡控球';

    return (
      <article key={rid} className={`shop-card ${cls}`} data-testid={`shop-racket-${rid}`}>
        <span className="shop-corner-tag">{badge}</span>
        <div className="shop-card-visual">
          <RacketArtworkSvg racketId={rid} className="shop-card-svg" />
        </div>
        <div className="shop-card-body">
          <h3 className="shop-card-title">{s.displayLabel}</h3>
          <div className="shop-ult-badge">
            <span>{s.brand}</span>
            <span>{s.styleLabel}</span>
          </div>
          <p className="shop-card-desc">
            {s.frameTypeLabel.split(' ')[0]} · {s.balanceLabel} · {s.weightClass}
          </p>
        </div>
        <div className="shop-card-footer">
          {owned ? (
            <button
              type="button"
              className="shop-cta-btn is-owned"
              onClick={() => onGoToEquip('PRO_RACKET', rid)}
            >
              <IconCheck size={14} />
              <span>已解鎖 · 前往裝備</span>
            </button>
          ) : (
            <button
              type="button"
              className="shop-cta-btn is-cyan"
              onClick={() => onBuyRacket(rid)}
            >
              <IconCoins size={14} />
              <span>{s.priceCoins.toLocaleString()}</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  const bundleAll = STORE_PRODUCTS.find((p) => p.id === 'all_access_bundle')!;
  const noAds = STORE_PRODUCTS.find((p) => p.id === 'remove_ads_forever')!;

  return (
    <div className="shop-root" data-testid="store-panel">
      {/* Top Bar */}
      <header className="shop-topbar">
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
            <h2>特惠商店</h2>
            <span>SHOP // STOREFRONT</span>
          </div>
        </div>

        <GameSegmentedControl<StoreCategory>
          ariaLabel="商店分類"
          compact
          value={category}
          onChange={setCategory}
          options={[
            { value: 'FEATURED', label: '精選推薦' },
            { value: 'WEAPONS', label: '娛樂武器' },
            { value: 'RACKETS', label: '職業球拍' },
            { value: 'BUNDLES', label: '特惠禮包' },
          ]}
        />

        <div className="living-wallet-pill armory-wallet">
          <span className="living-coin-dot" aria-hidden="true">
            <IconCoins size={15} />
          </span>
          <strong>{coins.toLocaleString()}</strong>
        </div>
      </header>

      {/* Main 3-Column Horizontal Showcase */}
      <div className="shop-content">
        {category === 'FEATURED' && (
          <div className="shop-grid-3" data-testid="shop-featured-grid">
            {FEATURED_WEAPON_IDS.map(renderWeaponCard)}
          </div>
        )}

        {category === 'WEAPONS' && (
          <div className="shop-grid-3 is-scroll-x" data-testid="shop-weapons-grid">
            {ARCADE_WEAPON_ORDER.map(renderWeaponCard)}
          </div>
        )}

        {category === 'RACKETS' && (
          <div className="shop-grid-3" data-testid="shop-rackets-grid">
            {RACKET_MODEL_ORDER.filter((id) => id !== 'starter_alloy').map(renderRacketCard)}
          </div>
        )}

        {category === 'BUNDLES' && (
          <div className="shop-grid-3" data-testid="shop-bundles-grid">
            <article className="shop-card is-legendary">
              <span className="shop-corner-tag">超值禮包</span>
              <div className="shop-card-visual">
                <BundleArtworkSvg kind="BUNDLE" className="shop-card-svg" />
              </div>
              <div className="shop-card-body">
                <h3 className="shop-card-title">{bundleAll.title}</h3>
                <div className="shop-ult-badge">
                  <IconSparkles size={12} />
                  <span>全武器＋全球拍＋去廣告</span>
                </div>
                <p className="shop-card-desc">{bundleAll.description}</p>
              </div>
              <div className="shop-card-footer">
                {purchasedSkus.includes(bundleAll.id) ? (
                  <button
                    type="button"
                    className="shop-cta-btn is-owned"
                    onClick={() => onGoToEquip('PRO_RACKET', 'vortex_box')}
                  >
                    <IconCheck size={14} />
                    <span>已解鎖 · 前往裝備</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="shop-cta-btn is-gold"
                    onClick={() => onBuyStoreSku(bundleAll.id)}
                  >
                    <span>{bundleAll.priceLabel}</span>
                    <IconArrowRight size={13} />
                  </button>
                )}
              </div>
            </article>

            <article className="shop-card is-mythic">
              <span className="shop-corner-tag">永久權益</span>
              <div className="shop-card-visual">
                <BundleArtworkSvg kind="NO_ADS" className="shop-card-svg" />
              </div>
              <div className="shop-card-body">
                <h3 className="shop-card-title">{noAds.title}</h3>
                <div className="shop-ult-badge">
                  <span>零等待</span>
                  <span>免看倒數立即試用</span>
                </div>
                <p className="shop-card-desc">{noAds.description}</p>
              </div>
              <div className="shop-card-footer">
                {purchasedSkus.includes(noAds.id) ? (
                  <span className="shop-free-label">已永久啟用 ✓</span>
                ) : (
                  <button
                    type="button"
                    className="shop-cta-btn is-cyan"
                    onClick={() => onBuyStoreSku(noAds.id)}
                  >
                    <span>{noAds.priceLabel}</span>
                  </button>
                )}
              </div>
            </article>

            <article className="shop-card is-rare">
              <span className="shop-corner-tag">新手獎勵</span>
              <div className="shop-milestones-list">
                <h3 className="shop-card-title" style={{ marginBottom: 6 }}>
                  新手里程碑金幣池
                </h3>
                {STARTER_MILESTONES.map((m) => {
                  const claimed = claimedMilestones.includes(m.id);
                  return (
                    <div key={m.id} className="shop-milestone-item">
                      <span>{m.label}</span>
                      <button
                        type="button"
                        disabled={claimed}
                        className={`shop-cta-btn ${claimed ? 'is-owned' : 'is-gold'} is-mini`}
                        onClick={() => onClaimMilestone(m.id)}
                      >
                        {claimed ? '已領' : `+${m.coins.toLocaleString()}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            </article>
          </div>
        )}
      </div>
    </div>
  );
}
