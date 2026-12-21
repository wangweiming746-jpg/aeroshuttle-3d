import {
  DEFAULT_RACKET_MODEL_ID,
  getRacketSpec,
  type RacketBrand,
  type RacketFrameProfile,
  type RacketModelId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';

const EQUIPPED_RACKET_STORAGE_KEY = 'aeroshuttle.equippedRacketId.v1';

export function loadEquippedRacketId(): RacketModelId {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_RACKET_MODEL_ID;
  }
  try {
    const raw = window.localStorage.getItem(EQUIPPED_RACKET_STORAGE_KEY);
    if (
      raw === 'starter_alloy' ||
      raw === 'vortex_box' ||
      raw === 'kinetic_aero' ||
      raw === 'aero_isometric'
    ) {
      return raw;
    }
  } catch {
    // ignore storage restriction
  }
  return DEFAULT_RACKET_MODEL_ID;
}

export function saveEquippedRacketId(id: RacketModelId): RacketModelId {
  const spec = getRacketSpec(id);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(EQUIPPED_RACKET_STORAGE_KEY, spec.id);
    } catch {
      // ignore storage restriction
    }
  }
  return spec.id;
}

export interface ProRacketBuildOptions {
  detail?: 'full' | 'viewmodel';
  gripType?: 'pu' | 'towel';
  castShadow?: boolean;
}

export interface ProRacketBuildResult {
  group: THREE.Group;
  racketId: RacketModelId;
  frameProfile: RacketFrameProfile;
  brand: RacketBrand;
  hasExternalTJoint: boolean;
  setStringFlash: (alpha: number) => void;
  dispose: () => void;
}

function hexCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/**
 * Generates an isometric badminton head centerline loop in the XY plane centered at (0, 0).
 */
function buildIsometricCenterline(segments = 36): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const rx = 0.102;
  const ry = 0.13;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const xRaw = Math.cos(a) * rx;
    const yRaw = Math.sin(a) * ry;
    // Slight top isometric flattening for authentic modern badminton silhouette
    const isoFlatten = yRaw > 0.075 ? 1 - (yRaw - 0.075) * 1.45 : 1;
    pts.push(new THREE.Vector3(xRaw * (0.93 + 0.07 * isoFlatten), yRaw, 0));
  }
  return pts;
}

/**
 * Returns 2D cross-section ring points (u = in-plane radial thickness, v = out-of-plane depth)
 * distinguishing all 4 industrial racket frame profiles structurally.
 */
function getFrameCrossSection(profile: RacketFrameProfile): Array<[number, number]> {
  switch (profile) {
    case 'alloy_round': {
      // Thick round extruded aluminum tube
      const ring: Array<[number, number]> = [];
      const r = 0.0074;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        ring.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      return ring;
    }
    case 'box_frame': {
      // Rigid chamfered rectangular Box Frame (head-heavy attack power)
      const hw = 0.0056;
      const hd = 0.0086;
      const ch = 0.0018;
      return [
        [hw - ch, hd],
        [hw, hd - ch],
        [hw, -hd + ch],
        [hw - ch, -hd],
        [-hw + ch, -hd],
        [-hw, -hd + ch],
        [-hw, hd - ch],
        [-hw + ch, hd],
      ];
    }
    case 'aero_octagonal': {
      // Ultra-slim sharp octagonal Aero Frame (low aerodynamic drag)
      const hw = 0.0038;
      const hd = 0.0072;
      const cut = 0.0022;
      return [
        [0, hd],
        [hw, hd - cut],
        [hw, -hd + cut],
        [0, -hd],
        [-hw, -hd + cut],
        [-hw, hd - cut],
        [-hw * 0.5, hd - cut * 0.35],
        [hw * 0.5, hd - cut * 0.35],
      ];
    }
    case 'isometric_classic': {
      // Balanced rounded elliptical Isometric Frame
      const ring: Array<[number, number]> = [];
      const rx = 0.0049;
      const ry = 0.0065;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        ring.push([Math.cos(a) * rx, Math.sin(a) * ry]);
      }
      return ring;
    }
  }
}

/**
 * Builds a closed-loop swept BufferGeometry with authentic cross-sectional geometry
 * for Box, Aero Octagonal, Isometric Classic, or Alloy Round frames.
 */
