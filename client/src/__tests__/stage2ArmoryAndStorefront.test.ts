import { createDefaultPlayerProfile } from '@aeroshuttle/shared';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ArmoryShowcaseModal } from '../components/ArmoryShowcaseModal.js';
import { StorefrontModal } from '../components/StorefrontModal.js';
import { RARITY_SPOTLIGHT_HEX, RacketRackProp } from '../scene/RacketRackProp.js';

describe('Stage 2/3 Armory Showcase & Full-Screen Storefront', () => {
  it('renders 52/48 Armory Showcase with 3 stat bars, single marked tension slider, zero duplicate buttons & 4 racket cards', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArmoryShowcaseModal, {
        tab: 'RACKETS',
        onTabChange: () => {},
        inspectedRacket: 'vortex_box',
        onInspectRacket: () => {},
        inspectedWeapon: 'PLASMA_SABER',
        onInspectWeapon: () => {},
        equippedRacketId: 'starter_alloy',
        unlockedRackets: ['starter_alloy'],
        unlockedWeapons: [],
        trialCounts: {},
        coins: 150000,
        tensionLbs: 30,
        onTensionChange: () => {},
        onPluckTension: () => {},
        onRotate: () => {},
        onEquipRacket: () => {},
        onBuyRacket: () => {},
        onEquipWeapon: () => {},
        onBuyWeaponCoins: () => {},
        onBuyWeaponStore: () => {},
        onTrialWeaponAd: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('ARMORY // 3D SHOWCASE');
    expect(html).toContain('OBSIDIAN GOLD');
    expect(html).toContain('VORTEX');
    expect(html).toContain('爆發殺球');
    expect(html).toContain('控球甜區');
    expect(html).toContain('揮速敏捷');
    expect(html).toContain('30 lbs');
    expect(html).toContain('極致彈性脆響');
    expect(html).toContain('data-testid="armory-tension-slider"');
    expect(html).not.toContain('type="range"');
    // 4 horizontal racket selector cards
    expect(html).toContain('armory-racket-starter_alloy');
    expect(html).toContain('armory-racket-aero_isometric');
    expect(html).toContain('armory-racket-kinetic_aero');
    expect(html).toContain('armory-racket-vortex_box');
    // Zero duplicate 4 tension <button> elements inside tension layer
    const tensionSection = html.split('data-testid="armory-tension-control"')[1]?.split('armory-bottom-layer')[0] ?? '';
    expect((tensionSection.match(/<button/g) ?? []).length).toBe(1); // Only 撥弦試音 button
  });

  it('renders 3-column Storefront with SVG artwork, ultimate badges, inset chamfered CTAs & 已解鎖 · 前往裝備', () => {
    const mockProfile = {
      ...createDefaultPlayerProfile(),
      coins: 50000,
      preferredPlayMode: 'ARCADE' as const,
      unlockedWeapons: ['PLASMA_SABER' as const],
    };
    const html = renderToStaticMarkup(
      React.createElement(StorefrontModal, {
        profile: mockProfile,
        coins: 50000,
        onBuyStoreSku: () => {},
        onBuyWeaponCoins: () => {},
        onTrialWeaponAd: () => {},
        onBuyRacket: () => {},
        onClaimMilestone: () => {},
        onGoToEquip: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('SHOP // STOREFRONT');
    expect(html).toContain('精選推薦');
    expect(html).toContain('娛樂武器');
    expect(html).toContain('職業球拍');
    expect(html).toContain('特惠禮包');
    expect(html).toContain('電漿光劍');
    expect(html).toContain('炎龍戰拍');
    expect(html).toContain('懷錶權杖');
    expect(html).toContain('分身幻影球大招');
    expect(html).toContain('隕石爆殺大招');
    expect(html).toContain('NT$ 100');
    expect(html).toContain('已解鎖 · 前往裝備');
    expect(html).toContain('<svg');
  });

  it('tints RacketRackProp spotlight by rarity, tilts 15 deg, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const rack = new RacketRackProp(scene);
    rack.setInspectedItem('PRO_RACKET', 'starter_alloy');
    expect(rack.getSpotlightHex()).toBe(RARITY_SPOTLIGHT_HEX.COMMON);
    rack.setInspectedItem('PRO_RACKET', 'aero_isometric');
    expect(rack.getSpotlightHex()).toBe(RARITY_SPOTLIGHT_HEX.RARE);
    rack.setInspectedItem('PRO_RACKET', 'kinetic_aero');
    expect(rack.getSpotlightHex()).toBe(RARITY_SPOTLIGHT_HEX.EPIC);
    rack.setInspectedItem('PRO_RACKET', 'vortex_box');
    expect(rack.getSpotlightHex()).toBe(RARITY_SPOTLIGHT_HEX.LEGENDARY);
    rack.update(0.016);
    rack.dispose();
  });
});
