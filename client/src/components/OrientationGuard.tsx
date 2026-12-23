import { useEffect, useState } from 'react';
import { detectTouchDevice } from '../input/TouchInputController.js';
import { enterFullscreenLandscape } from '../platform/NativeBridge.js';
import { IconClose, IconRotatePhone } from './UiIcons.js';

function isPortraitTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const touch = detectTouchDevice();
  const narrowPhone = window.innerWidth <= 640;
  return (touch || narrowPhone) && window.innerHeight > window.innerWidth;
}

export function OrientationGuard() {
  const [portrait, setPortrait] = useState<boolean>(() => isPortraitTouchViewport());
  const [dismissed, setDismissed] = useState<boolean>(false);

  useEffect(() => {
    const check = () => {
      const next = isPortraitTouchViewport();
      setPortrait(next);
      if (!next) {
        setDismissed(false);
      }
    };
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  if (!portrait || dismissed) {
    return null;
  }

  return (
    <div className="orientation-toast-banner" role="status" aria-live="polite">
      <span className="orientation-toast-icon" aria-hidden="true">
        <IconRotatePhone size={16} />
      </span>
      <span>建議橫屏全螢幕，雙手操作視野更廣</span>
      <button
        type="button"
        className="btn btn-compact btn-primary"
        onClick={() => {
          void enterFullscreenLandscape();
        }}
      >
        切換橫屏
      </button>
      <button
        type="button"
        className="btn btn-compact"
        onClick={() => setDismissed(true)}
        aria-label="關閉提示"
      >
        <IconClose size={14} />
      </button>
    </div>
  );
}
