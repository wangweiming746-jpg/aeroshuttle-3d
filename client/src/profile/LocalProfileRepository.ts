import {
  ARCADE_WEAPON_CATALOG,
  ARCADE_WEAPON_ORDER,
  CAREER_STAGES,
  DAILY_REWARD_COINS,
  DEFAULT_RACKET_MODEL_ID,
  RACKET_CATALOG,
  RACKET_MODEL_ORDER,
  STARTER_MILESTONES,
  STORE_PRODUCTS,
  WORLD_TOUR_STOPS,
  computeCareerStars,
  computeMatchCoinReward,
  createDefaultPlayerProfile,
  sha256HexSync,
  type AiDifficulty,
  type ArcadeUltimateId,
  type ArcadeWeaponId,
  type GamePlayMode,
  type IAdAdapter,
  type IPlayerProfileRepository,
  type IStoreAdapter,
  type PlayerProfile,
  type ProfileLoadResult,
  type RacketModelId,
  type RedeemActionId,
  type StoreProductId,
} from '@aeroshuttle/shared';

export const PROFILE_STORAGE_KEY = 'aeroshuttle.playerProfile.v1';
const PROFILE_INTEGRITY_TAG = 'aeroshuttle-m9-integrity-v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

interface StoredEnvelope {
  profile: PlayerProfile;
  checksum: string;
}

function computeProfileChecksum(profile: PlayerProfile): string {
  return sha256HexSync(`${PROFILE_INTEGRITY_TAG}:${JSON.stringify(profile)}`);
}

function sanitizeProfile(raw: unknown): PlayerProfile {
  const def = createDefaultPlayerProfile();
  if (!raw || typeof raw !== 'object') return def;
  const src = raw as Partial<PlayerProfile>;
  const validRackets = new Set<string>(RACKET_MODEL_ORDER);
  const validWeapons = new Set<string>(ARCADE_WEAPON_ORDER);
  const unlockedRackets = Array.isArray(src.unlockedRackets)
    ? Array.from(new Set(src.unlockedRackets.filter((r): r is RacketModelId => validRackets.has(r))))
    : [DEFAULT_RACKET_MODEL_ID];
  if (!unlockedRackets.includes(DEFAULT_RACKET_MODEL_ID)) {
    unlockedRackets.unshift(DEFAULT_RACKET_MODEL_ID);
  }
  const equippedRacketId: RacketModelId =
    src.equippedRacketId && unlockedRackets.includes(src.equippedRacketId)
      ? src.equippedRacketId
      : DEFAULT_RACKET_MODEL_ID;
  const unlockedWeapons = Array.isArray(src.unlockedWeapons)
    ? Array.from(new Set(src.unlockedWeapons.filter((w): w is ArcadeWeaponId => validWeapons.has(w))))
    : [];

  return {
    schemaVersion: 1,
    coins: typeof src.coins === 'number' && Number.isFinite(src.coins) ? Math.max(0, Math.floor(src.coins)) : def.coins,
    preferredPlayMode: src.preferredPlayMode === 'ARCADE' ? 'ARCADE' : 'REALISTIC',
    unlockedRackets,
    equippedRacketId,
    stringTensionLbs:
      typeof src.stringTensionLbs === 'number' && Number.isFinite(src.stringTensionLbs)
        ? Math.max(24, Math.min(30, src.stringTensionLbs))
        : 26,
    unlockedWeapons,
    weaponTrialCounts:
      src.weaponTrialCounts && typeof src.weaponTrialCounts === 'object' ? { ...src.weaponTrialCounts } : {},
    equippedArcadeWeaponId:
      src.equippedArcadeWeaponId && validWeapons.has(src.equippedArcadeWeaponId)
        ? src.equippedArcadeWeaponId
        : null,
    equippedUltimateId: src.equippedUltimateId ?? 'METEOR_SMASH',
    hasWonFirstMatch: Boolean(src.hasWonFirstMatch),
    totalMatchesPlayed:
      typeof src.totalMatchesPlayed === 'number' && Number.isFinite(src.totalMatchesPlayed)
        ? Math.max(0, Math.floor(src.totalMatchesPlayed))
        : 0,
    totalWins:
      typeof src.totalWins === 'number' && Number.isFinite(src.totalWins)
        ? Math.max(0, Math.floor(src.totalWins))
        : 0,
    clearedTourStops: Array.isArray(src.clearedTourStops)
      ? Array.from(new Set(src.clearedTourStops.filter((s) => typeof s === 'string')))
      : [],
    careerStars: src.careerStars && typeof src.careerStars === 'object' ? { ...src.careerStars } : {},
    claimedMilestones: Array.isArray(src.claimedMilestones)
      ? Array.from(new Set(src.claimedMilestones.filter((s) => typeof s === 'string')))
      : [],
    lastDailyClaimDate: typeof src.lastDailyClaimDate === 'string' ? src.lastDailyClaimDate : null,
    purchasedSkus: Array.isArray(src.purchasedSkus)
      ? Array.from(new Set(src.purchasedSkus))
      : [],
    removeAdsForever: Boolean(src.removeAdsForever),
    labUnlocked: Boolean(src.labUnlocked),
    redeemedActions: Array.isArray(src.redeemedActions)
      ? Array.from(new Set(src.redeemedActions.filter((s) => typeof s === 'string')))
      : [],
    updatedAtMs: typeof src.updatedAtMs === 'number' ? src.updatedAtMs : Date.now(),
  };
}

