import {
  BWF_COURT,
  BWF_RULES,
  BWF_SHUTTLE,
  getCourtLines,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { computeLaunchDirection, type LauncherParams } from '../sandbox/launcherConfig.js';
import { computeParabolicNetMeshData, type NetSurfaceGeometryData } from './netGeometry.js';

export function computeFirstPersonNetOpacity(
  cameraDistToNetM: number,
  isFirstPerson: boolean,
): number {
  if (!isFirstPerson || cameraDistToNetM >= 2.4) {
    return 0.78;
  }
  if (cameraDistToNetM <= 0.85) {
    return 0.16;
  }
  const t = (cameraDistToNetM - 0.85) / (2.4 - 0.85);
  return 0.16 + t * (0.78 - 0.16);
}

export interface ArenaObjects {
  root: THREE.Group;
  keyLight: THREE.DirectionalLight;
  setLandingMarker: (x: number, z: number, inBounds: boolean) => void;
  clearLandingMarker: () => void;
  updateLauncherRig: (params: LauncherParams) => void;
  setLauncherVisible: (visible: boolean) => void;
  setNetMeshOpacity: (opacity: number) => void;
  getNetMeshOpacity: () => number;
  applyQualityPreset: (anisotropy: number, shadowRadius: number, maxAnisotropy?: number) => void;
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

  // 0. Non-black tournament atmosphere background + light natural indoor haze + RoomEnvironment IBL
  const arenaBgColor = 0x162033;
  scene.background = new THREE.Color(arenaBgColor);
  scene.fog = new THREE.FogExp2(arenaBgColor, 0.0085);

  if (renderer) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      const envRt = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRt.texture;
      (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = 0.72;
      envScene.dispose();
      pmrem.dispose();
      disposables.push(envRt);
    } catch {
      // Ignore in mocked/headless environments without full WebGL extensions
    }
  }

  // 1. Realistic Broadcast Three-Point Indoor Lighting
  const hemi = new THREE.HemisphereLight(0xeef5ff, 0x2a3b34, 0.9);
  root.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.55);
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

  const rimLight = new THREE.DirectionalLight(0xd4e6ff, 0.62);
  rimLight.position.set(-6.5, 9.8, -5.5);
  root.add(rimLight);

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

  // 4. Courtside Perimeter A-Boards (0.85 m high) casting realistic soft floor shadows
  const aBoardsGroup = new THREE.Group();
  aBoardsGroup.name = 'arena_a_boards';
  const boardH = 0.85;
  const boardDepth = 0.16;
  const boardXSpan = matW + 3.2; // 11.3 m
  const boardZSpan = matL + 3.4; // 18.8 m
  const boardBodyMat = new THREE.MeshStandardMaterial({
    color: 0x13223b,
    roughness: 0.56,
    metalness: 0.12,
  });
  const boardTrimMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    roughness: 0.48,
    metalness: 0.18,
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

  // 6. Stepped Bleachers + Contoured Instanced Spectator Seats (Single InstancedMesh Draw Call)
  const bleachersGroup = new THREE.Group();
  bleachersGroup.name = 'arena_bleachers';
  const riserMat = new THREE.MeshStandardMaterial({
    color: 0x1e2b42,
    roughness: 0.78,
    metalness: 0.08,
  });
  const tierCount = 4;
  const seatPositions: Array<{ x: number; y: number; z: number; rotY: number; color: number }> = [];

  const sideStepGeo = new THREE.BoxGeometry(1.1, 0.55, 22);
  disposables.push(riserMat, sideStepGeo);
  for (const side of [-1, 1] as const) {
    for (let t = 0; t < tierCount; t++) {
      const step = new THREE.Mesh(sideStepGeo, riserMat);
      const sx = side * (7.3 + t * 1.1);
      const sy = 0.275 + t * 0.55;
      step.position.set(sx, sy, 0);
      bleachersGroup.add(step);

      for (let z = -9.5; z <= 9.5; z += 1.0) {
        seatPositions.push({
          x: sx - side * 0.1,
          y: sy + 0.31,
          z,
          rotY: side > 0 ? -Math.PI / 2 : Math.PI / 2,
          color: (Math.round(z) + t) % 3 === 0 ? 0x29487a : 0x3f4c61,
        });
      }
    }
  }

  const endStepGeo = new THREE.BoxGeometry(13.6, 0.55, 1.1);
  disposables.push(endStepGeo);
  for (const endSign of [-1, 1] as const) {
    for (let t = 0; t < tierCount; t++) {
      const step = new THREE.Mesh(endStepGeo, riserMat);
      const sz = endSign * (11.6 + t * 1.1);
      const sy = 0.275 + t * 0.55;
      step.position.set(0, sy, sz);
      bleachersGroup.add(step);

      for (let x = -6.0; x <= 6.0; x += 1.0) {
        seatPositions.push({
          x,
          y: sy + 0.31,
          z: sz - endSign * 0.1,
          rotY: endSign > 0 ? Math.PI : 0,
          color: (Math.round(x) + t) % 3 === 0 ? 0x243f6b : 0x4b586e,
        });
      }
    }
  }

  const seatGeo = buildContouredStadiumSeatGeometry();
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.64,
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
    }
  }
  root.add(ledGroup);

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
    color: 0x334155,
    roughness: 0.36,
    metalness: 0.68,
  });
  const baseGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.08, 20);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.65,
    metalness: 0.38,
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
  disposables.push(postGeo, postMat, baseGeo, baseMat, serveRingGeo, serveRingMat);

  for (const sign of [-1, 1] as const) {
    const xPos = sign * BWF_COURT.DOUBLES_HALF_WIDTH;
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(xPos, BWF_COURT.NET_POST_HEIGHT * 0.5, 0);
    post.castShadow = true;
    root.add(post);

    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(xPos, 0.04, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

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

  return {
    root,
    keyLight,
    setLandingMarker(x: number, z: number, inBounds: boolean) {
      landingMarker.position.set(x, 0.006, z);
      landingMat.color.setHex(inBounds ? 0x22c55e : 0xef4444);
      landingMarker.visible = true;
    },
    clearLandingMarker() {
      landingMarker.visible = false;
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
    applyQualityPreset(anisotropy: number, shadowRadius: number, maxAnisotropy = 8) {
      const effectiveAniso = Math.max(1, Math.min(anisotropy, maxAnisotropy));
      for (const tex of anisotropicTextures) {
        if (tex.anisotropy !== effectiveAniso) {
          tex.anisotropy = effectiveAniso;
          tex.needsUpdate = true;
        }
      }
      keyLight.shadow.radius = shadowRadius;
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
