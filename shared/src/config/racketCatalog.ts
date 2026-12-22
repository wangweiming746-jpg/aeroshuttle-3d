export type RacketModelId =
  | 'starter_alloy'
  | 'vortex_box'
  | 'kinetic_aero'
  | 'aero_isometric';

export type RacketFrameProfile =
  | 'alloy_round'
  | 'box_frame'
  | 'aero_octagonal'
  | 'isometric_classic';

export type RacketBrand = 'TRAINER' | 'VORTEX' | 'KINETIC' | 'AERO';

export type RacketRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';

export type CameraMode = 'chase' | 'first_person' | 'broadcast' | 'side' | 'inspect';

export interface RacketPhysicsModifiers {
  /** Initial shuttle launch speed multiplier (clamped [0.82, 1.15]) */
  speedMult: number;
  /** Sweet-spot tolerance scale */
  sweetSpotScale: number;
  /** Stamina consumption multiplier (>1 heavier, <1 lighter) */
  staminaCostMult: number;
  /** Off-center aiming dispersion multiplier (>1 looser, <1 tighter) */
  offCenterDispersionMult: number;
}

export const NEUTRAL_RACKET_MODIFIERS: RacketPhysicsModifiers = {
  speedMult: 1.0,
  sweetSpotScale: 1.0,
  staminaCostMult: 1.0,
  offCenterDispersionMult: 1.0,
};

export interface RacketCatalogColors {
  framePrimary: number;
  frameSecondary: number;
  accent: number;
  shaft: number;
  cone: number;
  grip: number;
  stencil: string | null;
  buttCap: number;
  strings: string;
}

export interface RacketCatalogSpec {
  id: RacketModelId;
  brand: RacketBrand;
  name: string;
  displayLabel: string;
  styleLabel: string;
  frameProfile: RacketFrameProfile;
  frameTypeLabel: string;
  rarity: RacketRarity;
  defaultTensionLbs: number;
  balanceLabel: string;
  weightClass: string;
  hasCarbonWeave: boolean;
  hasExternalTJoint: boolean;
  stencilGlyph: null | 'V' | 'K' | 'A';
  gripType: 'pu' | 'towel';
  colors: RacketCatalogColors;
  physicsModifiers: RacketPhysicsModifiers;
  priceCoins: number;
  description: string;
}

export const DEFAULT_RACKET_MODEL_ID: RacketModelId = 'starter_alloy';

export const RACKET_MODEL_ORDER: readonly RacketModelId[] = [
  'starter_alloy',
  'aero_isometric',
  'kinetic_aero',
  'vortex_box',
];