export class LocalProfileRepository implements IPlayerProfileRepository {
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private memoryFallback: string | null = null;

  constructor(storage?: StorageLike | null, storageKey: string = PROFILE_STORAGE_KEY) {
    this.storageKey = storageKey;
    if (storage !== undefined) {
      this.storage = storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
    } else {
      this.storage = null;
    }
  }

  private readRaw(): string | null {
    if (this.storage) {
      try {
        return this.storage.getItem(this.storageKey);
      } catch {
        return this.memoryFallback;
      }
    }
    return this.memoryFallback;
  }

  private writeRaw(raw: string): void {
    this.memoryFallback = raw;
    if (this.storage) {
      try {
        this.storage.setItem(this.storageKey, raw);
      } catch {
        // ignore quota errors
      }
    }
  }

  public load(): ProfileLoadResult {
    const raw = this.readRaw();
    if (!raw) {
      const profile = createDefaultPlayerProfile();
      this.save(profile);
      return { profile, integrityValid: true, wasTampered: false };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredEnvelope>;
      if (!parsed || !parsed.profile || typeof parsed.checksum !== 'string') {
        const fresh = createDefaultPlayerProfile();
        return { profile: fresh, integrityValid: false, wasTampered: true };
      }
      const expected = computeProfileChecksum(parsed.profile);
      if (parsed.checksum !== expected) {
        // Tampered save detected — fail safely back to fresh default profile
        const fresh = createDefaultPlayerProfile();
        return { profile: fresh, integrityValid: false, wasTampered: true };
      }
      return {
        profile: sanitizeProfile(parsed.profile),
        integrityValid: true,
        wasTampered: false,
      };
    } catch {
      const fresh = createDefaultPlayerProfile();
      return { profile: fresh, integrityValid: false, wasTampered: true };
    }
  }

  public save(profile: PlayerProfile): void {
    const sanitized = sanitizeProfile({ ...profile, updatedAtMs: Date.now() });
    const envelope: StoredEnvelope = {
      profile: sanitized,
      checksum: computeProfileChecksum(sanitized),
    };
    this.writeRaw(JSON.stringify(envelope));
  }

  public reset(): PlayerProfile {
    const fresh = createDefaultPlayerProfile();
    this.save(fresh);
    return fresh;
  }
}

export interface MatchSettlementInput {
  won: boolean;
  difficulty: AiDifficulty;
  rallyCount: number;
  humanScore: number;
  aiScore: number;
  tourStopId?: string | null;
  careerStageId?: string | null;
  usedTrialWeaponId?: ArcadeWeaponId | null;
}

export interface MatchSettlementResult {
  profile: PlayerProfile;
  matchCoins: number;
  firstClearCoins: number;
  starCoins: number;
  starsEarned: 0 | 1 | 2 | 3;
  unlockedWokFree: boolean;
  totalCoinsEarned: number;
}

function getTodayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class ProfileService {
  public readonly repo: IPlayerProfileRepository;
  public readonly store: IStoreAdapter;
  public readonly ads: IAdAdapter;
  private profile: PlayerProfile;

  constructor(repo: IPlayerProfileRepository, store: IStoreAdapter, ads: IAdAdapter) {
    this.repo = repo;
    this.store = store;
    this.ads = ads;
    this.profile = repo.load().profile;
  }

  public getProfile(): PlayerProfile {
    return this.profile;
  }

  private commit(next: PlayerProfile): PlayerProfile {
    this.profile = next;
    this.repo.save(next);
    return this.profile;
  }

  public setPlayMode(mode: GamePlayMode): PlayerProfile {
    return this.commit({ ...this.profile, preferredPlayMode: mode });
  }

  public setStringTension(lbs: number): PlayerProfile {
    const safe = Math.max(24, Math.min(30, Math.round(lbs)));
    return this.commit({ ...this.profile, stringTensionLbs: safe });
  }

  public equipRacket(id: RacketModelId): { ok: boolean; profile: PlayerProfile; message: string } {
    if (!this.profile.unlockedRackets.includes(id)) {
      return { ok: false, profile: this.profile, message: '尚未解鎖此球拍' };
    }
    return {
      ok: true,
      profile: this.commit({ ...this.profile, equippedRacketId: id }),
      message: `已裝備 ${RACKET_CATALOG[id].displayLabel}`,
    };
  }

  public buyRacket(id: RacketModelId): { ok: boolean; profile: PlayerProfile; message: string } {
    if (this.profile.unlockedRackets.includes(id)) {
      return this.equipRacket(id);
    }
    const spec = RACKET_CATALOG[id];
    if (this.profile.coins < spec.priceCoins) {
      return { ok: false, profile: this.profile, message: `金幣不足（需要 ${spec.priceCoins.toLocaleString()}）` };
    }
    return {
      ok: true,
      profile: this.commit({
        ...this.profile,
        coins: this.profile.coins - spec.priceCoins,
        unlockedRackets: [...this.profile.unlockedRackets, id],
        equippedRacketId: id,
      }),
      message: `成功入手並裝備 ${spec.displayLabel}`,
    };
  }

  public canUseWeapon(id: ArcadeWeaponId): boolean {
    if (this.profile.unlockedWeapons.includes(id)) return true;
    return (this.profile.weaponTrialCounts[id] ?? 0) > 0;
  }

  public equipArcadeWeapon(id: ArcadeWeaponId | null): { ok: boolean; profile: PlayerProfile; message: string } {
    if (id === null) {
      return {
        ok: true,
        profile: this.commit({ ...this.profile, equippedArcadeWeaponId: null }),
        message: '已切換回一般競技球拍',
      };
    }
    if (!this.canUseWeapon(id)) {
      return { ok: false, profile: this.profile, message: '尚未解鎖此特殊武器' };
    }
    const spec = ARCADE_WEAPON_CATALOG[id];
    return {
      ok: true,
      profile: this.commit({
        ...this.profile,
        equippedArcadeWeaponId: id,
        equippedUltimateId: spec.ultimateId,
      }),
      message: `已裝備 ${spec.name}（大招：${spec.ultimateId}）`,
    };
  }

  public buyArcadeWeaponWithCoins(id: ArcadeWeaponId): { ok: boolean; profile: PlayerProfile; message: string } {
    const spec = ARCADE_WEAPON_CATALOG[id];
    if (spec.unlockKind !== 'COINS') {
      return { ok: false, profile: this.profile, message: '此武器不支援金幣購買' };
    }
    if (this.profile.unlockedWeapons.includes(id)) {
      return this.equipArcadeWeapon(id);
    }
    if (this.profile.coins < spec.priceCoins) {
      return { ok: false, profile: this.profile, message: `金幣不足（需要 ${spec.priceCoins.toLocaleString()}）` };
    }
    return {
      ok: true,
      profile: this.commit({
        ...this.profile,
        coins: this.profile.coins - spec.priceCoins,
        unlockedWeapons: [...this.profile.unlockedWeapons, id],
        equippedArcadeWeaponId: id,
        equippedUltimateId: spec.ultimateId,
      }),
      message: `已解鎖 ${spec.name}`,
    };
  }

  public setUltimate(ultimateId: ArcadeUltimateId): PlayerProfile {
    return this.commit({ ...this.profile, equippedUltimateId: ultimateId });
  }

  public claimDailyReward(dateKey: string = getTodayIsoDate()): {
    ok: boolean;
    coinsGranted: number;
    profile: PlayerProfile;
    message: string;
  } {
    if (this.profile.lastDailyClaimDate === dateKey) {
      return {
        ok: false,
        coinsGranted: 0,
        profile: this.profile,
        message: '今日獎勵已領取，明天再來！',
      };
    }
    return {
      ok: true,
      coinsGranted: DAILY_REWARD_COINS,
      profile: this.commit({
        ...this.profile,
        coins: this.profile.coins + DAILY_REWARD_COINS,
        lastDailyClaimDate: dateKey,
      }),
      message: `已領取每日金幣 +${DAILY_REWARD_COINS}`,
    };
  }

  public claimStarterMilestone(milestoneId: string): {
    ok: boolean;
    coinsGranted: number;
    profile: PlayerProfile;
  } {
    if (this.profile.claimedMilestones.includes(milestoneId)) {
      return { ok: false, coinsGranted: 0, profile: this.profile };
    }
    const spec = STARTER_MILESTONES.find((m) => m.id === milestoneId);
    if (!spec) {
      return { ok: false, coinsGranted: 0, profile: this.profile };
    }
    return {
      ok: true,
      coinsGranted: spec.coins,
      profile: this.commit({
        ...this.profile,
        coins: this.profile.coins + spec.coins,
        claimedMilestones: [...this.profile.claimedMilestones, milestoneId],
      }),
    };
  }

  public async purchaseStoreProduct(productId: StoreProductId): Promise<{
    ok: boolean;
    profile: PlayerProfile;
    message: string;
  }> {
    const res = await this.store.purchase(productId);
    if (!res.ok) {
      return { ok: false, profile: this.profile, message: res.message };
    }
    const spec = STORE_PRODUCTS.find((p) => p.id === productId);
    const nextSkus = Array.from(new Set([...this.profile.purchasedSkus, productId]));
    let nextWeapons = [...this.profile.unlockedWeapons];
    let nextRackets = [...this.profile.unlockedRackets];
    let removeAds = this.profile.removeAdsForever;

    if (spec?.kind === 'WEAPON' && spec.weaponId) {
      nextWeapons = Array.from(new Set([...nextWeapons, spec.weaponId]));
    } else if (spec?.kind === 'NO_ADS') {
      removeAds = true;
    } else if (spec?.kind === 'BUNDLE') {
      nextWeapons = Array.from(ARCADE_WEAPON_ORDER);
      nextRackets = Array.from(RACKET_MODEL_ORDER);
      removeAds = true;
    }

    return {
      ok: true,
      profile: this.commit({
        ...this.profile,
        purchasedSkus: nextSkus,
        unlockedWeapons: nextWeapons,
        unlockedRackets: nextRackets,
        removeAdsForever: removeAds,
      }),
      message: res.message,
    };
  }

  public async grantWeaponTrialViaAd(
    weaponId: ArcadeWeaponId,
    onTick?: (secondsLeft: number) => void,
  ): Promise<{ ok: boolean; profile: PlayerProfile; message: string }> {
    const spec = ARCADE_WEAPON_CATALOG[weaponId];
    if (spec.unlockKind !== 'IAP_OR_AD_TRIAL') {
      return { ok: false, profile: this.profile, message: '此武器無需廣告試用' };
    }
    const adRes = await this.ads.showRewardedAd(`trial_${weaponId}`, {
      removeAdsForever: this.profile.removeAdsForever,
      onTick,
    });
    if (!adRes.rewardGranted) {
      return { ok: false, profile: this.profile, message: adRes.message };
    }
    const prev = this.profile.weaponTrialCounts[weaponId] ?? 0;
    return {
      ok: true,
      profile: this.commit({
        ...this.profile,
        weaponTrialCounts: {
          ...this.profile.weaponTrialCounts,
          [weaponId]: prev + spec.adTrialMatches,
        },
        equippedArcadeWeaponId: weaponId,
        equippedUltimateId: spec.ultimateId,
      }),
      message: `已獲得「${spec.name}」試用 ${spec.adTrialMatches} 場！`,
    };
  }

  public settleMatch(input: MatchSettlementInput): MatchSettlementResult {
    const matchCoins = computeMatchCoinReward({
      won: input.won,
      difficulty: input.difficulty,
      rallyCount: input.rallyCount,
      pointsScored: input.humanScore,
    });

    let firstClearCoins = 0;
    const clearedTourStops = [...this.profile.clearedTourStops];
    if (input.won && input.tourStopId && !clearedTourStops.includes(input.tourStopId)) {
      const stop = WORLD_TOUR_STOPS.find((s) => s.id === input.tourStopId);
      if (stop) {
        firstClearCoins = stop.firstClearCoins;
        clearedTourStops.push(stop.id);
      }
    }

    let starCoins = 0;
    let starsEarned: 0 | 1 | 2 | 3 = 0;
    const careerStars = { ...this.profile.careerStars };
    if (input.careerStageId) {
      const stage = CAREER_STAGES.find((st) => st.id === input.careerStageId);
      if (stage) {
        starsEarned = computeCareerStars({
          won: input.won,
          stage,
          humanScore: input.humanScore,
          aiScore: input.aiScore,
        });
        const prevStars = careerStars[stage.id] ?? 0;
        if (starsEarned > prevStars) {
          for (let s = prevStars; s < starsEarned; s++) {
            const reward = stage.starCoins[s as 0 | 1 | 2];
            if (reward !== undefined) {
              starCoins += reward;
            }
          }
          careerStars[stage.id] = starsEarned as 1 | 2 | 3;
        }
      }
    }

    let unlockedWokFree = false;
    const unlockedWeapons = [...this.profile.unlockedWeapons];
    if (input.won && !unlockedWeapons.includes('WOK_IRON')) {
      unlockedWeapons.push('WOK_IRON');
      unlockedWokFree = true;
    }

    // Consume 1 trial match if player used an unowned trial weapon
    const weaponTrialCounts = { ...this.profile.weaponTrialCounts };
    let equippedArcadeWeaponId = this.profile.equippedArcadeWeaponId;
    if (
      input.usedTrialWeaponId &&
      !unlockedWeapons.includes(input.usedTrialWeaponId) &&
      (weaponTrialCounts[input.usedTrialWeaponId] ?? 0) > 0
    ) {
      const left = Math.max(0, (weaponTrialCounts[input.usedTrialWeaponId] ?? 0) - 1);
      weaponTrialCounts[input.usedTrialWeaponId] = left;
      if (left === 0 && equippedArcadeWeaponId === input.usedTrialWeaponId) {
        equippedArcadeWeaponId = null;
      }
    }

    // Auto-claim starter milestones on first match / first win
    const claimedMilestones = [...this.profile.claimedMilestones];
    let milestoneBonus = 0;
    const autoClaim = (id: string) => {
      if (!claimedMilestones.includes(id)) {
        const m = STARTER_MILESTONES.find((x) => x.id === id);
        if (m) {
          claimedMilestones.push(id);
          milestoneBonus += m.coins;
        }
      }
    };
    autoClaim('milestone_first_match');
    if (input.won) {
      autoClaim('milestone_first_win');
    }

    const totalCoinsEarned = matchCoins + firstClearCoins + starCoins + milestoneBonus;
    const next = this.commit({
      ...this.profile,
      coins: this.profile.coins + totalCoinsEarned,
      hasWonFirstMatch: this.profile.hasWonFirstMatch || input.won,
      totalMatchesPlayed: this.profile.totalMatchesPlayed + 1,
      totalWins: this.profile.totalWins + (input.won ? 1 : 0),
      unlockedWeapons,
      weaponTrialCounts,
      equippedArcadeWeaponId,
      clearedTourStops,
      careerStars,
      claimedMilestones,
    });

    return {
      profile: next,
      matchCoins,
      firstClearCoins,
      starCoins,
      starsEarned,
      unlockedWokFree,
      totalCoinsEarned,
    };
  }

  public applyRedeemAction(action: RedeemActionId): { profile: PlayerProfile; message: string } {
    switch (action) {
      case 'GRANT_COINS_500K':
        return {
          profile: this.commit({
            ...this.profile,
            coins: this.profile.coins + 500_000,
            redeemedActions: Array.from(new Set([...this.profile.redeemedActions, action])),
          }),
          message: '兌換成功：+500,000 金幣已入帳！',
        };
      case 'UNLOCK_ALL_REAL_RACKETS':
        return {
          profile: this.commit({
            ...this.profile,
            unlockedRackets: Array.from(RACKET_MODEL_ORDER),
            redeemedActions: Array.from(new Set([...this.profile.redeemedActions, action])),
          }),
          message: '兌換成功：已解鎖全部真實工藝球拍！',
        };
      case 'UNLOCK_ALL_ARCADE_ARSENAL':
        return {
          profile: this.commit({
            ...this.profile,
            unlockedWeapons: Array.from(ARCADE_WEAPON_ORDER),
            redeemedActions: Array.from(new Set([...this.profile.redeemedActions, action])),
          }),
          message: '兌換成功：已解鎖全部娛樂武器與大招！',
        };
      case 'UNLOCK_FULL_ACCESS_AND_LAB':
        return {
          profile: this.commit({
            ...this.profile,
            unlockedRackets: Array.from(RACKET_MODEL_ORDER),
            unlockedWeapons: Array.from(ARCADE_WEAPON_ORDER),
            removeAdsForever: true,
            labUnlocked: true,
            redeemedActions: Array.from(new Set([...this.profile.redeemedActions, action])),
          }),
          message: '兌換成功：已開啟完整授權與物理實驗室！',
        };
      case 'RESET_PROFILE': {
        const fresh = this.repo.reset();
        this.profile = fresh;
        return {
          profile: fresh,
          message: '已重置本機進度為初始狀態。',
        };
      }
    }
  }
}
