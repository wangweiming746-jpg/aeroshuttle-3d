import type { AiDifficulty } from './gameBalanceConfig.js';
import type { ArenaThemeId, GamePlayMode } from './matchExperienceConfig.js';

export interface WorldTourStopSpec {
  id: string;
  order: number;
  name: string;
  city: string;
  subtitle: string;
  targetPoints: number;
  bestOfGames: number;
  aiDifficulty: AiDifficulty;
  hawkEyeEnabled: boolean;
  windEnabled: boolean;
  windStrengthZ: number;
  playMode: GamePlayMode;
  arenaTheme: ArenaThemeId;
  firstClearCoins: number;
}

export interface CareerStageSpec {
  id: string;
  chapter: 1 | 2 | 3;
  stageIndex: number; // 1..15
  title: string;
  objective: string;
  targetPoints: number;
  bestOfGames: number;
  aiDifficulty: AiDifficulty;
  playMode: GamePlayMode;
  arenaTheme: ArenaThemeId;
  starThresholds: {
    oneStar: string;
    twoStars: string;
    threeStars: string;
  };
  starCoins: [number, number, number];
}

export interface StarterMilestoneSpec {
  id: string;
  label: string;
  coins: number;
}

export const WORLD_TOUR_STOPS: readonly WorldTourStopSpec[] = [
  {
    id: 'community_hall',
    order: 1,
    name: '社區球館',
    city: 'Local Club',
    subtitle: '7 分快戰 · 入門暖身站',
    targetPoints: 7,
    bestOfGames: 1,
    aiDifficulty: 'NOVICE',
    hawkEyeEnabled: false,
    windEnabled: false,
    windStrengthZ: 0,
    playMode: 'ARCADE',
    arenaTheme: 'COMMUNITY_WOOD',
    firstClearCoins: 3000,
  },
  {
    id: 'taipei_open',
    order: 2,
    name: '台北公開賽',
    city: 'Taipei',
    subtitle: '11 分制 · 海岸館微風',
    targetPoints: 11,
    bestOfGames: 1,
    aiDifficulty: 'INTERMEDIATE',
    hawkEyeEnabled: false,
    windEnabled: true,
    windStrengthZ: 1.1,
    playMode: 'ARCADE',
    arenaTheme: 'TAIPEI_OCEAN',
    firstClearCoins: 5000,
  },
  {
    id: 'jakarta_masters',
    order: 3,
    name: '雅加達大師賽',
    city: 'Jakarta',
    subtitle: '11 分制 · 魔鬼主場順逆風',
    targetPoints: 11,
    bestOfGames: 3,
    aiDifficulty: 'INTERMEDIATE',
    hawkEyeEnabled: false,
    windEnabled: true,
    windStrengthZ: 1.8,
    playMode: 'ARCADE',
    arenaTheme: 'JAKARTA_EMBER',
    firstClearCoins: 6000,
  },
  {
    id: 'tokyo_super',
    order: 4,
    name: '東京超級賽',
    city: 'Tokyo',
    subtitle: '15 分制 · 鷹眼啟用',
    targetPoints: 15,
    bestOfGames: 3,
    aiDifficulty: 'PRO',
    hawkEyeEnabled: true,
    windEnabled: true,
    windStrengthZ: 1.2,
    playMode: 'REALISTIC',
    arenaTheme: 'TOKYO_ZEN',
    firstClearCoins: 7500,
  },
  {
    id: 'all_england',
    order: 5,
    name: '全英公開賽',
    city: 'Birmingham',
    subtitle: '21 分制 · 劇院聚光＋鷹眼',
    targetPoints: 21,
    bestOfGames: 3,
    aiDifficulty: 'PRO',
    hawkEyeEnabled: true,
    windEnabled: true,
    windStrengthZ: 1.4,
    playMode: 'REALISTIC',
    arenaTheme: 'ALL_ENGLAND_THEATER',
    firstClearCoins: 9000,
  },
  {
    id: 'world_finals',
    order: 6,
    name: '年終總決賽',
    city: 'World Finals',
    subtitle: '21 分制 · 球王 AI 巔峰戰',
    targetPoints: 21,
    bestOfGames: 3,
    aiDifficulty: 'MASTER',
    hawkEyeEnabled: true,
    windEnabled: true,
    windStrengthZ: 1.6,
    playMode: 'REALISTIC',
    arenaTheme: 'FINALS_GOLD',
    firstClearCoins: 9500,
  },
];

const CHAPTER_1_TITLES = [
  '基本發球開局',
  '網前輕放節奏',
  '左右調動控場',
  '連續多拍耐心',
  '社團冠軍試煉',
] as const;

const CHAPTER_2_TITLES = [
  '高遠球壓底線',
  '逆風強攻突破',
  '跨步救球反擊',
  '快速平抽對峙',
  '公開賽四強戰',
] as const;

const CHAPTER_3_TITLES = [
  '劇院高壓首戰',
  '鷹眼關鍵挑戰',
  '拉吊突擊大師',
  '五局體能極限',
  '球王登頂試煉',
] as const;

