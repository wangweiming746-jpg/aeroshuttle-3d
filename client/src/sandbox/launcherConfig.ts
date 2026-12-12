import {
  Vec3Math,
  createShuttleState,
  type ShuttleState,
  type Vec3,
} from '@aeroshuttle/shared';

export type CameraMode = 'chase' | 'first_person' | 'broadcast' | 'side' | 'inspect';

export type TimeScale = 0.1 | 0.25 | 0.5 | 1;

export const TIME_SCALES: readonly TimeScale[] = [0.1, 0.25, 0.5, 1];

export interface LauncherParams {
  speed: number;
  elevationDeg: number;
  azimuthDeg: number;
  launchHeight: number;
  launchX: number;
  launchZ: number;
  spinRadPerSec: number;
  windX: number;
  windZ: number;
  flipStartReversed: boolean;
  enableSkirtCompression: boolean;
}

export interface ShotPreset {
  id: string;
  label: string;
  description: string;
  params: LauncherParams;
  recommendedTimeScale?: TimeScale;
  recommendedCamera?: CameraMode;
}

export const DEFAULT_LAUNCHER_PARAMS: LauncherParams = {
  speed: 65,
  elevationDeg: 45,
  azimuthDeg: 0,
  launchHeight: 2.1,
  launchX: 0,
  launchZ: -5.4,
  spinRadPerSec: 12,
  windX: 0,
  windZ: 0,
  flipStartReversed: true,
  enableSkirtCompression: false,
};

export const SHOT_PRESETS: readonly ShotPreset[] = [
  {
    id: 'high-clear',
    label: '高遠球 · 180°翻轉急墜',
    description: '65 m/s @ 45° 高遠長球，展示 ~20 ms 翻轉與末端近垂直急墜。',
    params: { ...DEFAULT_LAUNCHER_PARAMS },
    recommendedTimeScale: 0.25,
    recommendedCamera: 'side',
  },
  {
    id: 'jump-smash',
    label: '跳殺重扣',
    description: '98 m/s 高點強壓扣殺，觀察高速氣動減速與 2.85 m 俯衝角度。',
    params: {
      speed: 98,
      elevationDeg: -8,
      azimuthDeg: 4,
      launchHeight: 2.85,
      launchX: -0.3,
      launchZ: -3.6,
      spinRadPerSec: 8,
      windX: 0,
      windZ: 0,
      flipStartReversed: true,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.25,
    recommendedCamera: 'chase',
  },
  {
    id: 'net-cord-tumble',
    label: '網前擦網翻滾',
    description: '擦過網帶頂緣後減速翻滾過網（Net Cord Tumble），建議 0.1x 慢動作觀看。',
    params: {
      speed: 18,
      elevationDeg: 11.5,
      azimuthDeg: 0,
      launchHeight: 1.32,
      launchX: 0,
      launchZ: -1.2,
      spinRadPerSec: 45,
      windX: 0,
      windZ: 0,
      flipStartReversed: false,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.1,
    recommendedCamera: 'side',
  },
  {
    id: 'net-smash-100',
    label: '100 m/s 撞網反彈',
    description: '100 m/s 貼網平射，驗證 240 Hz CCD 防穿透與網面彈性反彈。',
    params: {
      speed: 100,
      elevationDeg: 0,
      azimuthDeg: 0,
      launchHeight: 1.15,
      launchX: 0,
      launchZ: -2.0,
      spinRadPerSec: 0,
      windX: 0,
      windZ: 0,
      flipStartReversed: false,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.1,
    recommendedCamera: 'side',
  },
  {
    id: 'cross-drop',
    label: '對角滑板吊球',
    description: '側向切擊旋轉吊對角前場，呈現明顯側旋減速與近網急墜。',
    params: {
      speed: 32,
      elevationDeg: 14,
      azimuthDeg: 16,
      launchHeight: 2.45,
      launchX: -1.2,
      launchZ: -4.8,
      spinRadPerSec: -42,
      windX: 0,
      windZ: 0,
      flipStartReversed: true,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.5,
    recommendedCamera: 'broadcast',
  },
  {
    id: 'extreme-high-clear',
    label: '超高遠球 · 11.5m 視野測試',
    description: '底線對底線 ~11.5 m 極限高遠球，測試追尾／轉播智慧攝影機防出框與垂直落點導引。',
    params: {
      speed: 92,
      elevationDeg: 62,
      azimuthDeg: 0,
      launchHeight: 1.9,
      launchX: 0,
      launchZ: -6.0,
      spinRadPerSec: 12,
      windX: 0,
      windZ: 0,
      flipStartReversed: true,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.5,
    recommendedCamera: 'chase',
  },
  {
    id: 'vertical-lob-test',
    label: '正頭頂高挑 · 12.5m 極限',
    description: '接近垂直高挑至 ~12.5 m，驗證 3 軸協同視錐約束（y_NDC <= 0.76, 腳底不遺失）。',
    params: {
      speed: 99,
      elevationDeg: 84,
      azimuthDeg: 0,
      launchHeight: 1.8,
      launchX: 0,
      launchZ: -3.5,
      spinRadPerSec: 6,
      windX: 0,
      windZ: 0,
      flipStartReversed: true,
      enableSkirtCompression: false,
    },
    recommendedTimeScale: 0.5,
    recommendedCamera: 'chase',
  },
];

export function computeLaunchDirection(elevationDeg: number, azimuthDeg: number): Vec3 {
  const elev = (elevationDeg * Math.PI) / 180;
  const azim = (azimuthDeg * Math.PI) / 180;
  const cosElev = Math.cos(elev);
  return Vec3Math.normalize({
    x: cosElev * Math.sin(azim),
    y: Math.sin(elev),
    z: cosElev * Math.cos(azim),
  });
}

export function createLaunchShuttleState(params: LauncherParams): ShuttleState {
  const dir = computeLaunchDirection(params.elevationDeg, params.azimuthDeg);
  const velocity = Vec3Math.scale(dir, params.speed);

  let noseAxis: Vec3;
  if (params.flipStartReversed) {
    // 170° off velocity vector: opposite direction tilted 10° upward in vertical plane
    const worldUp: Vec3 = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const sideAxis = Vec3Math.normalize(Vec3Math.cross(worldUp, dir));
    const orthoUp = Vec3Math.normalize(Vec3Math.cross(dir, sideAxis));
    const tiltRad = (10 * Math.PI) / 180;
    noseAxis = Vec3Math.normalize(
      Vec3Math.add(
        Vec3Math.scale(dir, -Math.cos(tiltRad)),
        Vec3Math.scale(orthoUp, Math.sin(tiltRad)),
      ),
    );
  } else {
    noseAxis = dir;
  }

  // Combine axial spin along noseAxis with slight pitch/slice component when spinning
  const axialSpin = Vec3Math.scale(noseAxis, params.spinRadPerSec);
  const slicePitch: Vec3 = {
    x: params.spinRadPerSec * 0.25,
    y: params.spinRadPerSec * 0.15,
    z: 0,
  };

  return createShuttleState({
    position: {
      x: params.launchX,
      y: params.launchHeight,
      z: params.launchZ,
    },
    velocity,
    noseAxis,
    angularVelocity: Vec3Math.add(axialSpin, slicePitch),
  });
}
