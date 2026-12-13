import { BWF_SHUTTLE, type Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';

export interface ShuttleMeshOptions {
  ghost?: boolean;
  opacity?: number;
}

const CORK_RADIUS = BWF_SHUTTLE.CORK_RADIUS; // 0.0135 m (27.0 mm diameter)
const CORK_CYL_HEIGHT = 0.0105; // 10.5 mm cylindrical micro-taper above hemisphere
const CORK_TOTAL_HEIGHT = CORK_RADIUS + CORK_CYL_HEIGHT; // 0.0240 m (24.0 mm)
const COLLAR_HEIGHT = 0.0032; // 3.2 mm leather collar trim at cork top
const FEATHER_COUNT = BWF_SHUTTLE.FEATHER_COUNT; // 16
const FEATHER_LENGTH = 0.066; // 66.0 mm (BWF 62–70 mm)
const FEATHER_ROOT_RADIUS = 0.0115; // 11.5 mm inner circle
const SKIRT_TIP_RADIUS = 0.032; // 32.0 mm radius -> 64.0 mm skirt diameter (BWF 58–68 mm)
const DR = SKIRT_TIP_RADIUS - FEATHER_ROOT_RADIUS; // 0.0205 m
const FLARE_ANGLE_RAD = Math.asin(DR / FEATHER_LENGTH); // ~18.10 deg
const SKIRT_AXIAL_HEIGHT = Math.sqrt(FEATHER_LENGTH * FEATHER_LENGTH - DR * DR); // 0.0627355 m
const TOTAL_LENGTH = CORK_TOTAL_HEIGHT + SKIRT_AXIAL_HEIGHT; // 0.0867355 m (86.74 mm)

export const BWF_SHUTTLE_GEOM = {
  CORK_RADIUS,
  CORK_DIAMETER: CORK_RADIUS * 2,
  CORK_CYL_HEIGHT,
  CORK_TOTAL_HEIGHT,
  COLLAR_HEIGHT,
  FEATHER_COUNT,
  FEATHER_LENGTH,
  FEATHER_ROOT_RADIUS,
  SKIRT_TIP_RADIUS,
  SKIRT_DIAMETER: SKIRT_TIP_RADIUS * 2,
  FLARE_ANGLE_RAD,
  FLARE_ANGLE_DEG: THREE.MathUtils.radToDeg(FLARE_ANGLE_RAD),
  SKIRT_AXIAL_HEIGHT,
  TOTAL_LENGTH,
  VANE_START: 0.026, // 26 mm along quill
  VANE_MAX_WIDTH: 0.0145, // 14.5 mm max vane width
  SHINGLE_TWIST_RAD: THREE.MathUtils.degToRad(11),
  LOWER_RING_OFFSET: 0.016,
  LOWER_RING_RADIUS: 0.01673,
  UPPER_RING_OFFSET: 0.029,
  UPPER_RING_RADIUS: 0.02098,
  THREAD_DIAMETER: 0.0008,
} as const;

const LOCAL_NOSE_FORWARD = new THREE.Vector3(0, 0, 1);
const _targetDir = new THREE.Vector3();
const _alignQuat = new THREE.Quaternion();
const _spinQuat = new THREE.Quaternion();
const _localZ = new THREE.Vector3(0, 0, 1);
const _worldQuat = new THREE.Quaternion();

function buildCorkLatheGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const hemiSteps = 16;
  for (let i = 0; i <= hemiSteps; i++) {
    const phi = (i / hemiSteps) * (Math.PI * 0.5);
    const r = Math.sin(phi) * CORK_RADIUS;
    const y = CORK_RADIUS * (1 - Math.cos(phi));
    pts.push(new THREE.Vector2(r, y));
  }
  // Cylindrical slight micro-taper from y = 0.0135 to 0.0240 m
  const cylSteps = 4;
  for (let i = 1; i <= cylSteps; i++) {
    const t = i / cylSteps;
    const r = CORK_RADIUS * (1 - 0.05 * t); // 13.5 mm -> 12.825 mm
    const y = CORK_RADIUS + CORK_CYL_HEIGHT * t;
    pts.push(new THREE.Vector2(r, y));
  }
  // Flat closed cork top at y = 0.0240 m
  pts.push(new THREE.Vector2(0, CORK_TOTAL_HEIGHT));
  const geo = new THREE.LatheGeometry(pts, 36);
  geo.computeVertexNormals();
  return geo;
}

