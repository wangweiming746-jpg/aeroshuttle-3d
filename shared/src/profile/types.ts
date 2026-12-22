import type { ArcadeUltimateId, ArcadeWeaponId } from '../config/arcadeWeaponCatalog.js';
import type { GamePlayMode } from '../config/matchExperienceConfig.js';
import { DEFAULT_RACKET_MODEL_ID, type RacketModelId } from '../config/racketCatalog.js';
import { NEW_PLAYER_ECONOMY } from '../config/tourCareerConfig.js';

export type StoreProductId =
  | 'weapon_plasma_saber'
  | 'weapon_flame_dragon'
  | 'weapon_chrono_scepter'
  | 'remove_ads_forever'
  | 'all_access_bundle';

export interface StoreProductSpec {
  id: StoreProductId;
  title: string;
  priceTwd: number;
  priceLabel: string;
  kind: 'WEAPON' | 'NO_ADS' | 'BUNDLE';
  weaponId?: ArcadeWeaponId;
  description: string;
}

export const STORE_PRODUCTS: readonly StoreProductSpec[] = [
  {
    id: 'weapon_plasma_saber',
    title: '電漿光劍',
    priceTwd: 70,
    priceLabel: 'NT$ 70',
    kind: 'WEAPON',
    weaponId: 'PLASMA_SABER',
    description: '永久解鎖娛樂武器「電漿光劍」與分身幻影球大招。',
  },
  {
    id: 'weapon_flame_dragon',
    title: '炎龍戰拍',
    priceTwd: 100,
    priceLabel: 'NT$ 100',
    kind: 'WEAPON',
    weaponId: 'FLAME_DRAGON',
    description: '永久解鎖娛樂武器「炎龍戰拍」與隕石爆殺大招。',
  },
  {
    id: 'weapon_chrono_scepter',
    title: '懷錶權杖',
    priceTwd: 100,
    priceLabel: 'NT$ 100',
    kind: 'WEAPON',
    weaponId: 'CHRONO_SCEPTER',
    description: '永久解鎖娛樂武器「懷錶權杖」與絕對零度大招。',
  },
  {
    id: 'remove_ads_forever',
    title: '永久去廣告',
    priceTwd: 90,
    priceLabel: 'NT$ 90',
    kind: 'NO_ADS',
    description: '永久移除廣告倒數，試用武器與獎勵可立即領取。',
  },
  {
    id: 'all_access_bundle',
    title: '全解鎖大禮包',
    priceTwd: 190,
    priceLabel: 'NT$ 190',
    kind: 'BUNDLE',
    description: '一次擁有全部 5 把娛樂武器、4 支真實球拍與永久去廣告。',
  },
];

export interface PlayerProfile {
  schemaVersion: number;
  coins: number;
  preferredPlayMode: GamePlayMode;
  unlockedRackets: RacketModelId[];
  equippedRacketId: RacketModelId;
  stringTensionLbs: number;
  unlockedWeapons: ArcadeWeaponId[];
  weaponTrialCounts: Partial<Record<ArcadeWeaponId, number>>;
  equippedArcadeWeaponId: ArcadeWeaponId | null;
  equippedUltimateId: ArcadeUltimateId;
  hasWonFirstMatch: boolean;
  totalMatchesPlayed: number;
  totalWins: number;
  clearedTourStops: string[];
  careerStars: Record<string, 1 | 2 | 3>;
  claimedMilestones: string[];
  lastDailyClaimDate: string | null;
  purchasedSkus: StoreProductId[];
  removeAdsForever: boolean;
  labUnlocked: boolean;
  redeemedActions: string[];
  updatedAtMs: number;
}

export function createDefaultPlayerProfile(nowMs: number = Date.now()): PlayerProfile {
  return {
    schemaVersion: 1,
    coins: NEW_PLAYER_ECONOMY.initialCoins,
    preferredPlayMode: 'REALISTIC',
    unlockedRackets: [DEFAULT_RACKET_MODEL_ID],
    equippedRacketId: DEFAULT_RACKET_MODEL_ID,
    stringTensionLbs: 26,
    unlockedWeapons: [],
    weaponTrialCounts: {},
    equippedArcadeWeaponId: null,
    equippedUltimateId: 'METEOR_SMASH',
    hasWonFirstMatch: false,
    totalMatchesPlayed: 0,
    totalWins: 0,
    clearedTourStops: [],
    careerStars: {},
    claimedMilestones: [],
    lastDailyClaimDate: null,
    purchasedSkus: [],
    removeAdsForever: false,
    labUnlocked: false,
    redeemedActions: [],
    updatedAtMs: nowMs,
  };
}

export interface ProfileLoadResult {
  profile: PlayerProfile;
  integrityValid: boolean;
  wasTampered: boolean;
}

export interface IPlayerProfileRepository {
  load(): ProfileLoadResult;
  save(profile: PlayerProfile): void;
  reset(): PlayerProfile;
}

export interface StorePurchaseResult {
  ok: boolean;
  productId: StoreProductId;
  isMock: boolean;
  message: string;
}

export interface IStoreAdapter {
  listProducts(): readonly StoreProductSpec[];
  purchase(productId: StoreProductId): Promise<StorePurchaseResult>;
  restorePurchases(): Promise<StoreProductId[]>;
}

export interface RewardedAdResult {
  ok: boolean;
  rewardGranted: boolean;
  skippedByNoAds: boolean;
  durationSec: number;
  message: string;
}

export interface IAdAdapter {
  showRewardedAd(
    placement: string,
    opts?: {
      removeAdsForever?: boolean;
      onTick?: (secondsLeft: number) => void;
    },
  ): Promise<RewardedAdResult>;
}
