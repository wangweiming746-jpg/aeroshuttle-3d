import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GameSegmentedControl, GameSlider, GameToggleSwitch } from '../components/GameControls.js';
import { SystemSettingsModal } from '../components/SystemSettingsModal.js';

const CLIENT_ROOT = path.resolve(import.meta.dirname, '..');

describe('Stage 1/3 Commercial Esports Design System & Unified Settings Rewrite', () => {
  it('defines commercial esports palette tokens, chamfer clip-path, blur(18px) & removes scroll cue CSS', () => {
    const css = fs.readFileSync(path.resolve(CLIENT_ROOT, 'styles.css'), 'utf8');
    expect(css).toContain('#00E5FF');
    expect(css).toContain('#FFB800');
    expect(css).toContain('#FF3D2E');
    expect(css).toContain('rgba(9, 14, 26, 0.88)');
    expect(css).toContain('--as-panel-blur: 18px');
    expect(css).toContain('clip-path:');
    expect(css).not.toContain('.settings-scroll-cue');
  });

  it('renders custom GameSlider, GameSegmentedControl & GameToggleSwitch with zero native range inputs', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        React.createElement(GameSlider, {
          value: 0.75,
          ariaLabel: '主音量',
          valueLabel: '75%',
          testId: 'settings-volume-slider',
          onChange: () => {},
        }),
        React.createElement(GameSegmentedControl, {
          ariaLabel: '賽制',
          value: 'singles',
          options: [
            { value: 'singles', label: '1v1 單打' },
            { value: 'doubles', label: '2v2 雙打' },
          ],
          onChange: () => {},
        }),
        React.createElement(GameToggleSwitch, {
          checked: true,
          ariaLabel: '打擊震動',
          onChange: () => {},
        }),
      ),
    );
    expect(html).not.toContain('type="range"');
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-valuenow="0.75"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('role="radio"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
  });

  it('renders unified Lobby Settings defaulting to AV tab with 3 quality cards, custom slider & 完成設定', () => {
    const html = renderToStaticMarkup(
      React.createElement(SystemSettingsModal, {
        context: 'lobby',
        fps: 60,
        volume: 0.75,
        onVolumeChange: () => {},
        muted: false,
        onMutedChange: () => {},
        qualityTier: 'BALANCED',
        onQualityTierChange: () => {},
        inputPref: 'auto',
        onInputPrefChange: () => {},
        onApplyAndReturn: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('SETTINGS // SYSTEM CONFIG');
    expect(html).toContain('data-testid="settings-panel-av"');
    expect(html).toContain('data-testid="settings-volume-slider"');
    expect(html).toContain('settings-quality-high');
    expect(html).toContain('settings-quality-balanced');
    expect(html).toContain('settings-quality-power_saver');
    expect(html).toContain('完成設定');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('下滑更多設定');
    expect(html).not.toContain('ProRacketShowcase');
  });

  it('renders Offline Match Settings defaulting to MATCH tab with 前往更換球拍 shortcut & 3 footer actions', () => {
    const html = renderToStaticMarkup(
      React.createElement(SystemSettingsModal, {
        context: 'offline',
        fps: 60,
        matchModeBadge: '1V1',
        volume: 0.75,
        onVolumeChange: () => {},
        muted: false,
        onMutedChange: () => {},
        qualityTier: 'BALANCED',
        onQualityTierChange: () => {},
        onGoToWorkshop: () => {},
        onRestartMatch: () => {},
        onReturnToLobby: () => {},
        onApplyAndReturn: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('1V1');
    expect(html).toContain('data-testid="settings-panel-match"');
    expect(html).toContain('前往更換球拍');
    expect(html).toContain('返回大廳');
    expect(html).toContain('重開本局');
    expect(html).toContain('套用並返回對戰');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('下滑更多設定');
  });

  it('renders CAMERA & SYSTEM tabs cleanly with zero native range inputs and redeem banner', () => {
    const camHtml = renderToStaticMarkup(
      React.createElement(SystemSettingsModal, {
        context: 'offline',
        initialTab: 'CAMERA',
        fps: 60,
        volume: 0.75,
        onVolumeChange: () => {},
        muted: false,
        onMutedChange: () => {},
        qualityTier: 'BALANCED',
        onQualityTierChange: () => {},
        onApplyAndReturn: () => {},
        onClose: () => {},
      }),
    );
    expect(camHtml).toContain('data-testid="settings-panel-camera"');
    expect(camHtml).toContain('打擊震動');
    expect(camHtml).toContain('role="switch"');

    const sysHtml = renderToStaticMarkup(
      React.createElement(SystemSettingsModal, {
        context: 'lobby',
        initialTab: 'SYSTEM',
        fps: 60,
        volume: 0.75,
        onVolumeChange: () => {},
        muted: false,
        onMutedChange: () => {},
        qualityTier: 'BALANCED',
        onQualityTierChange: () => {},
        redeemInput: '',
        onRedeemInputChange: () => {},
        onRedeemSubmit: () => {},
        onEnterSandbox: () => {},
        onApplyAndReturn: () => {},
        onClose: () => {},
      }),
    );
    expect(sysHtml).toContain('data-testid="redeem-code-section"');
    expect(sysHtml).toContain('data-testid="lobby-lab-drawer"');
    expect(sysHtml).not.toContain('後門');
    expect(sysHtml).not.toContain('作弊');
  });
});
