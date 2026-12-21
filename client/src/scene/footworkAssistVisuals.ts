import type { Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';
import type { FootworkAssistOutput, ReachZone } from '../assist/footworkAssist.js';

export type LandingIndicatorStyle = 'soft_realistic' | 'shadow_only';

const LANDING_STYLE_STORAGE_KEY = 'aeroshuttle.landingIndicatorStyle';

export function loadLandingIndicatorStyle(): LandingIndicatorStyle {
  if (typeof window === 'undefined') return 'soft_realistic';
  try {
    const raw = window.localStorage.getItem(LANDING_STYLE_STORAGE_KEY);
    return raw === 'shadow_only' ? 'shadow_only' : 'soft_realistic';
  } catch {
    return 'soft_realistic';
  }
}

export function saveLandingIndicatorStyle(style: LandingIndicatorStyle): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANDING_STYLE_STORAGE_KEY, style);
  } catch {
    // ignore storage errors
  }
}

const ZONE_HEX: Record<ReachZone, number> = {
  sweet: 0x34d399,
  stretch: 0xfacc15,
  extreme: 0xf87171,
};

function createRadialGlowTexture(innerStop: string, midStop: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, innerStop);
  grad.addColorStop(0.52, midStop);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class FootworkAssistVisuals {
  private readonly root = new THREE.Group();
  private landingStyle: LandingIndicatorStyle = loadLandingIndicatorStyle();
  private pulseClock = 0;

  // 1. Soft radial gradient landing aura + gentle inner ripple (shown ONLY when t_remaining <= 0.60 s)
  private readonly landingGlowMesh: THREE.Mesh;
  private readonly landingGlowMat: THREE.MeshBasicMaterial;
  private readonly optimalGlowMesh: THREE.Mesh;
  private readonly optimalGlowMat: THREE.MeshBasicMaterial;

  // 2. Real Shuttle Ground Contact Shadow directly beneath (shuttle.x, 0.005, shuttle.z)
  private readonly groundShadowMesh: THREE.Mesh;
  private readonly groundShadowMat: THREE.MeshBasicMaterial;

  // 3. Soft Base Recovery marker + directional chevron
  private readonly baseTargetMesh: THREE.Mesh;
  private readonly recoveryArrowGroup = new THREE.Group();

  // 4. Split-Step 220 ms contracting timing cue
  private readonly splitCueMesh: THREE.Mesh;
  private readonly splitCueMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    const lightGlowTex = createRadialGlowTexture(
      'rgba(255, 255, 255, 0.88)',
      'rgba(255, 255, 255, 0.25)',
    );
    const shadowTex = createRadialGlowTexture(
      'rgba(2, 6, 23, 0.72)',
      'rgba(2, 6, 23, 0.24)',
    );

    const glowGeo = new THREE.PlaneGeometry(0.95, 0.95);
    this.landingGlowMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      map: lightGlowTex ?? undefined,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.landingGlowMesh = new THREE.Mesh(glowGeo, this.landingGlowMat);
    this.landingGlowMesh.rotation.x = -Math.PI / 2;
    this.landingGlowMesh.position.y = 0.008;
    this.landingGlowMesh.visible = false;

    const optimalGeo = new THREE.PlaneGeometry(1.18, 1.18);
    this.optimalGlowMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      map: lightGlowTex ?? undefined,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.optimalGlowMesh = new THREE.Mesh(optimalGeo, this.optimalGlowMat);
    this.optimalGlowMesh.rotation.x = -Math.PI / 2;
    this.optimalGlowMesh.position.y = 0.009;
    this.optimalGlowMesh.visible = false;

    const shadowGeo = new THREE.PlaneGeometry(0.42, 0.42);
    this.groundShadowMat = new THREE.MeshBasicMaterial({
      color: 0x020617,
      map: shadowTex ?? undefined,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.groundShadowMesh = new THREE.Mesh(shadowGeo, this.groundShadowMat);
    this.groundShadowMesh.rotation.x = -Math.PI / 2;
    this.groundShadowMesh.position.y = 0.005;
    this.groundShadowMesh.visible = false;

    const baseGeo = new THREE.PlaneGeometry(0.66, 0.66);
    const baseMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      map: lightGlowTex ?? undefined,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.baseTargetMesh = new THREE.Mesh(baseGeo, baseMat);
    this.baseTargetMesh.rotation.x = -Math.PI / 2;
    this.baseTargetMesh.position.y = 0.007;
    this.baseTargetMesh.visible = false;

    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.4);
    arrowShape.lineTo(0.14, 0.14);
    arrowShape.lineTo(0.05, 0.18);
    arrowShape.lineTo(0.05, -0.05);
    arrowShape.lineTo(-0.05, -0.05);
    arrowShape.lineTo(-0.05, 0.18);
    arrowShape.lineTo(-0.14, 0.14);
    arrowShape.closePath();

    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    arrowMesh.rotation.x = Math.PI / 2;
    this.recoveryArrowGroup.add(arrowMesh);
    this.recoveryArrowGroup.position.y = 0.011;
    this.recoveryArrowGroup.visible = false;

    const splitGeo = new THREE.RingGeometry(0.84, 0.94, 36);
    this.splitCueMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.splitCueMesh = new THREE.Mesh(splitGeo, this.splitCueMat);
    this.splitCueMesh.rotation.x = -Math.PI / 2;
    this.splitCueMesh.position.y = 0.013;
    this.splitCueMesh.visible = false;

    this.root.add(
      this.groundShadowMesh,
      this.landingGlowMesh,
      this.optimalGlowMesh,
      this.baseTargetMesh,
      this.recoveryArrowGroup,
      this.splitCueMesh,
    );
    scene.add(this.root);
  }

  public setLandingIndicatorStyle(style: LandingIndicatorStyle): void {
    this.landingStyle = style;
    saveLandingIndicatorStyle(style);
  }

  public getLandingIndicatorStyle(): LandingIndicatorStyle {
    return this.landingStyle;
  }

  public hideAll(): void {
    this.landingGlowMesh.visible = false;
    this.landingGlowMat.opacity = 0;
    this.optimalGlowMesh.visible = false;
    this.optimalGlowMat.opacity = 0;
    this.groundShadowMesh.visible = false;
    this.baseTargetMesh.visible = false;
    this.recoveryArrowGroup.visible = false;
    this.splitCueMesh.visible = false;
  }

  public update(params: {
    shuttlePos: Vec3;
    playerPos?: Vec3;
    assist?: FootworkAssistOutput | null;
    myTeamHitLast?: boolean;
    isRallyActive?: boolean;
    overrideLandingPos?: Vec3 | null;
    deltaSec?: number;
  }): void {
    const {
      shuttlePos,
      playerPos,
      assist,
      myTeamHitLast,
      isRallyActive,
      overrideLandingPos,
      deltaSec = 1 / 60,
    } = params;
    this.pulseClock += deltaSec * 6.5;

    // Real ground contact shadow directly under shuttle (active in BOTH 'soft_realistic' and 'shadow_only')
    this.groundShadowMesh.visible = true;
    this.groundShadowMesh.position.set(shuttlePos.x, 0.005, shuttlePos.z);
    const heightClamped = Math.max(0, shuttlePos.y);
    const shadowScale = Math.max(0.45, Math.min(1.65, 0.55 + heightClamped * 0.18));
    this.groundShadowMesh.scale.setScalar(shadowScale);
    this.groundShadowMat.opacity = Math.max(0.16, Math.min(0.76, 0.76 - heightClamped * 0.088));

    // Delayed Soft Landing Glow: ONLY visible within t_remaining <= 0.60 s before landing & inside my half
    const showSoftGlow = this.landingStyle === 'soft_realistic';
    const pred = assist?.prediction;
    const tRem = pred?.flightTimeToLandSec ?? 99;
    const inDelayedWindow = Boolean(
      showSoftGlow &&
        assist &&
        assist.showVisuals &&
        pred &&
        pred.isIncoming &&
        tRem <= 0.6,
    );

    if (inDelayedWindow && pred) {
      const fadeAlpha = Math.max(0, Math.min(1, (0.6 - tRem) / 0.24));
      const pulse = 1.0 - 0.16 * (Math.sin(this.pulseClock) * 0.5 + 0.5);
      const lp = pred.landingPos;
      const op = pred.optimalHitPos;

      this.landingGlowMesh.visible = true;
      this.landingGlowMesh.position.set(lp.x, 0.008, lp.z);
      this.landingGlowMesh.scale.setScalar(0.58 * pulse);
      this.landingGlowMat.opacity = 0.42 * fadeAlpha;

      this.optimalGlowMesh.visible = true;
      this.optimalGlowMesh.position.set(op.x, 0.009, op.z);
      this.optimalGlowMesh.scale.setScalar(1.0 + 0.08 * (1 - fadeAlpha));
      if (assist!.doublesOwnership === 'partner') {
        this.optimalGlowMat.color.setHex(0x38bdf8);
        this.optimalGlowMat.opacity = 0.28 * fadeAlpha;
      } else if (assist!.reachZone) {
        this.optimalGlowMat.color.setHex(ZONE_HEX[assist!.reachZone]);
        this.optimalGlowMat.opacity = 0.54 * fadeAlpha;
      } else {
        this.optimalGlowMat.opacity = 0.4 * fadeAlpha;
      }
    } else if (showSoftGlow && overrideLandingPos && (!assist || assist.showVisuals)) {
      this.landingGlowMesh.visible = true;
      this.landingGlowMesh.position.set(overrideLandingPos.x, 0.008, overrideLandingPos.z);
      this.landingGlowMesh.scale.setScalar(0.65);
      this.landingGlowMat.opacity = 0.45;
      this.optimalGlowMesh.visible = false;
      this.optimalGlowMat.opacity = 0;
    } else {
      this.landingGlowMesh.visible = false;
      this.landingGlowMat.opacity = 0;
      this.optimalGlowMesh.visible = false;
      this.optimalGlowMat.opacity = 0;
    }

    // Subtle soft base recovery glow & arrow
    if (
      showSoftGlow &&
      assist &&
      assist.showVisuals &&
      isRallyActive &&
      (myTeamHitLast || assist.doublesOwnership === 'partner') &&
      playerPos
    ) {
      const bp = assist.baseRecoveryPos;
      const dx = bp.x - playerPos.x;
      const dz = bp.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      this.baseTargetMesh.position.set(bp.x, 0.007, bp.z);
      this.baseTargetMesh.visible = true;

      if (dist > 0.25) {
        this.recoveryArrowGroup.visible = true;
        const nx = dx / dist;
        const nz = dz / dist;
        this.recoveryArrowGroup.position.set(
          playerPos.x + nx * 0.55,
          0.011,
          playerPos.z + nz * 0.55,
        );
        this.recoveryArrowGroup.rotation.y = Math.atan2(nx, nz);
      } else {
        this.recoveryArrowGroup.visible = false;
      }
    } else {
      this.baseTargetMesh.visible = false;
      this.recoveryArrowGroup.visible = false;
    }

    // Split-Step 220 ms contracting halo
    if (assist && assist.showVisuals && assist.splitCueProgress !== null && playerPos) {
      const p = assist.splitCueProgress;
      const scale = 1.0 - p * 0.65;
      this.splitCueMesh.visible = true;
      this.splitCueMesh.position.set(playerPos.x, 0.013, playerPos.z);
      this.splitCueMesh.scale.setScalar(scale);
      this.splitCueMat.color.setHex(p > 0.72 ? 0x4ade80 : 0xfef08a);
      this.splitCueMat.opacity = 0.5 + p * 0.45;
    } else {
      this.splitCueMesh.visible = false;
    }
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const texOwner = m as THREE.Material & { map?: THREE.Texture | null };
          if (texOwner.map) texOwner.map.dispose();
          m.dispose();
        }
      }
    });
    this.root.removeFromParent();
  }
}
