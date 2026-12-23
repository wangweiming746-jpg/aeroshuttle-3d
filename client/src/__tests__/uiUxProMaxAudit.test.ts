import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrientationGuard } from '../components/OrientationGuard.js';
import { LobbyView } from '../views/LobbyView.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(CLIENT_ROOT, '../..');

describe('UI/UX Pro Max Design System & Accessibility Audit', () => {
  it('persists MASTER.md design system and loads esports + CJK fonts in index.html', () => {
    const masterPath = path.resolve(REPO_ROOT, 'design-system/aeroshuttle-3d/MASTER.md');
    expect(fs.existsSync(masterPath)).toBe(true);
    const master = fs.readFileSync(masterPath, 'utf8');
    expect(master).toContain('AeroShuttle 3D');
    expect(master).toContain('Russo One');
    expect(master).toContain('Chakra Petch');
    expect(master).toContain('#7C3AED');

    const html = fs.readFileSync(path.resolve(CLIENT_ROOT, '../index.html'), 'utf8');
    expect(html).toContain('rel="preconnect"');
    expect(html).toContain('Russo+One');
    expect(html).toContain('Chakra+Petch');
    expect(html).toContain('Noto+Sans+TC');
  });

  it('defines semantic tokens, visible focus, reduced motion, layering & preserves M9.2 CSS contracts', () => {
    const css = fs.readFileSync(path.resolve(CLIENT_ROOT, 'styles.css'), 'utf8');
    expect(css).toContain('--as-font-display:');
    expect(css).toContain('--as-font-ui:');
    expect(css).toContain('--as-focus-ring:');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('rgba(10, 16, 28, 0.48)');
    expect(css).toContain('.touch-overlay-locked');

    // PRO TV strip & Arcade energy dock stay layered above touch overlay (z-index 20)
    const tvMatch = css.match(/\.realistic-tv-strip\s*\{[\s\S]*?z-index:\s*(\d+)/);
    expect(tvMatch).not.toBeNull();
    expect(Number(tvMatch![1])).toBeGreaterThanOrEqual(25);

    const energyMatch = css.match(/\.arcade-energy-dock\s*\{[\s\S]*?z-index:\s*(\d+)/);
    expect(energyMatch).not.toBeNull();
    expect(Number(energyMatch![1])).toBeGreaterThanOrEqual(24);
  });

  it('LobbyView uses dual-mode data attribute, crisp SVG icons, and ARIA pressed/expanded states', () => {
    const html = renderToStaticMarkup(
      React.createElement(LobbyView, {
        onEnterOffline: () => {},
        onEnterOnline: () => {},
        onEnterSandbox: () => {},
      }),
    );
    expect(html).toContain('data-play-mode="REALISTIC"');
    expect(html).toContain('<svg');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('⚙');
    expect(html).not.toContain('📱');
  });

  it('OrientationGuard avoids false-positive on 840x861 desktop window and uses SVG icons on portrait phones', () => {
    try {
      // Simulate desktop non-touch 840x861 narrow window -> must stay hidden
      vi.stubGlobal('window', {
        innerWidth: 840,
        innerHeight: 861,
        matchMedia: () => ({ matches: false }),
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      vi.stubGlobal('navigator', { maxTouchPoints: 0 });
      const desktopHtml = renderToStaticMarkup(React.createElement(OrientationGuard));
      expect(desktopHtml).toBe('');

      // Simulate narrow portrait phone 390x844 -> renders SVG rotate icon (no emoji)
      vi.stubGlobal('window', {
        innerWidth: 390,
        innerHeight: 844,
        matchMedia: () => ({ matches: true }),
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      vi.stubGlobal('navigator', { maxTouchPoints: 5 });
      const mobileHtml = renderToStaticMarkup(React.createElement(OrientationGuard));
      expect(mobileHtml).toContain('orientation-toast-banner');
      expect(mobileHtml).toContain('<svg');
      expect(mobileHtml).not.toContain('📱↻');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