function buildCollarLatheGeometry(): THREE.LatheGeometry {
  const yBot = CORK_TOTAL_HEIGHT - COLLAR_HEIGHT;
  const yTop = CORK_TOTAL_HEIGHT;
  const rBotOuter = CORK_RADIUS * (1 - 0.05 * ((yBot - CORK_RADIUS) / CORK_CYL_HEIGHT)) + 0.00025;
  const rTopOuter = CORK_RADIUS * 0.95 + 0.0002;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rBotOuter - 0.0004, yBot),
    new THREE.Vector2(rBotOuter, yBot),
    new THREE.Vector2(rTopOuter, yTop),
    new THREE.Vector2(rTopOuter - 0.0004, yTop),
  ];
  const geo = new THREE.LatheGeometry(pts, 36);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved, asymmetric natural goose-feather vane starting at u = 26 mm along the quill
 * and rounding smoothly to a closed elliptical tip at u = 66 mm.
 * Crosswise camber gives subtle 3D curvature while keeping total skirt Box3 strictly circular ~64 mm.
 */
function buildFeatherVaneGeometry(): THREE.BufferGeometry {
  const uSteps = 12;
  const sSteps = 4; // crosswise samples [-1..+1]
  const uStart = BWF_SHUTTLE_GEOM.VANE_START;
  const uEnd = FEATHER_LENGTH;
  const spanU = uEnd - uStart;

  // Asymmetric total max width = 14.5 mm: trailing edge wider than leading edge
  const maxLeftW = 0.0053;
  const maxRightW = 0.0092;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= uSteps; iu++) {
    const t = iu / uSteps;
    const u = uStart + spanU * t;

    // Asymmetric feather silhouette: rapid flare near root, broad rounded crown tapering cleanly to tip
    const rootEase = Math.pow(Math.sin(Math.min(1, t / 0.32) * Math.PI * 0.5), 0.72);
    const tipTaper = t <= 0.58 ? 1.0 : Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.58) / 0.42, 2.0)));
    const env = t >= 1 ? 0 : rootEase * tipTaper;

    // Strictly bound tangential spread by the 32.0 mm circular skirt envelope so Box3 stays ~64.0 mm
    const radialAtU = FEATHER_ROOT_RADIUS + (u / FEATHER_LENGTH) * DR;
    const safeRadial = radialAtU + 0.0012;
    const circleMaxHalfW =
      safeRadial < SKIRT_TIP_RADIUS - 0.0003
        ? Math.sqrt((SKIRT_TIP_RADIUS - 0.0003) ** 2 - safeRadial ** 2)
        : 0;

    const wL = Math.min(maxLeftW * env, circleMaxHalfW);
    const wR = Math.min(maxRightW * env, circleMaxHalfW);

    // Subtle natural camber; fade camber smoothly near tip so feathers don't protrude radially past 32.0 mm
    const camberScale = t <= 0.65 ? 1.0 : 1.0 - (t - 0.65) / 0.35;
    const quillCurvatureZ = -0.0007 * Math.sin(Math.PI * t) * camberScale;

    for (let is = 0; is <= sSteps; is++) {
      const s = -1 + (2 * is) / sSteps; // -1..+1
      const x = s < 0 ? s * wL : s * wR;
      const camberZ = quillCurvatureZ + 0.0009 * (1 - s * s) * env * camberScale;
      positions.push(x, u, camberZ);
      uvs.push((s + 1) * 0.5, t);
    }
  }

  const rowStride = sSteps + 1;
  for (let iu = 0; iu < uSteps; iu++) {
    for (let is = 0; is < sSteps; is++) {
      const a = iu * rowStride + is;
      const b = a + 1;
      const c = (iu + 1) * rowStride + is;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedural BWF Law 2 Shuttlecock 3D Mesh:
 * - Physical 1.0x SI meters (overall length ~86.74 mm, cork 27.0 mm, skirt 64.0 mm)
 * - Origin (0,0,0) aligns with physics CoM/cork sphere center (GROUND_CONTACT_Y = 0.0135 m)
 * - Cork tip points strictly along local +Z (matching physics noseAxis & noseAxisAndSpinToQuat)
 * - 100% opaque PBR materials for zero alpha-sorting artifacts (optional translucent ghost mode)
 */
export class ShuttlecockMesh {
  public readonly root: THREE.Group;
  public readonly alignmentGroup: THREE.Group;
  public readonly corkMesh: THREE.Mesh;
  public readonly collarMesh: THREE.Mesh;
  public readonly feathers: THREE.Group[] = [];
  public readonly bindingRings: THREE.Mesh[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(options: ShuttleMeshOptions = {}) {
    const isGhost = options.ghost ?? false;
    const opacity = options.opacity ?? (isGhost ? 0.34 : 1);

    this.root = new THREE.Group();
    this.root.name = isGhost ? 'ShuttlecockGhost' : 'ShuttlecockBWF';

    this.alignmentGroup = new THREE.Group();
    this.alignmentGroup.name = 'ForwardAxisAlignment';
    // Canonical build puts cork tip at (0, 0, 0) growing +Y toward skirt (+0.08674 m),
    // shifted so cork sphere center (0, R_cork, 0) sits at (0,0,0).
    // Rotating X = -PI/2 maps canonical -Y (cork tip) -> +Z (physics forward axis)
    // and canonical +Y (feathers/skirt) -> -Z (trailing edge).
    this.alignmentGroup.rotation.x = -Math.PI * 0.5;
    this.root.add(this.alignmentGroup);

    const bodyOffsetGroup = new THREE.Group();
    bodyOffsetGroup.position.y = -CORK_RADIUS;
    this.alignmentGroup.add(bodyOffsetGroup);

    // Opaque PBR materials for match/inspect shuttlecock (zero alpha sorting holes)
    const corkMat = isGhost
      ? new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: Math.min(0.6, opacity * 1.4),
          roughness: 0.4,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: 0xf4f1e8,
          emissive: 0x3b362b,
          emissiveIntensity: 0.16,
          roughness: 0.62,
          metalness: 0.0,
          transparent: false,
          depthWrite: true,
        });

    const collarMat = isGhost
      ? new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xe11d48,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: Math.min(0.65, opacity * 1.5),
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: 0x0f766e,
          roughness: 0.52,
          metalness: 0.0,
          transparent: false,
          depthWrite: true,
        });

    const goldAccentMat = isGhost
      ? collarMat
      : new THREE.MeshStandardMaterial({
          color: 0xd97706,
          roughness: 0.42,
          metalness: 0.15,
          transparent: false,
          depthWrite: true,
        });

    const quillMat = isGhost
      ? new THREE.MeshStandardMaterial({
          color: 0xbae6fd,
          transparent: true,
          opacity,
          roughness: 0.72,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: 0xf3efe4,
          roughness: 0.72,
          metalness: 0.0,
          transparent: false,
          depthWrite: true,
        });

    const vaneMat = isGhost
      ? new THREE.MeshStandardMaterial({
          color: 0xbae6fd,
          transparent: true,
          opacity,
          roughness: 0.8,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: 0xfcfbf7,
          emissive: 0x2b303a,
          emissiveIntensity: 0.12,
          roughness: 0.85,
          metalness: 0.0,
          side: THREE.DoubleSide,
          transparent: false,
          depthWrite: true,
        });

    const threadMat = isGhost
      ? vaneMat
      : new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.9,
          metalness: 0.0,
          side: THREE.DoubleSide,
          transparent: false,
          depthWrite: true,
        });

    this.materials.push(corkMat, collarMat, quillMat, vaneMat, threadMat);
    if (goldAccentMat !== collarMat) {
      this.materials.push(goldAccentMat);
    }

    // 1. Cork Base (LatheGeometry, 36 radial segments)
    const corkGeo = buildCorkLatheGeometry();
    this.geometries.push(corkGeo);
    this.corkMesh = new THREE.Mesh(corkGeo, corkMat);
    this.corkMesh.name = 'CorkBase';
    this.corkMesh.castShadow = !isGhost;
    this.corkMesh.receiveShadow = !isGhost;
    bodyOffsetGroup.add(this.corkMesh);

    // Cork top leather collar ring (3.2 mm height) + slim tournament gold trim line
    const collarGeo = buildCollarLatheGeometry();
    this.geometries.push(collarGeo);
    this.collarMesh = new THREE.Mesh(collarGeo, collarMat);
    this.collarMesh.name = 'CorkCollar';
    this.collarMesh.castShadow = !isGhost;
    bodyOffsetGroup.add(this.collarMesh);

    const trimRingGeo = new THREE.CylinderGeometry(
      CORK_RADIUS * 0.96 + 0.0004,
      CORK_RADIUS * 0.96 + 0.0004,
      0.0009,
      36,
      1,
      true,
    );
    this.geometries.push(trimRingGeo);
    const trimRing = new THREE.Mesh(trimRingGeo, goldAccentMat);
    trimRing.position.y = CORK_TOTAL_HEIGHT - COLLAR_HEIGHT;
    bodyOffsetGroup.add(trimRing);

    // 2. 16 Natural Goose Feathers (Quill + Curved Asymmetric Vane with 11 deg shingle twist)
    // Pre-apply each feather's cone/shingle transform into geometry space so even coarse THREE.Box3
    // (precise=false) reports exact ~64.0 mm circular cross-section without diagonal corner inflation.
    const quillLen = FEATHER_LENGTH - 0.0012; // terminate gracefully inside rounded vane tip
    const baseQuillGeo = new THREE.CylinderGeometry(0.0003, 0.0007, quillLen, 8);
    baseQuillGeo.translate(0, quillLen * 0.5, 0);
    const baseVaneGeo = buildFeatherVaneGeometry();

    const sinFlare = Math.sin(FLARE_ANGLE_RAD);
    const cosFlare = Math.cos(FLARE_ANGLE_RAD);
    const sinTwist = Math.sin(BWF_SHUTTLE_GEOM.SHINGLE_TWIST_RAD);
    const cosTwist = Math.cos(BWF_SHUTTLE_GEOM.SHINGLE_TWIST_RAD);

    const basisMat = new THREE.Matrix4();
    const fullMat = new THREE.Matrix4();
    const xAxis = new THREE.Vector3();
    const yAxis = new THREE.Vector3();
    const zAxis = new THREE.Vector3();

    for (let i = 0; i < FEATHER_COUNT; i++) {
      const theta = (i / FEATHER_COUNT) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      yAxis.set(cosT * sinFlare, cosFlare, sinT * sinFlare).normalize();
      const coneNormalX = cosT * cosFlare;
      const coneNormalY = -sinFlare;
      const coneNormalZ = sinT * cosFlare;

      // Apply 11 deg shingle overlap twist about quill direction yAxis
      xAxis
        .set(
          -sinT * cosTwist + coneNormalX * sinTwist,
          coneNormalY * sinTwist,
          cosT * cosTwist + coneNormalZ * sinTwist,
        )
        .normalize();
      zAxis.crossVectors(xAxis, yAxis).normalize();

      basisMat.makeBasis(xAxis, yAxis, zAxis);
      fullMat.makeTranslation(
        cosT * FEATHER_ROOT_RADIUS,
        CORK_TOTAL_HEIGHT,
        sinT * FEATHER_ROOT_RADIUS,
      );
      fullMat.multiply(basisMat);

      const quillGeo = baseQuillGeo.clone();
      quillGeo.applyMatrix4(fullMat);
      quillGeo.computeVertexNormals();

      const vaneGeo = baseVaneGeo.clone();
      vaneGeo.applyMatrix4(fullMat);
      vaneGeo.computeVertexNormals();
      this.geometries.push(quillGeo, vaneGeo);

      const featherGroup = new THREE.Group();
      featherGroup.name = `feather_${i}`;
      featherGroup.userData.part = 'feather';

      const quillMesh = new THREE.Mesh(quillGeo, quillMat);
      quillMesh.castShadow = !isGhost;
      const vaneMesh = new THREE.Mesh(vaneGeo, vaneMat);
      vaneMesh.castShadow = !isGhost;

      featherGroup.add(quillMesh, vaneMesh);
      this.feathers.push(featherGroup);
      bodyOffsetGroup.add(featherGroup);
    }

    baseQuillGeo.dispose();
    baseVaneGeo.dispose();

    // 3. Two Cotton Thread Binding Rings
    const ringSpecs = [
      {
        name: 'LowerBindingRing',
        yOffset: BWF_SHUTTLE_GEOM.LOWER_RING_OFFSET,
        radius: BWF_SHUTTLE_GEOM.LOWER_RING_RADIUS,
      },
      {
        name: 'UpperBindingRing',
        yOffset: BWF_SHUTTLE_GEOM.UPPER_RING_OFFSET,
        radius: BWF_SHUTTLE_GEOM.UPPER_RING_RADIUS,
      },
    ];

    for (const spec of ringSpecs) {
      const bandGeo = new THREE.CylinderGeometry(
        spec.radius,
        spec.radius,
        BWF_SHUTTLE_GEOM.THREAD_DIAMETER * 1.15,
        32,
        1,
        true,
      );
      this.geometries.push(bandGeo);

      const ringMesh = new THREE.Mesh(bandGeo, threadMat);
      ringMesh.name = spec.name;
      ringMesh.userData.part = 'binding_ring';
      ringMesh.position.y = CORK_TOTAL_HEIGHT + spec.yOffset;
      ringMesh.castShadow = !isGhost;
      this.bindingRings.push(ringMesh);
      bodyOffsetGroup.add(ringMesh);
    }
  }

  /**
   * Uniform scalar scaling ONLY (non-uniform stretch is strictly forbidden).
   */
  public setUniformScale(scale: number): void {
    this.root.scale.setScalar(scale);
  }

  /**
   * Align local +Z cork tip toward world noseAxis and roll about local +Z.
   */
  public applyOrientation(noseAxis: Vec3, axialSpinAngle: number): void {
    applyShuttleOrientation(this.root, noseAxis, axialSpinAngle);
  }

  /**
   * Compute actual world forward direction of cork dome (+Z in mesh local frame).
   */
  public getWorldForward(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(_worldQuat);
    return out.copy(LOCAL_NOSE_FORWARD).applyQuaternion(_worldQuat).normalize();
  }

  public dispose(): void {
    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
    this.root.parent?.remove(this.root);
  }
}

/**
 * Legacy-compatible factory returning the root THREE.Group of a BWF Law 2 ShuttlecockMesh.
 */
export function createShuttlecockGroup(options: ShuttleMeshOptions = {}): THREE.Group {
  return new ShuttlecockMesh(options).root;
}

/**
 * Orient a shuttlecock Object3D so its +Z nose points along noseAxis
 * and apply axial spin roll around local +Z.
 */
export function applyShuttleOrientation(
  obj: THREE.Object3D,
  noseAxis: Vec3,
  axialSpinAngle: number,
): void {
  _targetDir.set(noseAxis.x, noseAxis.y, noseAxis.z);
  if (_targetDir.lengthSq() < 1e-10) {
    _targetDir.set(0, 0, 1);
  } else {
    _targetDir.normalize();
  }
  _alignQuat.setFromUnitVectors(LOCAL_NOSE_FORWARD, _targetDir);
  _spinQuat.setFromAxisAngle(_localZ, axialSpinAngle);
  obj.quaternion.multiplyQuaternions(_alignQuat, _spinQuat);
}
