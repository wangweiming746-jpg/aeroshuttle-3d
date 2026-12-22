export type ArcadeWeaponId =
  | 'WOK_IRON'
  | 'BANANA_FAN'
  | 'PLASMA_SABER'
  | 'FLAME_DRAGON'
  | 'CHRONO_SCEPTER';

export type ArcadeUltimateId =
  | 'METEOR_SMASH'
  | 'PHANTOM_DROP'
  | 'TIME_FREEZE'
  | 'MIRAGE_SHUTTLE'
  | 'GALE_SHIFT';

export type WeaponUnlockKind = 'FIRST_WIN_FREE' | 'COINS' | 'IAP_OR_AD_TRIAL';

export interface ArcadeUltimateSpec {
  id: ArcadeUltimateId;
  name: string;
  shortLabel: string;
  icon: string;
  durationSec: number;
  accentHex: string;
  accentColor: number;
  description: string;
}

export interface ArcadeWeaponSpec {
  id: ArcadeWeaponId;
  name: string;
  displayLabel: string;
  ultimateId: ArcadeUltimateId;
  unlockKind: WeaponUnlockKind;
  priceCoins: number;
  priceTwd: number;
  sku: string | null;
  adTrialMatches: number;
  accentHex: string;
  primaryColor: number;
  secondaryColor: number;
  description: string;
}

export const ARCADE_ULTIMATE_ORDER: readonly ArcadeUltimateId[] = [
  'METEOR_SMASH',
  'PHANTOM_DROP',
  'TIME_FREEZE',
  'MIRAGE_SHUTTLE',
  'GALE_SHIFT',
];

export const ARCADE_ULTIMATE_CATALOG: Record<ArcadeUltimateId, ArcadeUltimateSpec> = {
  METEOR_SMASH: {
    id: 'METEOR_SMASH',
    name: '隕石爆殺',
    shortLabel: '隕石殺',
    icon: '🔥',
    durationSec: 1.6,
    accentHex: '#f97316',
    accentColor: 0xf97316,
    description: '重砲下壓加速，拖曳烈焰軌跡轟向對手場地。',
  },
  PHANTOM_DROP: {
    id: 'PHANTOM_DROP',
    name: '龍捲風煞車球',
    shortLabel: '急墜球',
    icon: '🌪',
    durationSec: 2.2,
    accentHex: '#22c55e',
    accentColor: 0x22c55e,
    description: '過網瞬間氣動急煞，垂直急墜貼網死角。',
  },
  TIME_FREEZE: {
    id: 'TIME_FREEZE',
    name: '絕對零度',
    shortLabel: '時停',
    icon: '❄',
    durationSec: 3.0,
    accentHex: '#38bdf8',
    accentColor: 0x38bdf8,
    description: '凍結對手與羽球速度至 0.45x，持續 3.0 秒。',
  },
  MIRAGE_SHUTTLE: {
    id: 'MIRAGE_SHUTTLE',
    name: '分身幻影球',
    shortLabel: '分身球',
    icon: '✨',
    durationSec: 2.4,
    accentHex: '#a855f7',
    accentColor: 0xa855f7,
    description: '1 顆真球分裂出 2–3 顆幻影分身，干擾對手判斷。',
  },
  GALE_SHIFT: {
    id: 'GALE_SHIFT',
    name: '颶風逆轉場',
    shortLabel: '逆風陣',
    icon: '🌀',
    durationSec: 4.0,
    accentHex: '#14b8a6',
    accentColor: 0x14b8a6,
    description: '召喚 4.5 m/s 強勁逆風吹向對手半場。',
  },
};

export const ARCADE_WEAPON_ORDER: readonly ArcadeWeaponId[] = [
  'WOK_IRON',
  'BANANA_FAN',
  'PLASMA_SABER',
  'FLAME_DRAGON',
  'CHRONO_SCEPTER',
];

export const ARCADE_WEAPON_CATALOG: Record<ArcadeWeaponId, ArcadeWeaponSpec> = {
  WOK_IRON: {
    id: 'WOK_IRON',
    name: '黑鐵炒鍋',
    displayLabel: '鐵炒鍋',
    ultimateId: 'PHANTOM_DROP',
    unlockKind: 'FIRST_WIN_FREE',
    priceCoins: 0,
    priceTwd: 0,
    sku: null,
    adTrialMatches: 0,
    accentHex: '#f59e0b',
    primaryColor: 0x1f2937,
    secondaryColor: 0x92400e,
    description: '首勝免費解鎖！招牌技能「龍捲風煞車球」，過網急墜讓對手措手不及。',
  },
  BANANA_FAN: {
    id: 'BANANA_FAN',
    name: '芭蕉扇',
    displayLabel: '芭蕉扇',
    ultimateId: 'GALE_SHIFT',
    unlockKind: 'COINS',
    priceCoins: 60000,
    priceTwd: 0,
    sku: null,
    adTrialMatches: 0,
    accentHex: '#10b981',
    primaryColor: 0x15803d,
    secondaryColor: 0x4ade80,
    description: '60,000 金幣解鎖！揮扇召喚 4.5 m/s 颶風逆轉場。',
  },
  PLASMA_SABER: {
    id: 'PLASMA_SABER',
    name: '電漿光劍',
    displayLabel: '光劍',
    ultimateId: 'MIRAGE_SHUTTLE',
    unlockKind: 'IAP_OR_AD_TRIAL',
    priceCoins: 0,
    priceTwd: 70,
    sku: 'weapon_plasma_saber',
    adTrialMatches: 2,
    accentHex: '#22d3ee',
    primaryColor: 0x0ea5e9,
    secondaryColor: 0xa855f7,
    description: '高頻光刃劈出「分身幻影球」（1 真 2 假）。支援買斷或看廣告試用。',
  },
  FLAME_DRAGON: {
    id: 'FLAME_DRAGON',
    name: '炎龍戰拍',
    displayLabel: '炎龍拍',
    ultimateId: 'METEOR_SMASH',
    unlockKind: 'IAP_OR_AD_TRIAL',
    priceCoins: 0,
    priceTwd: 100,
    sku: 'weapon_flame_dragon',
    adTrialMatches: 2,
    accentHex: '#f97316',
    primaryColor: 0x991b1b,
    secondaryColor: 0xf97316,
    description: '赤炎龍翼拍框釋放「隕石爆殺」。支援買斷或看廣告試用。',
  },
  CHRONO_SCEPTER: {
    id: 'CHRONO_SCEPTER',
    name: '懷錶權杖',
    displayLabel: '懷錶權杖',
    ultimateId: 'TIME_FREEZE',
    unlockKind: 'IAP_OR_AD_TRIAL',
    priceCoins: 0,
    priceTwd: 100,
    sku: 'weapon_chrono_scepter',
    adTrialMatches: 2,
    accentHex: '#38bdf8',
    primaryColor: 0xd97706,
    secondaryColor: 0x38bdf8,
    description: '掌控時間流動的「絕對零度」（0.45x / 3.0 s）。支援買斷或看廣告試用。',
  },
};

export function getArcadeWeaponSpec(id?: string | null): ArcadeWeaponSpec | null {
  if (id && id in ARCADE_WEAPON_CATALOG) {
    return ARCADE_WEAPON_CATALOG[id as ArcadeWeaponId];
  }
  return null;
}

export function getArcadeUltimateSpec(id: ArcadeUltimateId): ArcadeUltimateSpec {
  return ARCADE_ULTIMATE_CATALOG[id];
}