export function buildSweptRacketFrameGeometry(
  profile: RacketFrameProfile,
  pathSegments = 40,
): THREE.BufferGeometry {
  const pathPts = buildIsometricCenterline(pathSegments);
  const cross = getFrameCrossSection(profile);
  const m = cross.length;
  const n = pathPts.length;

  const positions = new Float32Array(n * m * 3);
  const uvs = new Float32Array(n * m * 2);
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const pPrev = pathPts[(i - 1 + n) % n];
    const pCurr = pathPts[i];
    const pNext = pathPts[(i + 1) % n];

    // Tangent in XY plane
    let tx = pNext.x - pPrev.x;
    let ty = pNext.y - pPrev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    tx /= tLen;
    ty /= tLen;

    // In-plane outward normal (XY) and out-of-plane binormal (Z)
    const nx = ty;
    const ny = -tx;

    for (let j = 0; j < m; j++) {
      const [u, v] = cross[j];
      const vIdx = i * m + j;
      positions[vIdx * 3] = pCurr.x + nx * u;
      positions[vIdx * 3 + 1] = pCurr.y + ny * u;
      positions[vIdx * 3 + 2] = v;

      uvs[vIdx * 2] = (i / n) * 4;
      uvs[vIdx * 2 + 1] = j / m;
    }
  }

  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    for (let j = 0; j < m; j++) {
      const jNext = (j + 1) % m;
      const a = i * m + j;
      const b = iNext * m + j;
      const c = iNext * m + jNext;
      const d = i * m + jNext;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createCarbonWeaveTexture(
  primaryColor: number,
  secondaryColor: number,
  accentColor: number,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = hexCss(primaryColor);
  ctx.fillRect(0, 0, 128, 128);

  // Subtle diagonal twill carbon micro-weave
  ctx.fillStyle = hexCss(secondaryColor);
  ctx.globalAlpha = 0.42;
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      if (((x + y) / 8) % 2 === 0) {
        ctx.fillRect(x, y, 4, 4);
      }
    }
  }
  // Thin electroplated racing pinstripe
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = hexCss(accentColor);
  ctx.fillRect(0, 58, 128, 10);
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShaftGradientTexture(
  shaftColor: number,
  accentColor: number,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, hexCss(shaftColor));
  grad.addColorStop(0.38, hexCss(shaftColor));
  grad.addColorStop(0.55, hexCss(accentColor));
  grad.addColorStop(0.75, hexCss(shaftColor));
  grad.addColorStop(1, hexCss(shaftColor));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 256);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillRect(10, 96, 44, 4);
  ctx.fillRect(10, 160, 44, 3);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGripTexture(
  baseColor: number,
  gripType: 'pu' | 'towel',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = hexCss(baseColor);
  ctx.fillRect(0, 0, 128, 256);

  if (gripType === 'towel') {
    // Plush woven terry loop texture
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    for (let y = 0; y < 256; y += 6) {
      for (let x = 0; x < 128; x += 6) {
        if (((x + y) / 6) % 2 === 0) {
          ctx.fillRect(x, y, 3, 3);
        }
      }
    }
  }

  // Spiral wrap seams
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 3;
  for (let y = -128; y < 384; y += 30) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y + 60);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createStringBedStencilTexture(
  stringColor: string,
  stencilColor: string | null,
  glyph: null | 'V' | 'K' | 'A',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 320);
  // Crisp mains & crosses string grid
  ctx.strokeStyle = stringColor;
  ctx.lineWidth = 2.4;
  for (let x = 14; x <= 242; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 8);
    ctx.lineTo(x, 312);
    ctx.stroke();
  }
  for (let y = 14; y <= 306; y += 14) {
    ctx.beginPath();
    ctx.moveTo(8, y);
    ctx.lineTo(248, y);
    ctx.stroke();
  }

  // Original trademark-free brand stencil ink mark
  if (stencilColor && glyph) {
    ctx.save();
    ctx.strokeStyle = stencilColor;
    ctx.fillStyle = stencilColor;
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.88;

    if (glyph === 'V') {
      // VORTEX angular twin chevron
      ctx.beginPath();
      ctx.moveTo(68, 128);
      ctx.lineTo(128, 224);
      ctx.lineTo(188, 128);
      ctx.stroke();
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(96, 122);
      ctx.lineTo(128, 174);
      ctx.lineTo(160, 122);
      ctx.stroke();
    } else if (glyph === 'K') {
      // KINETIC speed slash crest
      ctx.beginPath();
      ctx.moveTo(84, 122);
      ctx.lineTo(84, 224);
      ctx.moveTo(176, 124);
      ctx.lineTo(94, 172);
      ctx.lineTo(178, 222);
      ctx.stroke();
    } else if (glyph === 'A') {
      // AERO balanced delta apex
      ctx.beginPath();
      ctx.moveTo(74, 222);
      ctx.lineTo(128, 118);
      ctx.lineTo(182, 222);
      ctx.moveTo(96, 184);
      ctx.lineTo(160, 184);
      ctx.stroke();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an authentic, trademark-compliant Pro-Tour 3D badminton racket.
 * Coordinates match FirstPersonRacketViewmodel: grip [0..0.18], cone [0.18..0.215],
 * shaft [0.215..0.44], T-joint [0.442], isometric head center [0.574].
 */
export function buildProRacketMesh(
  racketId: RacketModelId = DEFAULT_RACKET_MODEL_ID,
  options: ProRacketBuildOptions = {},
): ProRacketBuildResult {
  const spec = getRacketSpec(racketId);
  const detail = options.detail ?? 'full';
  const gripType = options.gripType ?? spec.gripType;
  const castShadow = options.castShadow ?? detail === 'full';
  const disposables: Array<{ dispose: () => void }> = [];

  const group = new THREE.Group();
  group.name = `pro_racket_${spec.id}`;
  group.userData = {
    racketId: spec.id,
    brand: spec.brand,
    frameProfile: spec.frameProfile,
    hasExternalTJoint: spec.hasExternalTJoint,
  };

  const frameTex = spec.hasCarbonWeave
    ? createCarbonWeaveTexture(spec.colors.framePrimary, spec.colors.frameSecondary, spec.colors.accent)
    : null;
  if (frameTex) disposables.push(frameTex);

  const shaftTex = spec.hasCarbonWeave
    ? createShaftGradientTexture(spec.colors.shaft, spec.colors.accent)
    : null;
  if (shaftTex) disposables.push(shaftTex);

  const gripTex = createGripTexture(spec.colors.grip, gripType);
  if (gripTex) disposables.push(gripTex);

  const stringTex = createStringBedStencilTexture(
    spec.colors.strings,
    spec.colors.stencil,
    spec.stencilGlyph,
  );
  if (stringTex) disposables.push(stringTex);

  const frameMat = new THREE.MeshStandardMaterial({
    color: frameTex ? 0xffffff : spec.colors.framePrimary,
    roughness: spec.frameProfile === 'alloy_round' ? 0.42 : 0.28,
    metalness: spec.frameProfile === 'alloy_round' ? 0.62 : spec.frameProfile === 'aero_octagonal' ? 0.52 : 0.36,
    ...(frameTex ? { map: frameTex } : {}),
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: spec.colors.accent,
    roughness: 0.26,
    metalness: 0.68,
  });
  const shaftMat = new THREE.MeshStandardMaterial({
    color: shaftTex ? 0xffffff : spec.colors.shaft,
    roughness: 0.3,
    metalness: 0.42,
    ...(shaftTex ? { map: shaftTex } : {}),
  });
  const coneMat = new THREE.MeshStandardMaterial({
    color: spec.colors.cone,
    roughness: 0.38,
    metalness: 0.38,
  });
  const gripMat = new THREE.MeshStandardMaterial({
    color: gripTex ? 0xffffff : spec.colors.grip,
    roughness: gripType === 'towel' ? 0.96 : 0.84,
    metalness: 0.0,
    ...(gripTex ? { map: gripTex } : {}),
  });
  const buttMat = new THREE.MeshStandardMaterial({
    color: spec.colors.buttCap,
    roughness: 0.36,
    metalness: 0.48,
  });
  const stringMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: detail === 'viewmodel' ? 0.46 : 0.62,
    side: THREE.DoubleSide,
    depthWrite: false,
    ...(stringTex ? { map: stringTex } : {}),
  });
  disposables.push(frameMat, accentMat, shaftMat, coneMat, gripMat, buttMat, stringMat);

  // 1. Butt Cap Emblem
  const buttGeo = new THREE.CylinderGeometry(0.0155, 0.014, 0.018, 12);
  const buttCap = new THREE.Mesh(buttGeo, buttMat);
  buttCap.name = 'racket_butt_cap';
  buttCap.position.set(0, -0.008, 0);
  group.add(buttCap);
  disposables.push(buttGeo);

  // 2. Spiral-Wrapped Handle Grip (PU / Towel)
  const gripGeo = new THREE.CylinderGeometry(0.013, 0.0148, 0.18, 14);
  const grip = new THREE.Mesh(gripGeo, gripMat);
  grip.name = 'racket_grip';
  grip.position.set(0, 0.09, 0);
  group.add(grip);
  disposables.push(gripGeo);

  // Grip collar tape band
  const bandGeo = new THREE.CylinderGeometry(0.0136, 0.0136, 0.01, 12);
  const band = new THREE.Mesh(bandGeo, accentMat);
  band.position.set(0, 0.178, 0);
  group.add(band);
  disposables.push(bandGeo);

  // 3. Conical Front Cap (slim low-drag cone on Aero frame)
  const coneTopR = spec.frameProfile === 'aero_octagonal' ? 0.0052 : 0.0066;
  const coneHeight = spec.frameProfile === 'aero_octagonal' ? 0.042 : 0.032;
  const coneGeo = new THREE.CylinderGeometry(coneTopR, 0.0128, coneHeight, 12);
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.name = 'racket_cone';
  cone.position.set(0, 0.18 + coneHeight * 0.5, 0);
  group.add(cone);
  disposables.push(coneGeo);

  // 4. Tapered Graphite / Alloy Shaft
  const shaftR =
    spec.frameProfile === 'aero_octagonal'
      ? 0.0033
      : spec.frameProfile === 'alloy_round'
        ? 0.0046
        : 0.0039;
  const shaftGeo = new THREE.CylinderGeometry(shaftR, shaftR * 1.15, 0.23, 10);
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.name = 'racket_shaft';
  shaft.position.set(0, 0.325, 0);
  shaft.castShadow = castShadow;
  group.add(shaft);
  disposables.push(shaftGeo);

  // 5. T-Joint (Visible External Collar for Starter Alloy vs Sculpted Built-In for Rare+)
  if (spec.hasExternalTJoint) {
    const extTGeo = new THREE.BoxGeometry(0.044, 0.022, 0.018);
    const extT = new THREE.Mesh(extTGeo, accentMat);
    extT.name = 'racket_external_t_joint';
    extT.position.set(0, 0.442, 0);
    group.add(extT);
    disposables.push(extTGeo);
  } else {
    const tGeo = new THREE.BoxGeometry(0.032, 0.016, 0.0125);
    const tJoint = new THREE.Mesh(tGeo, accentMat);
    tJoint.name = 'racket_internal_t_joint';
    tJoint.position.set(0, 0.442, 0);
    group.add(tJoint);
    disposables.push(tGeo);
  }

  // 6. Structurally Distinct Swept Frame Head
  const pathSegs = detail === 'viewmodel' ? 32 : 40;
  const headGeo = buildSweptRacketFrameGeometry(spec.frameProfile, pathSegs);
  const headMesh = new THREE.Mesh(headGeo, frameMat);
  headMesh.name = `racket_${spec.frameProfile}`;
  headMesh.position.set(0, 0.574, 0);
  headMesh.castShadow = castShadow;
  group.add(headMesh);
  disposables.push(headGeo);

  // Accent side decals (3 & 9 o'clock) on Rare+ frames
  if (spec.hasCarbonWeave) {
    const decalGeo = new THREE.BoxGeometry(0.0085, 0.056, 0.0115);
    for (const side of [-1, 1] as const) {
      const decal = new THREE.Mesh(decalGeo, accentMat);
      decal.position.set(side * 0.101, 0.574, 0);
      group.add(decal);
    }
    disposables.push(decalGeo);
  }

  // 7. String Bed with Original Brand Stencil Ink
  const stringGeo = new THREE.PlaneGeometry(0.188, 0.242);
  const stringMesh = new THREE.Mesh(stringGeo, stringMat);
  stringMesh.name = 'racket_string_bed';
  stringMesh.position.set(0, 0.574, 0);
  group.add(stringMesh);
  disposables.push(stringGeo);

  const baseOpacity = stringMat.opacity;

  return {
    group,
    racketId: spec.id,
    frameProfile: spec.frameProfile,
    brand: spec.brand,
    hasExternalTJoint: spec.hasExternalTJoint,
    setStringFlash(alpha: number) {
      stringMat.opacity = Math.min(0.92, baseOpacity + Math.max(0, alpha) * 0.35);
    },
    dispose() {
      group.parent?.remove(group);
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
