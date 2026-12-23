import {
  BWF_COURT,
  BWF_RULES,
  BWF_SHUTTLE,
  getCourtLines,
  isTheaterTheme,
  type ArenaThemeId,
  type MatchMode,
  type Vec3,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { computeLaunchDirection, type LauncherParams } from '../sandbox/launcherConfig.js';
import { computeParabolicNetMeshData, type NetSurfaceGeometryData } from './netGeometry.js';

export function computeFirstPersonNetOpacity(
  cameraDistToNetM: number,
  isFirstPerson: boolean,
): number {
  if (!isFirstPerson || cameraDistToNetM >= 2.5) {
    return 0.78;
  }
  if (cameraDistToNetM <= 1.15) {
    return 0.16;
  }
  // M8.1: Smoothly fade white net mesh down to 0.16 when < 2.3 m (top white tape stays opaque)
  if (cameraDistToNetM < 2.3) {
    const t = (cameraDistToNetM - 1.15) / (2.3 - 1.15);
    return 0.16 + t * (0.34 - 0.16);
  }
  const t = (cameraDistToNetM - 2.3) / (2.5 - 2.3);
  return 0.34 + t * (0.78 - 0.34);
}

export interface ArenaQualityOptions {
  volumetricLightsEnabled?: boolean;
  cameraFlashesEnabled?: boolean;
}

export interface ArenaObjects {
  root: THREE.Group;
  keyLight: THREE.DirectionalLight;
  setLandingMarker: (x: number, z: number, inBounds: boolean) => void;
  clearLandingMarker: () => void;
  setServiceBoxHighlight: (
    spec: { targetSide: 1 | -1; serviceCourt: 'left' | 'right'; matchMode: MatchMode } | null,
  ) => void;
  updateLauncherRig: (params: LauncherParams) => void;
  setLauncherVisible: (visible: boolean) => void;
  setNetMeshOpacity: (opacity: number) => void;
  getNetMeshOpacity: () => number;
  updateAtmosphere: (deltaSec: number, windVec?: Vec3) => void;
  triggerCrowdWave: () => void;
  getSpectatorCount: () => number;
  getCrowdWaveState: () => { active: boolean; elapsedSec: number; durationSec: number };
  getWindBannerState: () => { count: number; swayAngleRad: number; windDirectionSign: number };
  setAdBoardMessages: (messages: string[], clubBadge?: string) => void;
  applyTheme: (themeId: ArenaThemeId) => void;
  getActiveTheme: () => ArenaThemeId;
  setCrowdWaveAllowed: (allowed: boolean) => void;
  getDrawCallEstimate: () => number;
  applyQualityPreset: (
    anisotropy: number,
    shadowRadius: number,
    maxAnisotropy?: number,
    opts?: ArenaQualityOptions,
  ) => void;
  dispose: () => void;
}

function buildBufferGeometry(data: NetSurfaceGeometryData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function createNetGridTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(20, 24, 28, 0.92)';
  ctx.lineWidth = 2.4;

  const cols = 32;
  const rows = 8;
  const stepX = canvas.width / cols;
  const stepY = canvas.height / rows;

  for (let i = 0; i <= cols; i++) {
    const x = i * stepX;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = j * stepY;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCourtMatTexture(baseHex: string, repeatX: number, repeatY: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle deterministic PVC anti-slip pebble micro-grain
  let seed = 419283;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 6000; i++) {
    const x = nextRand() * 512;
    const y = nextRand() * 512;
    const bright = nextRand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(255, 255, 255, 0.032)' : 'rgba(6, 20, 14, 0.045)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle longitudinal roll-mat seam line typical of BWF synthetic mats
  ctx.fillStyle = 'rgba(8, 28, 19, 0.08)';
  ctx.fillRect(255, 0, 2, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMapleWoodTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  ctx.fillStyle = '#b47d46';
  ctx.fillRect(0, 0, 512, 512);

  const plankRows = 16;
  const plankH = 512 / plankRows;
  const tones = ['#c18952', '#b07741', '#c9935c', '#a9703a', '#ba824b'];

  for (let r = 0; r < plankRows; r++) {
    const y = r * plankH;
    const offset = ((r * 37) % 3) * 78;
    for (let c = -1; c < 4; c++) {
      const x = c * 170 + offset;
      ctx.fillStyle = tones[(r * 3 + Math.abs(c)) % tones.length];
      ctx.fillRect(x, y, 168.5, plankH - 1.2);
      // Natural wood fiber grain lines
      ctx.fillStyle = 'rgba(84, 50, 18, 0.12)';
      ctx.fillRect(x + 6, y + plankH * 0.28, 152, 1.5);
      ctx.fillRect(x + 18, y + plankH * 0.56, 134, 1.2);
      ctx.fillRect(x + 10, y + plankH * 0.80, 140, 1.0);
      // Vertical plank end-butt joint
      ctx.fillStyle = 'rgba(62, 36, 14, 0.26)';
      ctx.fillRect(x + 168, y, 1.5, plankH);
    }
    ctx.fillStyle = 'rgba(62, 36, 14, 0.30)';
    ctx.fillRect(0, y + plankH - 1.2, 512, 1.2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 7);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAcousticWallTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  ctx.fillStyle = '#182438';
  ctx.fillRect(0, 0, 256, 256);
  // Subtle recessed architectural acoustic wall slats
  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = x % 32 === 0 ? 'rgba(255, 255, 255, 0.032)' : 'rgba(6, 12, 24, 0.24)';
    ctx.fillRect(x, 0, 6, 256);
  }
  ctx.fillStyle = 'rgba(10, 16, 28, 0.3)';
  ctx.fillRect(0, 128, 256, 3);
  // Subdued architectural slate band
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 198, 256, 5);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.fillRect(0, 207, 256, 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(12, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTournamentBannerTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 160, 512);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 160, 26);
  ctx.fillRect(0, 486, 160, 26);
  ctx.fillRect(14, 42, 6, 428);
  ctx.fillRect(140, 42, 6, 428);

  ctx.save();
  ctx.translate(80, 256);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 30px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 0, -10);
  ctx.fillStyle = accentHex;
  ctx.font = 'bold 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(subtitle, 0, 22);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAeroPostBadgeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle top/bottom border lines
  ctx.fillStyle = '#93c5fd';
  ctx.fillRect(0, 0, canvas.width, 4);
  ctx.fillRect(0, canvas.height - 4, canvas.width, 4);

  // Original geometric double-chevron mark (zero real commercial trademarks)
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(30, 62);
  ctx.lineTo(50, 34);
  ctx.lineTo(70, 62);
  ctx.stroke();
  ctx.strokeStyle = '#bfdbfe';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(46, 62);
  ctx.lineTo(66, 34);
  ctx.lineTo(86, 62);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 42px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('AERO', 102, 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawElectronicAdBoard(
  canvas: HTMLCanvasElement,
  messages: string[],
  clubBadge?: string,
  theaterDarkBlue = false,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (theaterDarkBlue) {
    ctx.fillStyle = '#0b1b3d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(0, 0, canvas.width, 7);
    ctx.fillRect(0, canvas.height - 7, canvas.width, 7);
    ctx.fillStyle = 'rgba(147, 197, 253, 0.25)';
    ctx.fillRect(0, 7, canvas.width, 2);
  } else {
    ctx.fillStyle = '#0c1628';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Subtle LED horizontal scanline glow
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(0, 0, canvas.width, 6);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(0, canvas.height - 6, canvas.width, 6);
  }

  const items = messages.length > 0 ? messages : ['AEROSHUTTLE OPEN', 'PRO TOUR - 240Hz'];
  const slotW = canvas.width / items.length;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < items.length; i++) {
    const cx = slotW * i + slotW * 0.5;
    if (clubBadge && i === 0) {
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(clubBadge, cx - slotW * 0.3, canvas.height * 0.5);
    }
    ctx.fillStyle = theaterDarkBlue
      ? i % 2 === 0
        ? '#f8fafc'
        : '#bfdbfe'
      : i % 2 === 0
        ? '#f8fafc'
        : '#38bdf8';
    ctx.font = 'bold 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(items[i], cx, canvas.height * 0.52);
  }
}

function buildContouredStadiumSeatGeometry(): THREE.BufferGeometry {
  // Single contoured seat pan + tilted backrest extruded laterally (remains 1 InstancedMesh draw call)
  const sideShape = new THREE.Shape();
  sideShape.moveTo(-0.2, 0.0);
  sideShape.lineTo(0.2, 0.0);
  sideShape.lineTo(0.21, 0.065);
  sideShape.lineTo(-0.12, 0.075);
  sideShape.lineTo(-0.17, 0.39);
  sideShape.lineTo(-0.23, 0.38);
  sideShape.closePath();

  const geo = new THREE.ExtrudeGeometry(sideShape, {
    depth: 0.44,
    bevelEnabled: false,
    curveSegments: 4,
  });
  // Center laterally along X and align front to +Z
  geo.rotateY(Math.PI / 2);
  geo.translate(-0.22, -0.04, 0);
  geo.computeVertexNormals();
  return geo;
}

export function buildBwfArena(
  scene: THREE.Scene,
  renderer?: THREE.WebGLRenderer,
): ArenaObjects {
  const root = new THREE.Group();
  root.name = 'bwf_indoor_arena_root';
  const disposables: Array<{ dispose: () => void }> = [];
  const anisotropicTextures: THREE.Texture[] = [];

  // 0. Bright Pro-Tour Open atmosphere background + subtle indoor haze + RoomEnvironment IBL
  const arenaBgColor = 0x162033;
  scene.background = new THREE.Color(arenaBgColor);
  scene.fog = new THREE.FogExp2(arenaBgColor, 0.0075);

  if (renderer) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      const envRt = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRt.texture;
      (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = 0.85;
      envScene.dispose();
      pmrem.dispose();
      disposables.push(envRt);
    } catch {
      // Ignore in mocked/headless environments without full WebGL extensions
    }
  }

  // 1. Bright Broadcast Pro-Tour Three-Point Indoor Lighting
  const hemi = new THREE.HemisphereLight(0xf3f7ff, 0x364a42, 1.08);
  root.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.68);
  keyLight.position.set(5.2, 11.4, 4.4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1.5;
  keyLight.shadow.camera.far = 30;
  keyLight.shadow.camera.left = -8.5;
  keyLight.shadow.camera.right = 8.5;
  keyLight.shadow.camera.top = 9.5;
  keyLight.shadow.camera.bottom = -9.5;
  keyLight.shadow.bias = -0.00035;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.radius = 2.8;
  root.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xdcebff, 0.72);
  rimLight.position.set(-6.5, 9.8, -5.5);
  root.add(rimLight);

  // Theater vertical overhead spotlight (activated only in REALISTIC / theater themes)
  const theaterSpotLight = new THREE.SpotLight(0xfffef8, 0, 26, Math.PI * 0.34, 0.55, 1.0);
  theaterSpotLight.name = 'arena_theater_spotlight';
  theaterSpotLight.position.set(0, 11.1, 0);
  theaterSpotLight.target.position.set(0, 0, 0);
  root.add(theaterSpotLight);
  root.add(theaterSpotLight.target);

  // 2. Hardwood Maple Subfloor (36 m x 26 m) + BWF Pro PVC Green Mat (15.4 m x 8.1 m)
  const mapleTex = createMapleWoodTexture();
  if (mapleTex) {
    disposables.push(mapleTex);
    anisotropicTextures.push(mapleTex);
  }

  const mapleFloorGeo = new THREE.PlaneGeometry(36, 26);
  const mapleFloorMat = new THREE.MeshStandardMaterial({
    color: mapleTex ? 0xffffff : 0xb47d46,
    roughness: 0.36,
    metalness: 0.04,
    ...(mapleTex ? { map: mapleTex } : {}),
  });
  const mapleFloor = new THREE.Mesh(mapleFloorGeo, mapleFloorMat);
  mapleFloor.name = 'arena_maple_floor';
  mapleFloor.rotation.x = -Math.PI / 2;
  mapleFloor.position.y = -0.004;
  mapleFloor.receiveShadow = true;
  root.add(mapleFloor);
  disposables.push(mapleFloorGeo, mapleFloorMat);

  // Standard tournament mat surround (15.4 m x 8.1 m)
  const matW = BWF_COURT.DOUBLES_WIDTH + 2.0;
  const matL = BWF_COURT.COURT_LENGTH + 2.0;
  const apronTex = createCourtMatTexture('#145c42', 4, 7);
  if (apronTex) {
    disposables.push(apronTex);
    anisotropicTextures.push(apronTex);
  }
  const apronGeo = new THREE.PlaneGeometry(matW, matL);
  const apronMat = new THREE.MeshStandardMaterial({
    color: apronTex ? 0xffffff : 0x145c42,
    roughness: 0.68,
    metalness: 0.02,
    ...(apronTex ? { map: apronTex } : {}),
  });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.name = 'arena_court_mat_surround';
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.002;
  apron.receiveShadow = true;
  root.add(apron);
  disposables.push(apronGeo, apronMat);

  const courtTex = createCourtMatTexture('#197352', 3, 6);
  if (courtTex) {
    disposables.push(courtTex);
    anisotropicTextures.push(courtTex);
  }
  const courtGeo = new THREE.PlaneGeometry(BWF_COURT.DOUBLES_WIDTH, BWF_COURT.COURT_LENGTH);
  const courtMat = new THREE.MeshStandardMaterial({
    color: courtTex ? 0xffffff : 0x197352,
    roughness: 0.64,
    metalness: 0.03,
    ...(courtTex ? { map: courtTex } : {}),
  });
  const courtMesh = new THREE.Mesh(courtGeo, courtMat);
  courtMesh.name = 'arena_bwf_playing_court';
  courtMesh.rotation.x = -Math.PI / 2;
  courtMesh.position.y = 0;
  courtMesh.receiveShadow = true;
  root.add(courtMesh);
  disposables.push(courtGeo, courtMat);

  // 3. Exact 40 mm BWF white lines generated directly from shared getCourtLines()
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.62,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(lineMat);

  for (const rect of getCourtLines()) {
    const w = rect.maxX - rect.minX;
    const d = rect.maxZ - rect.minZ;
    const cx = (rect.minX + rect.maxX) * 0.5;
    const cz = (rect.minZ + rect.maxZ) * 0.5;
    const lineGeo = new THREE.PlaneGeometry(w, d);
    const lineMesh = new THREE.Mesh(lineGeo, lineMat);
    lineMesh.rotation.x = -Math.PI / 2;
    lineMesh.position.set(cx, 0.002, cz);
    lineMesh.receiveShadow = true;
    lineMesh.name = rect.id;
    root.add(lineMesh);
    disposables.push(lineGeo);
  }

  // 4. Courtside Perimeter Electronic LED A-Boards (modular text texture API for VIP club badges)
  const aBoardsGroup = new THREE.Group();
  aBoardsGroup.name = 'arena_a_boards';
  const boardH = 0.85;
  const boardDepth = 0.16;
  const boardXSpan = matW + 3.2; // 11.3 m
  const boardZSpan = matL + 3.4; // 18.8 m
  let adCanvas: HTMLCanvasElement | null = null;
  let adTexture: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    adCanvas = document.createElement('canvas');
    adCanvas.width = 1024;
    adCanvas.height = 96;
    drawElectronicAdBoard(adCanvas, ['AEROSHUTTLE OPEN', 'PRO TOUR · 240Hz', 'KINETIC · VORTEX']);
    adTexture = new THREE.CanvasTexture(adCanvas);
    adTexture.colorSpace = THREE.SRGBColorSpace;
    adTexture.wrapS = THREE.RepeatWrapping;
    adTexture.needsUpdate = true;
    disposables.push(adTexture);
    anisotropicTextures.push(adTexture);
  }
  const boardBodyMat = new THREE.MeshStandardMaterial({
    color: adTexture ? 0xffffff : 0x13223b,
    roughness: 0.42,
    metalness: 0.18,
    ...(adTexture ? { map: adTexture } : {}),
  });
  const boardTrimMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    roughness: 0.4,
    metalness: 0.25,
  });
  const endBoardGeo = new THREE.BoxGeometry(boardXSpan, boardH, boardDepth);
  const sideBoardGeo = new THREE.BoxGeometry(boardDepth, boardH, boardZSpan);
  const endTrimGeo = new THREE.BoxGeometry(boardXSpan, 0.1, boardDepth + 0.02);
  const sideTrimGeo = new THREE.BoxGeometry(boardDepth + 0.02, 0.1, boardZSpan);
  disposables.push(
    boardBodyMat,
    boardTrimMat,
    endBoardGeo,
    sideBoardGeo,
    endTrimGeo,
    sideTrimGeo,
  );

  for (const sign of [-1, 1] as const) {
    const zPos = sign * (boardZSpan * 0.5);
    const b = new THREE.Mesh(endBoardGeo, boardBodyMat);
    b.position.set(0, boardH * 0.5, zPos);
    b.castShadow = true;
    b.receiveShadow = true;
    aBoardsGroup.add(b);

    const trim = new THREE.Mesh(endTrimGeo, boardTrimMat);
    trim.position.set(0, boardH - 0.08, zPos);
    aBoardsGroup.add(trim);
  }
  for (const sign of [-1, 1] as const) {
    const xPos = sign * (boardXSpan * 0.5);
    const b = new THREE.Mesh(sideBoardGeo, boardBodyMat);
    b.position.set(xPos, boardH * 0.5, 0);
    b.castShadow = true;
    b.receiveShadow = true;
    aBoardsGroup.add(b);

    const trim = new THREE.Mesh(sideTrimGeo, boardTrimMat);
    trim.position.set(xPos, boardH - 0.08, 0);
    aBoardsGroup.add(trim);
  }
  root.add(aBoardsGroup);

  // 5. Four-Sided Acoustic Stadium Walls (height 11.5 m)
  const wallsGroup = new THREE.Group();
  wallsGroup.name = 'arena_walls';
  const hallW = 26;
  const hallL = 36;
  const hallH = 11.5;
  const wallTex = createAcousticWallTexture();
  if (wallTex) {
    disposables.push(wallTex);
    anisotropicTextures.push(wallTex);
  }
  const wallMat = new THREE.MeshStandardMaterial({
    color: wallTex ? 0xffffff : 0x182438,
    roughness: 0.82,
    metalness: 0.06,
    ...(wallTex ? { map: wallTex } : {}),
  });
  const northSouthWallGeo = new THREE.PlaneGeometry(hallW, hallH);
  const eastWestWallGeo = new THREE.PlaneGeometry(hallL, hallH);
  disposables.push(wallMat, northSouthWallGeo, eastWestWallGeo);

  const wallNorth = new THREE.Mesh(northSouthWallGeo, wallMat);
  wallNorth.position.set(0, hallH * 0.5, hallL * 0.5);
  wallNorth.rotation.y = Math.PI;
  wallsGroup.add(wallNorth);

  const wallSouth = new THREE.Mesh(northSouthWallGeo, wallMat);
  wallSouth.position.set(0, hallH * 0.5, -hallL * 0.5);
  wallsGroup.add(wallSouth);

  const wallEast = new THREE.Mesh(eastWestWallGeo, wallMat);
  wallEast.position.set(hallW * 0.5, hallH * 0.5, 0);
  wallEast.rotation.y = -Math.PI / 2;
  wallsGroup.add(wallEast);

  const wallWest = new THREE.Mesh(eastWestWallGeo, wallMat);
  wallWest.position.set(-hallW * 0.5, hallH * 0.5, 0);
  wallWest.rotation.y = Math.PI / 2;
  wallsGroup.add(wallWest);
  root.add(wallsGroup);

  // 6. Dual-Tier Color-Coded Bleachers (Warm-Orange VIP Lower Tier + Deep-Blue/Indigo Upper Grandstand)
  //    + >= 260 Dynamic Spectators (2 InstancedMeshes total: torso & head) + Camera Flashes
  const bleachersGroup = new THREE.Group();
  bleachersGroup.name = 'arena_bleachers';
  const riserMat = new THREE.MeshStandardMaterial({
    color: 0x1f2e47,
    roughness: 0.78,
    metalness: 0.08,
  });
  const tierCount = 5;
  const seatPositions: Array<{ x: number; y: number; z: number; rotY: number; color: number; waveNorm: number }> = [];

  const sideStepGeo = new THREE.BoxGeometry(1.05, 0.52, 22.8);
  disposables.push(riserMat, sideStepGeo);
  for (const side of [-1, 1] as const) {
    for (let t = 0; t < tierCount; t++) {
      const step = new THREE.Mesh(sideStepGeo, riserMat);
      const sx = side * (7.3 + t * 1.05);
      const sy = 0.26 + t * 0.52;
      step.position.set(sx, sy, 0);
      bleachersGroup.add(step);

      const isVip = t < 2;
      for (let z = -10.5; z <= 10.5; z += 1.0) {
        seatPositions.push({
          x: sx - side * 0.1,
          y: sy + 0.3,
          z,
          rotY: side > 0 ? -Math.PI / 2 : Math.PI / 2,
          color: isVip
            ? (Math.round(z) + t) % 2 === 0
              ? 0xea580c
              : 0xf97316
            : (Math.round(z) + t) % 2 === 0
              ? 0x1d4ed8
              : 0x312e81,
          waveNorm: (z + 10.5) / 21.0,
        });
      }
    }
  }

  const endStepGeo = new THREE.BoxGeometry(13.8, 0.52, 1.05);
  disposables.push(endStepGeo);
  for (const endSign of [-1, 1] as const) {
    for (let t = 0; t < tierCount; t++) {
      const step = new THREE.Mesh(endStepGeo, riserMat);
      const sz = endSign * (11.6 + t * 1.05);
      const sy = 0.26 + t * 0.52;
      step.position.set(0, sy, sz);
      bleachersGroup.add(step);

      const isVip = t < 2;
      for (let x = -6.0; x <= 6.0; x += 1.0) {
        seatPositions.push({
          x,
          y: sy + 0.3,
          z: sz - endSign * 0.1,
          rotY: endSign > 0 ? Math.PI : 0,
          color: isVip
            ? (Math.round(x) + t) % 2 === 0
              ? 0xea580c
              : 0xc2410c
            : (Math.round(x) + t) % 2 === 0
              ? 0x1e40af
              : 0x312e81,
          waveNorm: (x + 6.0) / 12.0,
        });
      }
    }
  }

  const seatGeo = buildContouredStadiumSeatGeometry();
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.06,
  });
  const seatsInstanced = new THREE.InstancedMesh(seatGeo, seatMat, seatPositions.length);
  seatsInstanced.name = 'arena_seats_instanced';
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  for (let i = 0; i < seatPositions.length; i++) {
    const sp = seatPositions[i];
    dummy.position.set(sp.x, sp.y, sp.z);
    dummy.rotation.set(0, sp.rotY, 0);
    dummy.updateMatrix();
    seatsInstanced.setMatrixAt(i, dummy.matrix);
    seatsInstanced.setColorAt(i, tmpColor.setHex(sp.color));
  }
  seatsInstanced.instanceMatrix.needsUpdate = true;
  if (seatsInstanced.instanceColor) {
    seatsInstanced.instanceColor.needsUpdate = true;
  }
  bleachersGroup.add(seatsInstanced);
  disposables.push(seatGeo, seatMat);

  // Dynamic Spectators (>= 280 multi-color adult proportions, 2 InstancedMesh draw calls)
  // M9.2 realistic, lower-saturation layered spectator wardrobe (eliminates toy/Lego neon look)
  const spectatorShirtColors = [
    0xdce2ea, 0x4b6a88, 0x8b6b5c, 0x4e6e63, 0x6b3f4a, 0x49536e, 0x9b8f7a, 0x64748b, 0x2f4368, 0x73636f,
  ];
  const spectatorSkinColors = [0xe2b896, 0xd19b77, 0xc08966, 0xe8c4a6];
  const activeSpectators: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    phase: number;
    waveNorm: number;
    shirtColor: number;
    skinColor: number;
  }> = [];
  for (let i = 0; i < seatPositions.length; i++) {
    // Deterministic 88% full-house occupancy (>= 300 spectators on 350 seats)
    if ((i * 17 + 3) % 100 < 88) {
      const sp = seatPositions[i];
      activeSpectators.push({
        x: sp.x,
        y: sp.y + 0.08,
        z: sp.z,
        rotY: sp.rotY,
        phase: (i * 0.67) % (Math.PI * 2),
        waveNorm: sp.waveNorm,
        shirtColor: spectatorShirtColors[(i * 7 + 3) % spectatorShirtColors.length],
        skinColor: spectatorSkinColors[i % spectatorSkinColors.length],
      });
    }
  }
  const spectatorCount = activeSpectators.length;
  const specTorsoGeo = new THREE.CapsuleGeometry(0.16, 0.34, 4, 8);
  specTorsoGeo.scale(1.18, 1.0, 0.72);
  const specTorsoMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
  });
  const specHeadGeo = new THREE.SphereGeometry(0.105, 8, 8);
  specHeadGeo.scale(0.92, 1.06, 0.98);
  const specHeadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.68,
    metalness: 0.0,
  });
  const spectatorsTorso = new THREE.InstancedMesh(specTorsoGeo, specTorsoMat, spectatorCount);
  spectatorsTorso.name = 'arena_spectators_torso';
  const spectatorsHead = new THREE.InstancedMesh(specHeadGeo, specHeadMat, spectatorCount);
  spectatorsHead.name = 'arena_spectators_head';

  for (let i = 0; i < spectatorCount; i++) {
    const s = activeSpectators[i];
    dummy.position.set(s.x, s.y + 0.25, s.z);
    dummy.rotation.set(0, s.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spectatorsTorso.setMatrixAt(i, dummy.matrix);
    spectatorsTorso.setColorAt(i, tmpColor.setHex(s.shirtColor));

    dummy.position.set(s.x, s.y + 0.64, s.z);
    dummy.updateMatrix();
    spectatorsHead.setMatrixAt(i, dummy.matrix);
    spectatorsHead.setColorAt(i, tmpColor.setHex(s.skinColor));
  }
  spectatorsTorso.instanceMatrix.needsUpdate = true;
  spectatorsHead.instanceMatrix.needsUpdate = true;
  if (spectatorsTorso.instanceColor) spectatorsTorso.instanceColor.needsUpdate = true;
  if (spectatorsHead.instanceColor) spectatorsHead.instanceColor.needsUpdate = true;
  bleachersGroup.add(spectatorsTorso, spectatorsHead);
  disposables.push(specTorsoGeo, specTorsoMat, specHeadGeo, specHeadMat);

  // Subtle camera flash sprites across upper stands
  const flashGroup = new THREE.Group();
  flashGroup.name = 'arena_camera_flashes';
  const flashSprites: Array<{ sprite: THREE.Sprite; timer: number; cooldown: number }> = [];
  const flashMatProto = new THREE.SpriteMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  disposables.push(flashMatProto);
  for (let i = 0; i < 12; i++) {
    const sp = activeSpectators[(i * 23 + 7) % spectatorCount];
    const m = flashMatProto.clone();
    disposables.push(m);
    const sprite = new THREE.Sprite(m);
    sprite.position.set(sp.x, sp.y + 0.72, sp.z);
    sprite.scale.setScalar(0.32);
    sprite.visible = false;
    flashGroup.add(sprite);
    flashSprites.push({ sprite, timer: 0, cooldown: 1.5 + (i % 7) * 1.1 });
  }
  bleachersGroup.add(flashGroup);
  root.add(bleachersGroup);

  // 7. Ceiling Steel Roof Trusses & 8 Stadium LED Light Banks (y = 11.05 - 11.5 m)
  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = 'arena_ceiling_trusses';
  const roofDeckGeo = new THREE.PlaneGeometry(hallW, hallL);
  const roofDeckMat = new THREE.MeshStandardMaterial({
    color: 0x101828,
    roughness: 0.9,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const roofDeck = new THREE.Mesh(roofDeckGeo, roofDeckMat);
  roofDeck.rotation.x = Math.PI / 2;
  roofDeck.position.y = hallH;
  ceilingGroup.add(roofDeck);

  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x2b3b54,
    roughness: 0.5,
    metalness: 0.5,
  });
  const xTrussGeo = new THREE.BoxGeometry(hallW, 0.24, 0.24);
  const zTrussGeo = new THREE.BoxGeometry(0.24, 0.22, hallL);
  disposables.push(roofDeckGeo, roofDeckMat, trussMat, xTrussGeo, zTrussGeo);

  for (const zPos of [-12, -6, 0, 6, 12]) {
    const truss = new THREE.Mesh(xTrussGeo, trussMat);
    truss.position.set(0, hallH - 0.18, zPos);
    ceilingGroup.add(truss);
  }
  for (const xPos of [-7.5, 0, 7.5]) {
    const purlin = new THREE.Mesh(zTrussGeo, trussMat);
    purlin.position.set(xPos, hallH - 0.34, 0);
    ceilingGroup.add(purlin);
  }
  root.add(ceilingGroup);

  const ledGroup = new THREE.Group();
  ledGroup.name = 'arena_led_lights';
  const ledHousingGeo = new THREE.BoxGeometry(2.8, 0.1, 0.56);
  const ledHousingMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.55,
  });
  const ledPanelGeo = new THREE.PlaneGeometry(2.6, 0.44);
  const ledPanelMat = new THREE.MeshBasicMaterial({
    color: 0xfefcf2,
    side: THREE.DoubleSide,
  });
  disposables.push(ledHousingGeo, ledHousingMat, ledPanelGeo, ledPanelMat);

  // Soft low-opacity volumetric light cones under roof LED banks (never obscure high clears)
  const volumetricGroup = new THREE.Group();
  volumetricGroup.name = 'arena_volumetric_cones';
  const coneGeo = new THREE.ConeGeometry(2.35, 4.7, 16, 1, true);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.042,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  disposables.push(coneGeo, coneMat);

  for (const xPos of [-3.6, 3.6]) {
    for (const zPos of [-8.0, -2.7, 2.7, 8.0]) {
      const bank = new THREE.Group();
      const housing = new THREE.Mesh(ledHousingGeo, ledHousingMat);
      bank.add(housing);
      const panel = new THREE.Mesh(ledPanelGeo, ledPanelMat);
      panel.rotation.x = Math.PI / 2;
      panel.position.y = -0.055;
      bank.add(panel);
      bank.position.set(xPos, 11.05, zPos);
      ledGroup.add(bank);

      const beam = new THREE.Mesh(coneGeo, coneMat);
      beam.position.set(xPos, 8.65, zPos);
      volumetricGroup.add(beam);
    }
  }
  root.add(ledGroup);
  root.add(volumetricGroup);

  // Wind-synced Tournament Banners hanging high on upper walls (sway direction directly follows v_wind)
  const bannersGroup = new THREE.Group();
  bannersGroup.name = 'arena_wind_banners';
  const bannerPivots: THREE.Group[] = [];
  const bannerGeo = new THREE.PlaneGeometry(1.15, 3.1);
  bannerGeo.translate(0, -1.55, 0);
  const bannerTexOpen = createTournamentBannerTexture('AEROSHUTTLE OPEN', 'PRO TOUR', '#f97316');
  const bannerTexTour = createTournamentBannerTexture('PRO TOUR 2026', 'WORLD SERIES', '#38bdf8');
  if (bannerTexOpen) disposables.push(bannerTexOpen);
  if (bannerTexTour) disposables.push(bannerTexTour);
  const bannerMatOpen = new THREE.MeshStandardMaterial({
    color: bannerTexOpen ? 0xffffff : 0x0f172a,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
    ...(bannerTexOpen ? { map: bannerTexOpen } : {}),
  });
  const bannerMatTour = new THREE.MeshStandardMaterial({
    color: bannerTexTour ? 0xffffff : 0x1e293b,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
    ...(bannerTexTour ? { map: bannerTexTour } : {}),
  });
  disposables.push(bannerGeo, bannerMatOpen, bannerMatTour);

  for (const side of [-1, 1] as const) {
    for (let bIdx = 0; bIdx < 3; bIdx++) {
      const zPos = -7.5 + bIdx * 7.5;
      const pivot = new THREE.Group();
      pivot.position.set(side * 10.6, 10.65, zPos);
      const mesh = new THREE.Mesh(bannerGeo, bIdx % 2 === 0 ? bannerMatOpen : bannerMatTour);
      mesh.rotation.y = Math.PI / 2;
      pivot.add(mesh);
      bannersGroup.add(pivot);
      bannerPivots.push(pivot);
    }
  }
  root.add(bannersGroup);

  // 7b. M9 Theater Ceiling 4x6 Rectangular LED Matrix (1 InstancedMesh draw call)
  const ledMatrixGeo = new THREE.PlaneGeometry(1.55, 0.34);
  const ledMatrixMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  const theaterLedMatrix = new THREE.InstancedMesh(ledMatrixGeo, ledMatrixMat, 24);
  theaterLedMatrix.name = 'arena_theater_led_matrix';
  const ledDummy = new THREE.Object3D();
  let lmIdx = 0;
  for (const xPos of [-5.2, -1.8, 1.8, 5.2]) {
    for (const zPos of [-8.4, -5.0, -1.7, 1.7, 5.0, 8.4]) {
      ledDummy.position.set(xPos, 10.9, zPos);
      ledDummy.rotation.set(Math.PI / 2, 0, 0);
      ledDummy.updateMatrix();
      theaterLedMatrix.setMatrixAt(lmIdx++, ledDummy.matrix);
    }
  }
  theaterLedMatrix.instanceMatrix.needsUpdate = true;
  theaterLedMatrix.visible = false;
  root.add(theaterLedMatrix);
  disposables.push(ledMatrixGeo, ledMatrixMat);

  // 7c. M9 Realistic Tournament Courtside Props (Umpire Chair, Service Judge Chair, Towel Boxes)
  const realisticPropsGroup = new THREE.Group();
  realisticPropsGroup.name = 'arena_realistic_props';
  const propMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.65 });
  const propSeatMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.58, metalness: 0.15 });
  const towelBoxMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.72, metalness: 0.12 });
  const towelAccentMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.85, metalness: 0.0 });
  const legGeo = new THREE.BoxGeometry(0.055, 1.65, 0.055);
  const seatGeoUmp = new THREE.BoxGeometry(0.56, 0.08, 0.52);
  const backGeoUmp = new THREE.BoxGeometry(0.56, 0.48, 0.07);
  const footRestGeo = new THREE.BoxGeometry(0.56, 0.06, 0.34);
  const lowLegGeo = new THREE.BoxGeometry(0.045, 0.48, 0.045);
  const towelBoxGeo = new THREE.BoxGeometry(0.68, 0.42, 0.46);
  const towelFoldGeo = new THREE.BoxGeometry(0.42, 0.08, 0.28);
  disposables.push(
    propMetalMat,
    propSeatMat,
    towelBoxMat,
    towelAccentMat,
    legGeo,
    seatGeoUmp,
    backGeoUmp,
    footRestGeo,
    lowLegGeo,
    towelBoxGeo,
    towelFoldGeo,
  );

  // Elevated Main Umpire Chair (x = -4.15, z = 0)
  const umpireChair = new THREE.Group();
  umpireChair.name = 'arena_umpire_chair';
  for (const lx of [-0.24, 0.24]) {
    for (const lz of [-0.24, 0.24]) {
      const leg = new THREE.Mesh(legGeo, propMetalMat);
      leg.position.set(lx, 0.825, lz);
      umpireChair.add(leg);
    }
  }
  const umpSeat = new THREE.Mesh(seatGeoUmp, propSeatMat);
  umpSeat.position.set(0, 1.68, 0);
  const umpBack = new THREE.Mesh(backGeoUmp, propSeatMat);
  umpBack.position.set(-0.24, 1.94, 0);
  umpBack.rotation.y = Math.PI / 2;
  const umpFoot = new THREE.Mesh(footRestGeo, propMetalMat);
  umpFoot.position.set(0.18, 1.12, 0);
  umpFoot.rotation.y = Math.PI / 2;
  const umpTray = new THREE.Mesh(footRestGeo, propSeatMat);
  umpTray.scale.set(0.86, 0.75, 0.72);
  umpTray.position.set(0.32, 1.88, 0);
  umpTray.rotation.y = Math.PI / 2;
  umpireChair.add(umpSeat, umpBack, umpFoot, umpTray);
  umpireChair.position.set(-4.15, 0, 0);
  realisticPropsGroup.add(umpireChair);

  // Low Service Judge Chair (x = +4.15, z = 0)
  const serviceChair = new THREE.Group();
  serviceChair.name = 'arena_service_judge_chair';
  for (const lx of [-0.2, 0.2]) {
    for (const lz of [-0.2, 0.2]) {
      const leg = new THREE.Mesh(lowLegGeo, propMetalMat);
      leg.position.set(lx, 0.24, lz);
      serviceChair.add(leg);
    }
  }
  const sjSeat = new THREE.Mesh(seatGeoUmp, propSeatMat);
  sjSeat.scale.set(0.84, 1, 0.84);
  sjSeat.position.set(0, 0.5, 0);
  const sjBack = new THREE.Mesh(backGeoUmp, propSeatMat);
  sjBack.scale.set(0.84, 0.8, 1);
  sjBack.position.set(0.2, 0.72, 0);
  sjBack.rotation.y = Math.PI / 2;
  serviceChair.add(sjSeat, sjBack);
  serviceChair.position.set(4.15, 0, 0);
  realisticPropsGroup.add(serviceChair);

  // Courtside Black Towel Boxes (with inner rim & neatly folded dual-tone towel)
  for (const [bx, bz] of [
    [-3.95, -2.5],
    [-3.95, 2.5],
    [3.95, -2.5],
    [3.95, 2.5],
  ] as const) {
    const box = new THREE.Mesh(towelBoxGeo, towelBoxMat);
    box.position.set(bx, 0.21, bz);
    const towel = new THREE.Mesh(towelFoldGeo, towelAccentMat);
    towel.position.set(bx, 0.44, bz - 0.04);
    const towelTop = new THREE.Mesh(towelFoldGeo, propSeatMat);
    towelTop.scale.set(0.84, 0.65, 0.78);
    towelTop.position.set(bx, 0.49, bz + 0.04);
    realisticPropsGroup.add(box, towel, towelTop);
  }
  realisticPropsGroup.visible = false;
  root.add(realisticPropsGroup);

  // 8. Parabolic BWF Net + Folded White Top Tape
  const netData = computeParabolicNetMeshData(64);
  const netGridTex = createNetGridTexture();
  if (netGridTex) {
    disposables.push(netGridTex);
    anisotropicTextures.push(netGridTex);
  }

  const netMeshGeo = buildBufferGeometry(netData.mesh);
  const netMeshMat = new THREE.MeshStandardMaterial({
    color: netGridTex ? 0xffffff : 0x1e293b,
    transparent: true,
    depthWrite: false,
    alphaTest: netGridTex ? 0.02 : 0,
    opacity: 0.78,
    side: THREE.DoubleSide,
    roughness: 0.85,
    ...(netGridTex ? { map: netGridTex } : {}),
  });
  const netMesh = new THREE.Mesh(netMeshGeo, netMeshMat);
  netMesh.name = 'bwf_net_mesh';
  netMesh.castShadow = true;
  root.add(netMesh);
  disposables.push(netMeshGeo, netMeshMat);

  const netTapeGeo = buildBufferGeometry(netData.tape);
  const netTapeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.58,
    side: THREE.DoubleSide,
  });
  const netTape = new THREE.Mesh(netTapeGeo, netTapeMat);
  netTape.name = 'bwf_net_top_tape';
  netTape.castShadow = true;
  root.add(netTape);
  disposables.push(netTapeGeo, netTapeMat);

  // 9. Net Posts at X = ±DOUBLES_HALF_WIDTH with 1.15 m BWF serve height marker band
  const postGeo = new THREE.CylinderGeometry(
    BWF_COURT.NET_POST_RADIUS,
    BWF_COURT.NET_POST_RADIUS,
    BWF_COURT.NET_POST_HEIGHT,
    20,
  );
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a8a,
    roughness: 0.38,
    metalness: 0.58,
  });
  const baseGeo = new THREE.BoxGeometry(0.32, 0.14, 0.44);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.46,
    metalness: 0.28,
  });
  const aeroBadgeTex = createAeroPostBadgeTexture();
  if (aeroBadgeTex) disposables.push(aeroBadgeTex);
  const aeroBadgeGeo = new THREE.PlaneGeometry(0.28, 0.1);
  const aeroBadgeMat = new THREE.MeshStandardMaterial({
    color: aeroBadgeTex ? 0xffffff : 0x1d4ed8,
    roughness: 0.52,
    metalness: 0.08,
    side: THREE.DoubleSide,
    ...(aeroBadgeTex ? { map: aeroBadgeTex } : {}),
  });
  const serveRingGeo = new THREE.CylinderGeometry(
    BWF_COURT.NET_POST_RADIUS * 1.18,
    BWF_COURT.NET_POST_RADIUS * 1.18,
    0.025,
    20,
  );
  const serveRingMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.45,
    metalness: 0.12,
  });
  disposables.push(
    postGeo,
    postMat,
    baseGeo,
    baseMat,
    aeroBadgeGeo,
    aeroBadgeMat,
    serveRingGeo,
    serveRingMat,
  );

  for (const sign of [-1, 1] as const) {
    const xPos = sign * BWF_COURT.DOUBLES_HALF_WIDTH;
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(xPos, BWF_COURT.NET_POST_HEIGHT * 0.5, 0);
    post.castShadow = true;
    root.add(post);

    const base = new THREE.Mesh(baseGeo, baseMat);
    base.name = 'arena_net_post_weight_base';
    base.position.set(xPos + sign * 0.12, 0.07, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    const badge = new THREE.Mesh(aeroBadgeGeo, aeroBadgeMat);
    badge.name = 'arena_net_post_aero_badge';
    badge.userData.brandMark = 'AERO';
    badge.position.set(xPos + sign * 0.12, 0.07, 0.222);
    root.add(badge);

    const ring = new THREE.Mesh(serveRingGeo, serveRingMat);
    ring.position.set(xPos, BWF_RULES.SERVE_MAX_HEIGHT, 0);
    root.add(ring);
  }

  // 10. Landing Impact Marker Ring (BWF IN = Emerald, OUT = Red)
  const ringRadius = Math.max(0.08, BWF_SHUTTLE.CORK_RADIUS * 6);
  const landingGeo = new THREE.RingGeometry(ringRadius * 0.65, ringRadius, 32);
  const landingMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  const landingMarker = new THREE.Mesh(landingGeo, landingMat);
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.position.y = 0.005;
  landingMarker.visible = false;
  root.add(landingMarker);
  disposables.push(landingGeo, landingMat);

  // 10b. M9.2 Legal Diagonal Service Box Highlight (hidden during rally & Hawk-Eye)
  const serviceBoxGeo = new THREE.PlaneGeometry(1, 1);
  serviceBoxGeo.rotateX(-Math.PI / 2);
  const serviceBoxMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const serviceBoxHighlight = new THREE.Mesh(serviceBoxGeo, serviceBoxMat);
  serviceBoxHighlight.name = 'arena_service_box_highlight';
  serviceBoxHighlight.position.y = 0.0045;
  serviceBoxHighlight.visible = false;
  root.add(serviceBoxHighlight);
  disposables.push(serviceBoxGeo, serviceBoxMat);

  // 11. Pneumatic Shuttle Launcher Stand Indicator (Sandbox)
  const launcherGroup = new THREE.Group();
  const barrelGeo = new THREE.CylinderGeometry(0.04, 0.055, 0.36, 16);
  barrelGeo.rotateX(Math.PI / 2);
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.35,
    metalness: 0.65,
  });
  const barrel = new THREE.Mesh(barrelGeo, barrelMat);
  barrel.position.z = -0.18;
  launcherGroup.add(barrel);

  const hubGeo = new THREE.SphereGeometry(0.065, 16, 12);
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.45,
    metalness: 0.5,
  });
  const hub = new THREE.Mesh(hubGeo, hubMat);
  launcherGroup.add(hub);

  const standPostGeo = new THREE.CylinderGeometry(0.014, 0.022, 1, 12);
  const standPostMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.5,
    metalness: 0.6,
  });
  const standPost = new THREE.Mesh(standPostGeo, standPostMat);
  root.add(launcherGroup);
  root.add(standPost);
  disposables.push(barrelGeo, barrelMat, hubGeo, hubMat, standPostGeo, standPostMat);

  scene.add(root);

  const CROWD_WAVE_DURATION_SEC = 1.2;
  let crowdClock = 0;
  let crowdWaveActive = false;
  let crowdWaveElapsed = 0;
  let currentWindSwayRad = 0;
  let currentWindSign = 1;
  let flashesEnabled = true;
  let crowdWaveAllowed = true;
  let activeTheme: ArenaThemeId = 'PRO_TOUR_ARCADE';

  const applyTheme = (themeId: ArenaThemeId) => {
    activeTheme = themeId;
    const theater = isTheaterTheme(themeId);
    let bgHex = 0x162033;
    let fogDensity = 0.0075;
    let courtTint = 0xffffff;
    let apronTint = 0xffffff;
    let boardTrimHex = 0x0ea5e9;
    let hemiInt = 1.08;
    let keyInt = 1.68;
    let rimInt = 0.72;
    let spotInt = 0;
    let envInt = 0.85;
    let wallTint = 0xffffff;
    let riserHex = 0x1f2e47;
    let seatTint = 0xffffff;
    let specTint = 0xffffff;
    let messages = ['AEROSHUTTLE OPEN', 'PRO TOUR - 240Hz', 'KINETIC - VORTEX'];

    if (themeId === 'THEATER_REALISTIC' || themeId === 'ALL_ENGLAND_THEATER') {
      bgHex = 0x050811;
      fogDensity = 0.011;
      courtTint = 0xdbeee4;
      apronTint = 0x1a3b70;
      boardTrimHex = 0x1d4ed8;
      hemiInt = 0.24;
      keyInt = 2.05;
      rimInt = 0.14;
      spotInt = 48;
      envInt = 0.34;
      wallTint = 0x222d42;
      riserHex = 0x060a12;
      seatTint = 0x101727;
      specTint = 0x2a3345;
      messages =
        themeId === 'ALL_ENGLAND_THEATER'
          ? ['ALL-ENGLAND CLASSIC', 'PRO THEATER - 240Hz', 'WORLD SERIES']
          : ['AEROSHUTTLE OPEN', 'PRO TOUR - 240Hz', 'KINETIC - VORTEX'];
    } else if (themeId === 'FINALS_GOLD') {
      bgHex = 0x08070f;
      fogDensity = 0.0105;
      courtTint = 0xe2efe8;
      apronTint = 0x1e293b;
      boardTrimHex = 0xd4a63a;
      hemiInt = 0.28;
      keyInt = 2.15;
      rimInt = 0.2;
      spotInt = 52;
      envInt = 0.42;
      wallTint = 0x2a241c;
      riserHex = 0x0d0b14;
      seatTint = 0x3b2f1d;
      specTint = 0x342f2a;
      messages = ['WORLD FINALS', 'CHAMPIONSHIP COURT', 'GOLD EDITION'];
    } else if (themeId === 'COMMUNITY_WOOD') {
      bgHex = 0x222c3d;
      fogDensity = 0.0055;
      courtTint = 0xf4f4ec;
      apronTint = 0x7c5a38;
      boardTrimHex = 0xf59e0b;
      hemiInt = 1.2;
      keyInt = 1.5;
      rimInt = 0.55;
      messages = ['COMMUNITY CLUB', 'FRIENDLY COURT', 'WARM-UP OPEN'];
    } else if (themeId === 'TAIPEI_OCEAN') {
      bgHex = 0x0e2a47;
      fogDensity = 0.0068;
      courtTint = 0xdaf4ee;
      apronTint = 0x2563eb;
      boardTrimHex = 0x38bdf8;
      hemiInt = 1.12;
      keyInt = 1.72;
      rimInt = 0.78;
      messages = ['TAIPEI OPEN', 'OCEAN ARENA', 'ASIA TOUR'];
    } else if (themeId === 'JAKARTA_EMBER') {
      bgHex = 0x2c1414;
      fogDensity = 0.0072;
      courtTint = 0xeee8df;
      apronTint = 0x9a3412;
      boardTrimHex = 0xf97316;
      hemiInt = 1.05;
      keyInt = 1.82;
      rimInt = 0.8;
      messages = ['JAKARTA MASTERS', 'EMBER STADIUM', 'ASIA TOUR'];
    } else if (themeId === 'TOKYO_ZEN') {
      bgHex = 0x101d28;
      fogDensity = 0.008;
      courtTint = 0xdcf0e6;
      apronTint = 0x1e3a5f;
      boardTrimHex = 0x94a3b8;
      hemiInt = 0.72;
      keyInt = 1.85;
      rimInt = 0.42;
      messages = ['TOKYO SUPER', 'ZEN DOME · 240Hz', 'PRECISION COURT'];
    }

    if (scene.background instanceof THREE.Color) {
      scene.background.setHex(bgHex);
    } else {
      scene.background = new THREE.Color(bgHex);
    }
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(bgHex);
      scene.fog.density = fogDensity;
    }
    (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = envInt;

    hemi.intensity = hemiInt;
    keyLight.intensity = keyInt;
    rimLight.intensity = rimInt;
    theaterSpotLight.intensity = spotInt;

    courtMat.color.setHex(courtTint);
    courtMat.roughness = theater ? 0.45 : 0.64;
    courtMat.metalness = theater ? 0.08 : 0.02;
    courtMat.envMapIntensity = theater ? 0.55 : 0.35;
    apronMat.color.setHex(apronTint);
    boardTrimMat.color.setHex(boardTrimHex);
    wallMat.color.setHex(wallTint);
    riserMat.color.setHex(riserHex);
    seatMat.color.setHex(seatTint);
    seatMat.roughness = theater ? 0.92 : 0.78;
    specTorsoMat.color.setHex(specTint);
    specTorsoMat.roughness = theater ? 0.94 : 0.78;
    specHeadMat.color.setHex(theater ? 0x47424c : 0xffffff);
    roofDeckMat.color.setHex(theater ? 0x090e1c : 0x101828);
    trussMat.color.setHex(theater ? 0x22304a : 0x2b3b54);

    // M9.1: Swap spectator instance colors to understated dark theater tones vs vivid Arcade crowd
    const darkTheaterShirtPalette = [0x151c29, 0x1c2434, 0x202736, 0x191d27, 0x232a38, 0x17202e];
    const darkTheaterSkinPalette = [0x5c4d45, 0x4d4039, 0x695950];
    for (let i = 0; i < spectatorCount; i++) {
      const s = activeSpectators[i];
      if (theater) {
        spectatorsTorso.setColorAt(
          i,
          tmpColor.setHex(darkTheaterShirtPalette[(i * 7 + 3) % darkTheaterShirtPalette.length]),
        );
        spectatorsHead.setColorAt(
          i,
          tmpColor.setHex(darkTheaterSkinPalette[i % darkTheaterSkinPalette.length]),
        );
      } else {
        spectatorsTorso.setColorAt(i, tmpColor.setHex(s.shirtColor));
        spectatorsHead.setColorAt(i, tmpColor.setHex(s.skinColor));
      }
    }
    if (spectatorsTorso.instanceColor) spectatorsTorso.instanceColor.needsUpdate = true;
    if (spectatorsHead.instanceColor) spectatorsHead.instanceColor.needsUpdate = true;
    spectatorsTorso.userData.theaterDarkened = theater;

    root.userData.adBoardMessages = messages;
    root.userData.adBoardStyle = theater ? 'dark_blue_theater' : 'arcade';

    theaterLedMatrix.visible = theater;
    realisticPropsGroup.visible = theater || themeId === 'TOKYO_ZEN';
    if (theater) {
      volumetricGroup.visible = false;
      flashesEnabled = false;
      crowdWaveAllowed = false;
      crowdWaveActive = false;
      crowdWaveElapsed = 0;
      for (const fl of flashSprites) fl.sprite.visible = false;
    } else {
      crowdWaveAllowed = true;
    }

    if (adCanvas && adTexture) {
      drawElectronicAdBoard(adCanvas, messages, undefined, theater);
      adTexture.needsUpdate = true;
    }
  };

  return {
    root,
    keyLight,
    applyTheme,
    getActiveTheme() {
      return activeTheme;
    },
    setCrowdWaveAllowed(allowed: boolean) {
      crowdWaveAllowed = allowed;
      if (!allowed) {
        crowdWaveActive = false;
        crowdWaveElapsed = 0;
      }
    },
    getDrawCallEstimate() {
      let count = 0;
      root.traverse((obj) => {
        if (!obj.visible) return;
        let ancestorHidden = false;
        let p = obj.parent;
        while (p) {
          if (!p.visible) {
            ancestorHidden = true;
            break;
          }
          p = p.parent;
        }
        if (ancestorHidden) return;
        if ((obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) {
          count += 1;
        }
      });
      return count;
    },
    setLandingMarker(x: number, z: number, inBounds: boolean) {
      landingMarker.position.set(x, 0.006, z);
      landingMat.color.setHex(inBounds ? 0x22c55e : 0xef4444);
      landingMarker.visible = true;
    },
    clearLandingMarker() {
      landingMarker.visible = false;
    },
    setServiceBoxHighlight(spec) {
      if (!spec) {
        serviceBoxHighlight.visible = false;
        return;
      }
      const boxHalfW =
        spec.matchMode === 'doubles' ? BWF_COURT.DOUBLES_HALF_WIDTH : BWF_COURT.SINGLES_HALF_WIDTH;
      const zMin = BWF_COURT.SHORT_SERVICE_LINE_Z;
      const zMax =
        spec.matchMode === 'doubles'
          ? BWF_COURT.DOUBLES_LONG_SERVICE_LINE_Z
          : BWF_COURT.HALF_COURT_LENGTH;
      const boxLen = zMax - zMin;
      const xSign = spec.targetSide * (spec.serviceCourt === 'right' ? 1 : -1);
      serviceBoxHighlight.scale.set(boxHalfW - 0.04, 1, boxLen - 0.04);
      serviceBoxHighlight.position.set(
        xSign * boxHalfW * 0.5,
        0.0045,
        spec.targetSide * (zMin + boxLen * 0.5),
      );
      serviceBoxHighlight.visible = true;
    },
    updateLauncherRig(params: LauncherParams) {
      launcherGroup.position.set(params.launchX, params.launchHeight, params.launchZ);
      const dir = computeLaunchDirection(params.elevationDeg, params.azimuthDeg);
      launcherGroup.lookAt(
        params.launchX + dir.x,
        params.launchHeight + dir.y,
        params.launchZ + dir.z,
      );
      standPost.scale.set(1, Math.max(0.05, params.launchHeight), 1);
      standPost.position.set(params.launchX, params.launchHeight * 0.5, params.launchZ);
    },
    setLauncherVisible(visible: boolean) {
      launcherGroup.visible = visible;
      standPost.visible = visible;
    },
    setNetMeshOpacity(opacity: number) {
      const clamped = Math.max(0.12, Math.min(0.95, opacity));
      if (Math.abs(netMeshMat.opacity - clamped) > 0.005) {
        netMeshMat.opacity = clamped;
        netMeshMat.needsUpdate = true;
      }
    },
    getNetMeshOpacity() {
      return netMeshMat.opacity;
    },
    triggerCrowdWave() {
      if (!crowdWaveAllowed) return;
      crowdWaveActive = true;
      crowdWaveElapsed = 0;
    },
    getSpectatorCount() {
      return spectatorCount;
    },
    getCrowdWaveState() {
      return {
        active: crowdWaveActive,
        elapsedSec: crowdWaveElapsed,
        durationSec: CROWD_WAVE_DURATION_SEC,
      };
    },
    getWindBannerState() {
      return {
        count: bannerPivots.length,
        swayAngleRad: currentWindSwayRad,
        windDirectionSign: currentWindSign,
      };
    },
    setAdBoardMessages(messages: string[], clubBadge?: string) {
      if (adCanvas && adTexture) {
        drawElectronicAdBoard(adCanvas, messages, clubBadge);
        adTexture.needsUpdate = true;
      }
    },
    updateAtmosphere(deltaSec: number, windVec: Vec3 = { x: 0, y: 0, z: 0 }) {
      const dt = Math.max(0, Math.min(0.1, deltaSec));
      crowdClock += dt;

      if (crowdWaveActive) {
        crowdWaveElapsed += dt;
        if (crowdWaveElapsed >= CROWD_WAVE_DURATION_SEC) {
          crowdWaveActive = false;
          crowdWaveElapsed = 0;
        }
      }

      // Animate spectators (subtle natural breathing nod + left-to-right standing wave cheer)
      const waveCenter = crowdWaveActive ? crowdWaveElapsed / CROWD_WAVE_DURATION_SEC : -1;
      for (let i = 0; i < spectatorCount; i++) {
        const s = activeSpectators[i];
        const breathY = Math.sin(crowdClock * 1.9 + s.phase) * 0.014;
        let waveLift = 0;
        if (crowdWaveActive) {
          const dist = Math.abs(s.waveNorm - waveCenter);
          waveLift = Math.max(0, 1 - dist / 0.22) * 0.26;
        }
        dummy.position.set(s.x, s.y + 0.25 + breathY + waveLift, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(1, 1 + waveLift * 0.25, 1);
        dummy.updateMatrix();
        spectatorsTorso.setMatrixAt(i, dummy.matrix);

        dummy.position.set(s.x, s.y + 0.64 + breathY * 1.3 + waveLift * 1.15, s.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        spectatorsHead.setMatrixAt(i, dummy.matrix);
      }
      spectatorsTorso.instanceMatrix.needsUpdate = true;
      spectatorsHead.instanceMatrix.needsUpdate = true;

      // Occasional stadium camera flashes in upper stands
      for (let i = 0; i < flashSprites.length; i++) {
        const fl = flashSprites[i];
        if (!flashesEnabled) {
          fl.sprite.visible = false;
          continue;
        }
        if (fl.timer > 0) {
          fl.timer -= dt;
          (fl.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, fl.timer / 0.14);
          fl.sprite.visible = fl.timer > 0;
        } else {
          fl.cooldown -= dt;
          if (fl.cooldown <= 0) {
            fl.timer = 0.14;
            fl.cooldown = crowdWaveActive ? 0.55 + (i % 4) * 0.22 : 2.8 + (i % 6) * 0.9;
            fl.sprite.visible = true;
          }
        }
      }

      // Wind-synced tournament banner sway (flips direction cleanly when windZ reverses on side swap)
      const wz = windVec.z;
      currentWindSign = Math.abs(wz) < 1e-3 ? 0 : wz > 0 ? 1 : -1;
      const windMag = Math.min(2.0, Math.abs(wz));
      const baseTilt = currentWindSign * Math.min(0.42, 0.08 + windMag * 0.16);
      const flutter = Math.sin(crowdClock * (2.6 + windMag * 1.8)) * (0.03 + windMag * 0.035);
      currentWindSwayRad = baseTilt + flutter;
      for (let i = 0; i < bannerPivots.length; i++) {
        bannerPivots[i].rotation.x = currentWindSwayRad + Math.sin(crowdClock * 3.1 + i) * 0.015;
      }
    },
    applyQualityPreset(
      anisotropy: number,
      shadowRadius: number,
      maxAnisotropy = 8,
      opts?: ArenaQualityOptions,
    ) {
      const effectiveAniso = Math.max(1, Math.min(anisotropy, maxAnisotropy));
      for (const tex of anisotropicTextures) {
        if (tex.anisotropy !== effectiveAniso) {
          tex.anisotropy = effectiveAniso;
          tex.needsUpdate = true;
        }
      }
      keyLight.shadow.radius = shadowRadius;
      if (opts?.volumetricLightsEnabled !== undefined) {
        volumetricGroup.visible = opts.volumetricLightsEnabled;
      }
      if (opts?.cameraFlashesEnabled !== undefined) {
        flashesEnabled = opts.cameraFlashesEnabled;
        if (!flashesEnabled) {
          for (const fl of flashSprites) fl.sprite.visible = false;
        }
      }
    },
    dispose() {
      scene.remove(root);
      if (scene.environment) {
        scene.environment = null;
      }
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
