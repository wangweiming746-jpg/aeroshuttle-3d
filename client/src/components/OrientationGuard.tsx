import { useEffect, useState } from 'react';
import { detectTouchDevice } from '../input/TouchInputController.js';
import { enterFullscreenLandscape } from '../platform/NativeBridge.js';

function isPortraitTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const touch = detectTouchDevice();
  const narrow = window.innerWidth <= 960;
  return (touch || narrow) && window.innerHeight > window.innerWidth;
}

export function OrientationGuard() {
  const [portrait, setPortrait] = useState<boolean>(() => isPortraitTouchViewport());

  useEffect(() => {
    const check = () => setPortrait(isPortraitTouchViewport());
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  if (!portrait) {
    return null;
  }

  return (
    <div className="orientation-guard-overlay" role="dialog" aria-label="橫屏遊玩提示">
      <div className="hud-card orientation-guard-card">
        <div className="orientation-icon">📱 ↻</div>
        <h2>請將手機橫置遊玩</h2>
        <p>AeroShuttle 3D 採用橫屏雙手操控設計（左手步法搖桿＋右手三鍵蓄力滑動瞄準）。</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void enterFullscreenLandscape();
          }}
        >
          切換橫屏全螢幕
        </button>
      </div>
    </div>
  );
}