export const CAREER_STAGES: readonly CareerStageSpec[] = [
  ...CHAPTER_1_TITLES.map((title, i): CareerStageSpec => ({
    id: `career_c1_s${i + 1}`,
    chapter: 1,
    stageIndex: i + 1,
    title,
    objective: i === 4 ? '擊敗社團種子選手' : '贏得單局試煉',
    targetPoints: 7,
    bestOfGames: 1,
    aiDifficulty: i < 3 ? 'NOVICE' : 'INTERMEDIATE',
    playMode: 'ARCADE',
    arenaTheme: 'COMMUNITY_WOOD',
    starThresholds: { oneStar: '贏得比賽', twoStars: '失分 ≤ 4', threeStars: '失分 ≤ 2' },
    starCoins: [2000, 2000, 3000], // 7,000 * 5 = 35,000
  })),
  ...CHAPTER_2_TITLES.map((title, i): CareerStageSpec => ({
    id: `career_c2_s${i + 1}`,
    chapter: 2,
    stageIndex: i + 6,
    title,
    objective: '掌握風場與進攻節奏',
    targetPoints: 11,
    bestOfGames: 1,
    aiDifficulty: i < 3 ? 'INTERMEDIATE' : 'PRO',
    playMode: i % 2 === 0 ? 'ARCADE' : 'REALISTIC',
    arenaTheme: i < 3 ? 'TAIPEI_OCEAN' : 'JAKARTA_EMBER',
    starThresholds: { oneStar: '贏得比賽', twoStars: '失分 ≤ 6', threeStars: '失分 ≤ 3' },
    starCoins: [3000, 3500, 4500], // 11,000 * 5 = 55,000
  })),
  ...CHAPTER_3_TITLES.map((title, i): CareerStageSpec => ({
    id: `career_c3_s${i + 1}`,
    chapter: 3,
    stageIndex: i + 11,
    title,
    objective: i === 4 ? '全英劇院登頂球王' : '頂級賽事寫實對決',
    targetPoints: i < 2 ? 15 : 21,
    bestOfGames: 1,
    aiDifficulty: i < 2 ? 'PRO' : 'MASTER',
    playMode: 'REALISTIC',
    arenaTheme: i < 2 ? 'TOKYO_ZEN' : i < 4 ? 'ALL_ENGLAND_THEATER' : 'FINALS_GOLD',
    starThresholds: { oneStar: '贏得比賽', twoStars: '領先 ≥ 4 分', threeStars: '領先 ≥ 8 分' },
    starCoins: [4000, 5000, 6000], // 15,000 * 5 = 75,000
  })),
];

export const CAREER_CHAPTER_LABELS: Record<1 | 2 | 3, string> = {
  1: '第一章 · 啟程球館',
  2: '第二章 · 亞洲公開',
  3: '第三章 · 劇院巔峰',
};

export const STARTER_MILESTONES: readonly StarterMilestoneSpec[] = [
  { id: 'milestone_first_visit', label: '造訪球拍架工坊', coins: 6000 },
  { id: 'milestone_first_match', label: '完成首場單機對戰', coins: 10000 },
  { id: 'milestone_first_win', label: '奪得首場單機勝利', coins: 14000 },
];

export const NEW_PLAYER_ECONOMY = {
  initialCoins: 5000,
  starterMilestonesCoins: 30000,
  total: 35000,
} as const;

export const DAILY_REWARD_COINS = 600;

export function computeWorldTourFirstClearPool(): number {
  return WORLD_TOUR_STOPS.reduce((sum, s) => sum + s.firstClearCoins, 0);
}

export function computeCareerFullStarPool(): number {
  return CAREER_STAGES.reduce(
    (sum, st) => sum + st.starCoins[0] + st.starCoins[1] + st.starCoins[2],
    0,
  );
}

export function computeEarlyCoinPoolTotal(): number {
  return (
    NEW_PLAYER_ECONOMY.total +
    computeCareerFullStarPool() +
    computeWorldTourFirstClearPool()
  );
}

export function computeCareerStars(params: {
  won: boolean;
  stage: CareerStageSpec;
  humanScore: number;
  aiScore: number;
}): 0 | 1 | 2 | 3 {
  if (!params.won) return 0;
  const lead = params.humanScore - params.aiScore;
  if (params.stage.chapter === 1) {
    if (params.aiScore <= 2) return 3;
    if (params.aiScore <= 4) return 2;
    return 1;
  }
  if (params.stage.chapter === 2) {
    if (params.aiScore <= 3) return 3;
    if (params.aiScore <= 6) return 2;
    return 1;
  }
  if (lead >= 8) return 3;
  if (lead >= 4) return 2;
  return 1;
}

export function computeMatchCoinReward(params: {
  won: boolean;
  difficulty: AiDifficulty;
  rallyCount?: number;
  pointsScored?: number;
}): number {
  const diffBase =
    params.difficulty === 'MASTER'
      ? 220
      : params.difficulty === 'PRO'
        ? 160
        : params.difficulty === 'INTERMEDIATE'
          ? 110
          : 70;
  const resultBase = params.won ? 240 : 120;
  const rallyBonus = Math.min(120, Math.floor((params.rallyCount ?? 0) * 6));
  const scoreBonus = Math.min(120, Math.floor((params.pointsScored ?? 0) * 5));
  const total = resultBase + diffBase + rallyBonus + scoreBonus;
  return Math.max(200, Math.min(700, Math.round(total)));
}
