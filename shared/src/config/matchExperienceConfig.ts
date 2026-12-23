import type { CameraMode } from './racketCatalog.js';

export type GamePlayMode = 'REALISTIC' | 'ARCADE';

export type ArenaThemeId =
  | 'THEATER_REALISTIC'
  | 'PRO_TOUR_ARCADE'
  | 'COMMUNITY_WOOD'
  | 'TAIPEI_OCEAN'
  | 'JAKARTA_EMBER'
  | 'TOKYO_ZEN'
  | 'ALL_ENGLAND_THEATER'
  | 'FINALS_GOLD';

export interface MatchExperienceConfig {
  matchMode: GamePlayMode;
  label: string;
  shortLabel: string;
  rimLightEnabled: boolean;
  trailEnabled: boolean;
  impactVfxEnabled: boolean;
  hitStopEnabled: boolean;
  cameraShakeEnabled: boolean;
  smashBannerEnabled: boolean;
  groundWireframeEnabled: boolean;
  ultimateEnabled: boolean;
  specialWeaponsEnabled: boolean;
  crowdWaveEnabled: boolean;
  volumetricLightsEnabled: boolean;
  cameraFlashesEnabled: boolean;
  defaultCameraMode: CameraMode;
  defaultShuttleScale: number;
  fpvMaxPitchDeg: number;
  acousticMode: GamePlayMode;
  defaultArenaTheme: ArenaThemeId;
}

export const MATCH_EXPERIENCE_CONFIGS: Record<GamePlayMode, MatchExperienceConfig> = {
  REALISTIC: {
    matchMode: 'REALISTIC',
    label: '劇院寫實競技',
    shortLabel: 'PRO 寫實',
    rimLightEnabled: false,
    trailEnabled: false,
    impactVfxEnabled: false,
    hitStopEnabled: false,
    cameraShakeEnabled: false,
    smashBannerEnabled: false,
    groundWireframeEnabled: false,
    ultimateEnabled: false,
    specialWeaponsEnabled: false,
    crowdWaveEnabled: false,
    volumetricLightsEnabled: false,
    cameraFlashesEnabled: false,
    defaultCameraMode: 'first_person',
    defaultShuttleScale: 1.15,
    fpvMaxPitchDeg: 20,
    acousticMode: 'REALISTIC',
    defaultArenaTheme: 'THEATER_REALISTIC',
  },
  ARCADE: {
    matchMode: 'ARCADE',
    label: '娛樂大招派對',
    shortLabel: 'ARCADE 大招',
    rimLightEnabled: true,
    trailEnabled: true,
    impactVfxEnabled: true,
    hitStopEnabled: true,
    cameraShakeEnabled: true,
    smashBannerEnabled: true,
    groundWireframeEnabled: true,
    ultimateEnabled: true,
    specialWeaponsEnabled: true,
    crowdWaveEnabled: true,
    volumetricLightsEnabled: true,
    cameraFlashesEnabled: true,
    defaultCameraMode: 'chase',
    defaultShuttleScale: 1.5,
    fpvMaxPitchDeg: 20,
    acousticMode: 'ARCADE',
    defaultArenaTheme: 'PRO_TOUR_ARCADE',
  },
};

export function getMatchExperienceConfig(mode: GamePlayMode): MatchExperienceConfig {
  return mode === 'REALISTIC'
    ? MATCH_EXPERIENCE_CONFIGS.REALISTIC
    : MATCH_EXPERIENCE_CONFIGS.ARCADE;
}

export function isTheaterTheme(themeId: ArenaThemeId): boolean {
  return (
    themeId === 'THEATER_REALISTIC' ||
    themeId === 'ALL_ENGLAND_THEATER' ||
    themeId === 'FINALS_GOLD'
  );
}
