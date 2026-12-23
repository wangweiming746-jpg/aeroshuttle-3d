import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BroadcastScoreSummaryModal, HawkEyeVerdictBanner } from '../components/BroadcastModals.js';
import { TouchControlsOverlay } from '../components/TouchControlsOverlay.js';
import { TouchInputController } from '../input/TouchInputController.js';
import { LobbyView } from '../views/LobbyView.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

describe('Stage 3/3 3-Zone Lobby, Unified Broadcast HUD, Fan-Arc Controls & BWF Modals', () => {
  it('renders 3-zone Lobby leaving central viewport open (topbar, left rail, launch card)', () => {
    const html = renderToStaticMarkup(
      React.createElement(LobbyView, {
        onEnterOffline: () => {},
        onEnterOnline: () => {},
        onEnterSandbox: () => {},
      }),
    );
    expect(html).toContain('data-testid="lobby-topbar"');
    expect(html).toContain('data-testid="lobby-left-rail"');
    expect(html).toContain('data-testid="lobby-launch-card"');
    expect(html).toContain('data-testid="lobby-play-btn"');
    expect(html).toContain('裝備工坊');
    expect(html).toContain('巡迴生涯');
    expect(html).toContain('1v1');
    expect(html).toContain('2v2');
  });

  it('removes floating red cancel capsule, renders fan-arc buttons & turns crimson in-place on cancel', () => {
    const ctrl = new TouchInputController(() => 1000);
    ctrl.beginShot(1, 'ATTACK', 700, 320);
    // Swipe up well past cancel threshold
    ctrl.moveShot(1, 700, 140);

    const html = renderToStaticMarkup(
      React.createElement(TouchControlsOverlay, {
        controller: ctrl,
        isServeTurn: false,
        isServePhase: false,
        canRenderChargeBar: true,
        playMode: 'ARCADE',
        ultimateReady: true,
        onUnlockAudio: () => {},
      }),
    );
    expect(html).not.toContain('data-testid="touch-cancel-chip"');
    expect(html).not.toContain('✕ 取消');
    expect(html).toContain('小球');
    expect(html).toContain('高遠/挑');
    expect(html).toContain('起跳');
    expect(html).toContain('touch-fan-ult');
    expect(html).toContain('touch-btn-cancelling');
    expect(html).toContain('放開取消');
  });

  it('renders BWF symmetrical broadcast summary card (3 stats) & slanted Hawk-Eye verdict ruler', () => {
    const intervalHtml = renderToStaticMarkup(
      React.createElement(BroadcastScoreSummaryModal, {
        variant: 'INTERVAL_BREAK',
        gameNumber: 1,
        humanScore: 11,
        aiScore: 9,
        longestRally: 19,
        humanWinners: 6,
        opponentErrors: 5,
        primaryLabel: '繼續比賽',
        onPrimary: () => {},
      }),
    );
    expect(intervalHtml).toContain('BWF TECHNICAL INTERVAL');
    expect(intervalHtml).toContain('data-testid="interval-longest-rally"');
    expect(intervalHtml).toContain('最長多拍');
    expect(intervalHtml).toContain('我方致勝分');
    expect(intervalHtml).toContain('對手失誤數');
    expect(intervalHtml).toContain('繼續比賽');

    const heHtml = renderToStaticMarkup(
      React.createElement(HawkEyeVerdictBanner, {
        challengerLabel: '我方',
        trueInBounds: true,
        callLabel: '壓線 IN',
        absDistanceToLineMm: 18.4,
        overturned: true,
        challengesRemainingAfter: 2,
      }),
    );
    expect(heHtml).toContain('HAWK-EYE IRS');
    expect(heHtml).toContain('IN');
    expect(heHtml).toContain('18.4 mm');
    expect(heHtml).toContain('40 mm');
  });

  it('unifies top-center score bar, hides touch/actions during Challenge/Hawk-Eye & uses slim Arcade beam', () => {
    const viewSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'views/OfflineMatchView.tsx'), 'utf8');
    expect(viewSrc).toContain('className="broadcast-top-bar"');
    expect(viewSrc).toContain('data-testid="broadcast-dynamic-slot"');
    expect(viewSrc).toContain('hud.activeUltimate.remainingSec > 0');
    expect(viewSrc).toContain('broadcast-top-actions');
    expect(viewSrc).toContain('is-slim-beam');
    expect(viewSrc).toContain("(hud.phase === 'SERVE_READY' || hud.phase === 'IN_RALLY')");

    const cssSrc = fs.readFileSync(path.resolve(CLIENT_ROOT, 'styles.css'), 'utf8');
    expect(cssSrc).toContain('rgba(12, 18, 32, 0.58)');
    expect(cssSrc).toContain('.arcade-energy-dock.is-slim-beam');
    expect(cssSrc).toContain('height: 16px');
  });
});
