import * as THREE from 'three';
import { detectTouchDevice } from '../input/TouchInputController.js';

export type GraphicsQualityTier = 'HIGH' | 'BALANCED' | 'POWER_SAVER';

export interface GraphicsQualityPreset {
  tier: GraphicsQualityTier;
  label: string;
  dprCap: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  antialias: boolean;
  maxGhosts: number;
  trailDensity: number;
  vfxEnabled: boolean;
  textureAnisotropy: number;
  shadowRadius: number;
  volumetricLightsEnabled: boolean;
  cameraFlashesEnabled: boolean;
  cameraShakeAllowed: boolean;
}

export const QUALITY_TIER_LABELS: Record<GraphicsQualityTier, string> = {
  HIGH: '高畫質',
  BALANCED: '流暢平衡',
  POWER_SAVER: '省電模式',
};

export const GRAPHICS_QUALITY_PRESETS: Record<GraphicsQualityTier, GraphicsQualityPreset> = {
  HIGH: {
    tier: 'HIGH',
    label: '高畫質 (High)',
    dprCap: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    antialias: true,
    maxGhosts: 40,
    trailDensity: 1.0,
    vfxEnabled: true,
    textureAnisotropy: 8,
    shadowRadius: 2.8,
    volumetricLightsEnabled: true,
    cameraFlashesEnabled: true,
    cameraShakeAllowed: true,
  },
  BALANCED: {
    tier: 'BALANCED',
    label: '流暢平衡 (Balanced)',
    dprCap: 1.75,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    antialias: true,
    maxGhosts: 20,
    trailDensity: 0.7,
    vfxEnabled: true,
    textureAnisotropy: 4,
    shadowRadius: 1.8,
    volumetricLightsEnabled: true,
    cameraFlashesEnabled: true,
    cameraShakeAllowed: true,
  },
  POWER_SAVER: {
    tier: 'POWER_SAVER',
    label: '省電模式 (Power Saver)',
    dprCap: 1.0,
    shadowsEnabled: false,
    shadowMapSize: 0,
    antialias: false,
    maxGhosts: 8,
    trailDensity: 0.4,
    vfxEnabled: false,
    textureAnisotropy: 1,
    shadowRadius: 0,
    volumetricLightsEnabled: false,
    cameraFlashesEnabled: false,
    cameraShakeAllowed: false,
  },
};

const QUALITY_STORAGE_KEY = 'aeroshuttle_graphics_quality_v1';

export function computeEffectivePixelRatio(
  tier: GraphicsQualityTier,
  rawDevicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
): number {
  const safeDpr = Number.isFinite(rawDevicePixelRatio) && rawDevicePixelRatio > 0 ? rawDevicePixelRatio : 1;
  return Math.min(safeDpr, GRAPHICS_QUALITY_PRESETS[tier].dprCap);
}

export function getDefaultGraphicsQuality(isTouch = detectTouchDevice()): GraphicsQualityTier {
  return isTouch ? 'BALANCED' : 'HIGH';
}

export function loadGraphicsQuality(): GraphicsQualityTier {
  if (typeof localStorage === 'undefined') {
    return getDefaultGraphicsQuality();
  }
  try {
    const raw = localStorage.getItem(QUALITY_STORAGE_KEY);
    if (raw === 'HIGH' || raw === 'BALANCED' || raw === 'POWER_SAVER') {
      return raw;
    }
  } catch {
    // ignore storage restriction
  }
  return getDefaultGraphicsQuality();
}

export function saveGraphicsQuality(tier: GraphicsQualityTier): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(QUALITY_STORAGE_KEY, tier);
  } catch {
    // ignore storage restriction
  }
}

export function applyGraphicsQualityToRenderer(
  renderer: THREE.WebGLRenderer,
  keyLight: THREE.DirectionalLight | null,
  tier: GraphicsQualityTier,
  rawDpr?: number,
): GraphicsQualityPreset {
  const preset = GRAPHICS_QUALITY_PRESETS[tier];
  renderer.setPixelRatio(computeEffectivePixelRatio(tier, rawDpr));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = preset.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  if (keyLight) {
    keyLight.castShadow = preset.shadowsEnabled;
    keyLight.shadow.radius = preset.shadowRadius;
    if (preset.shadowsEnabled && preset.shadowMapSize > 0) {
      if (
        keyLight.shadow.mapSize.x !== preset.shadowMapSize ||
        keyLight.shadow.mapSize.y !== preset.shadowMapSize
      ) {
        keyLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
        if (keyLight.shadow.map) {
          keyLight.shadow.map.dispose();
          keyLight.shadow.map = null;
        }
      }
    }
  }
  renderer.shadowMap.needsUpdate = true;
  return preset;
}