export const RACKET_CATALOG: Record<RacketModelId, RacketCatalogSpec> = {
  starter_alloy: {
    id: 'starter_alloy',
    brand: 'TRAINER',
    name: 'TRAINER Alloy-100',
    displayLabel: '初始鋁框拍',
    styleLabel: '入門練習',
    frameProfile: 'alloy_round',
    frameTypeLabel: '鋁合金外接 T 頭框',
    rarity: 'COMMON',
    defaultTensionLbs: 24,
    balanceLabel: '均勻平衡',
    weightClass: 'U (95g)',
    hasCarbonWeave: false,
    hasExternalTJoint: true,
    stencilGlyph: null,
    gripType: 'pu',
    colors: {
      framePrimary: 0x64748b,
      frameSecondary: 0x475569,
      accent: 0x94a3b8,
      shaft: 0x334155,
      cone: 0x1e293b,
      grip: 0x111827,
      stencil: null,
      buttCap: 0x475569,
      strings: 'rgba(226, 232, 240, 0.72)',
    },
    physicsModifiers: {
      speedMult: 0.86,
      sweetSpotScale: 0.88,
      staminaCostMult: 1.15,
      offCenterDispersionMult: 1.18,
    },
    priceCoins: 0,
    description: '耐用加粗單色鋁合金拍框，配備外接式 T 頭與基礎黑色握把，適合新手熟悉擊球節奏。',
  },
  aero_isometric: {
    id: 'aero_isometric',
    brand: 'AERO',
    name: 'AERO Platinum Control',
    displayLabel: '等距控球拍',
    styleLabel: '平衡控球流',
    frameProfile: 'isometric_classic',
    frameTypeLabel: '經典等距框 (Isometric)',
    rarity: 'RARE',
    defaultTensionLbs: 26,
    balanceLabel: '平衡 295 mm',
    weightClass: '4U (84g)',
    hasCarbonWeave: true,
    hasExternalTJoint: false,
    stencilGlyph: 'A',
    gripType: 'pu',
    colors: {
      framePrimary: 0xe5e9f0,
      frameSecondary: 0x94a3b8,
      accent: 0xcab072,
      shaft: 0xcbd5e1,
      cone: 0x64748b,
      grip: 0xf8fafc,
      stencil: '#a88c4a',
      buttCap: 0xcab072,
      strings: 'rgba(248, 250, 252, 0.80)',
    },
    physicsModifiers: {
      speedMult: 1.01,
      sweetSpotScale: 1.06,
      staminaCostMult: 0.98,
      offCenterDispersionMult: 0.92,
    },
    priceCoins: 28000,
    description: '白金浮雕塗裝，標準圓潤等距截面提供均衡甜區面積與穩定落點控球手感。',
  },
  kinetic_aero: {
    id: 'kinetic_aero',
    brand: 'KINETIC',
    name: 'KINETIC Aurora Cyan',
    displayLabel: '破風速度拍',
    styleLabel: '破風速度流',
    frameProfile: 'aero_octagonal',
    frameTypeLabel: '八角破風細框 (Aero Frame)',
    rarity: 'EPIC',
    defaultTensionLbs: 27,
    balanceLabel: '頭輕 286 mm',
    weightClass: '4U (83g)',
    hasCarbonWeave: true,
    hasExternalTJoint: false,
    stencilGlyph: 'K',
    gripType: 'pu',
    colors: {
      framePrimary: 0x0b4a62,
      frameSecondary: 0x0ea5e9,
      accent: 0x22d3ee,
      shaft: 0x0c2d40,
      cone: 0x0891b2,
      grip: 0xe2f5fa,
      stencil: '#22d3ee',
      buttCap: 0x06b6d4,
      strings: 'rgba(232, 249, 255, 0.82)',
    },
    physicsModifiers: {
      speedMult: 1.04,
      sweetSpotScale: 1.04,
      staminaCostMult: 0.92,
      offCenterDispersionMult: 0.94,
    },
    priceCoins: 68000,
    description: '極光電青金屬塗裝，極薄斜切八角破風截面搭配低風阻流線錐蓋與極細高彈中桿，平抽連貫迅疾如電。',
  },
  vortex_box: {
    id: 'vortex_box',
    brand: 'VORTEX',
    name: 'VORTEX Obsidian Gold',
    displayLabel: '盒式重攻拍',
    styleLabel: '頭重進攻流',
    frameProfile: 'box_frame',
    frameTypeLabel: '盒式厚框 (Box Frame)',
    rarity: 'LEGENDARY',
    defaultTensionLbs: 28,
    balanceLabel: '頭重 308 mm',
    weightClass: '3U (88g)',
    hasCarbonWeave: true,
    hasExternalTJoint: false,
    stencilGlyph: 'V',
    gripType: 'towel',
    colors: {
      framePrimary: 0x141820,
      frameSecondary: 0x262d3a,
      accent: 0xd4a63a,
      shaft: 0x11161f,
      cone: 0x1e2430,
      grip: 0x181c22,
      stencil: '#e0b84c',
      buttCap: 0xc99a2e,
      strings: 'rgba(248, 250, 252, 0.80)',
    },
    physicsModifiers: {
      speedMult: 1.09,
      sweetSpotScale: 1.04,
      staminaCostMult: 0.98,
      offCenterDispersionMult: 0.92,
    },
    priceCoins: 120000,
    description: '消光黑金電鍍塗裝，方厚剛性盒式截面搭配立體內置 T 頭與硬朗拉絲中桿，釋放最大下壓爆發力。',
  },
};

export function getRacketSpec(id?: string | null): RacketCatalogSpec {
  if (id && id in RACKET_CATALOG) {
    return RACKET_CATALOG[id as RacketModelId];
  }
  return RACKET_CATALOG[DEFAULT_RACKET_MODEL_ID];
}

export function getRacketPhysicsModifiers(id?: string | null): RacketPhysicsModifiers {
  if (!id || !(id in RACKET_CATALOG)) {
    return NEUTRAL_RACKET_MODIFIERS;
  }
  return RACKET_CATALOG[id as RacketModelId].physicsModifiers;
}
