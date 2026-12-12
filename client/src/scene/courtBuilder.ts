import {
  BWF_COURT,
  BWF_RULES,
  BWF_SHUTTLE,
  getCourtLines,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { computeLaunchDirection, type LauncherParams } from '../sandbox/launcherConfig.js';
import { computeParabolicNetMeshData, type NetSurfaceGeometryData } from './netGeometry.js';

export interface ArenaObjects {
  root: THREE.Group;
  keyLight: THREE.DirectionalLight;
  setLandingMarker: (x: number, z: number, inBounds: boolean) => void;
  clearLandingMarker: () => void;
  updateLauncherRig: (params: LauncherParams) => void;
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

function createNetGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(20, 24, 28, 0.92)';
    ctx.lineWidth = 2.5;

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
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildBwfArena(scene: THREE.Scene): ArenaObjects {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Stadium PBR Lighting
  const hemi = new THREE.HemisphereLight(0xdce9ff, 0x16241d, 0.72);
  root.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.85);
  keyLight.position.set(5.5, 11.5, 4.0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 30;
  keyLight.shadow.camera.left = -8;
  keyLight.shadow.camera.right = 8;
  keyLight.shadow.camera.top = 9;
  keyLight.shadow.camera.bottom = -9;
  keyLight.shadow.bias = -0.0005;
  root.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xc2dcff, 0.9);
  rimLight.position.set(-6.0, 9.5, -5.0);
  root.add(rimLight);

  // Subtle overhead arena fixtures
  for (const zPos of [-4.0, 4.0]) {
    const fixtureGeo = new THREE.BoxGeometry(2.6, 0.08, 0.45);
    const fixtureMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xf8fafc,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const fixture = new THREE.Mesh(fixtureGeo, fixtureMat);
    fixture.position.set(0, 8.6, zPos);
    root.add(fixture);
    disposables.push(fixtureGeo, fixtureMat);
  }

  // 2. Arena subfloor + outer apron + BWF matte green court mat
  const hallFloorGeo = new THREE.PlaneGeometry(42, 42);
  const hallFloorMat = new THREE.MeshStandardMaterial({
    color: 0x121820,
    roughness: 0.92,
    metalness: 0.05,
  });
  const hallFloor = new THREE.Mesh(hallFloorGeo, hallFloorMat);
  hallFloor.rotation.x = -Math.PI / 2;
  hallFloor.position.y = -0.004;
  hallFloor.receiveShadow = true;
  root.add(hallFloor);
  disposables.push(hallFloorGeo, hallFloorMat);

  const apronW = BWF_COURT.DOUBLES_WIDTH + 3.6;
  const apronL = BWF_COURT.COURT_LENGTH + 4.4;
  const apronGeo = new THREE.PlaneGeometry(apronW, apronL);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x144f38,
    roughness: 0.9,
    metalness: 0.02,
  });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.002;
  apron.receiveShadow = true;
  root.add(apron);
  disposables.push(apronGeo, apronMat);

  const courtGeo = new THREE.PlaneGeometry(BWF_COURT.DOUBLES_WIDTH, BWF_COURT.COURT_LENGTH);
  const courtMat = new THREE.MeshStandardMaterial({
    color: 0x1c724f,
    roughness: 0.88,
    metalness: 0.02,
  });
  const courtMesh = new THREE.Mesh(courtGeo, courtMat);
  courtMesh.rotation.x = -Math.PI / 2;
  courtMesh.position.y = 0;
  courtMesh.receiveShadow = true;
  root.add(courtMesh);
  disposables.push(courtGeo, courtMat);

  // 3. Exact 40 mm BWF white lines generated directly from shared getCourtLines()
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.72,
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

  // 4. Parabolic BWF Net + Folded White Top Tape
  const netData = computeParabolicNetMeshData(64);
  const netGridTex = createNetGridTexture();
  disposables.push(netGridTex);

  const netMeshGeo = buildBufferGeometry(netData.mesh);
  const netMeshMat = new THREE.MeshStandardMaterial({
    map: netGridTex,
    transparent: true,
    alphaTest: 0.15,
    side: THREE.DoubleSide,
    roughness: 0.85,
  });
  const netMesh = new THREE.Mesh(netMeshGeo, netMeshMat);
  netMesh.castShadow = true;
  root.add(netMesh);
  disposables.push(netMeshGeo, netMeshMat);

  const netTapeGeo = buildBufferGeometry(netData.tape);
  const netTapeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const netTape = new THREE.Mesh(netTapeGeo, netTapeMat);
  netTape.castShadow = true;
  root.add(netTape);
  disposables.push(netTapeGeo, netTapeMat);

  // 5. Net Posts at X = ±DOUBLES_HALF_WIDTH with 1.15 m BWF serve height marker band
  const postGeo = new THREE.CylinderGeometry(
    BWF_COURT.NET_POST_RADIUS,
    BWF_COURT.NET_POST_RADIUS,
    BWF_COURT.NET_POST_HEIGHT,
    20,
  );
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.38,
    metalness: 0.72,
  });
  const baseGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.08, 20);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.65,
    metalness: 0.4,
  });
  const serveRingGeo = new THREE.CylinderGeometry(
    BWF_COURT.NET_POST_RADIUS * 1.18,
    BWF_COURT.NET_POST_RADIUS * 1.18,
    0.025,
    20,
  );
  const serveRingMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xca8a04,
    emissiveIntensity: 0.45,
    roughness: 0.4,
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

  // 6. Landing Impact Marker Ring (BWF IN = Emerald, OUT = Red)
  const ringRadius = Math.max(0.08, BWF_SHUTTLE.CORK_RADIUS * 6);
  const landingGeo = new THREE.RingGeometry(ringRadius * 0.65, ringRadius, 32);
  const landingMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
  });
  const landingMarker = new THREE.Mesh(landingGeo, landingMat);
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.position.y = 0.005;
  landingMarker.visible = false;
  root.add(landingMarker);
  disposables.push(landingGeo, landingMat);

  // 7. Pneumatic Shuttle Launcher Stand Indicator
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
    dispose() {
      scene.remove(root);
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
