import { Capacitor } from '@capacitor/core';

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'double_short';

/**
 * Safe cross-platform bridge wrapping Capacitor Native Plugins (Haptics, StatusBar,
 * ScreenOrientation, App Back Button) with zero-error degradation in web browsers and Node tests.
 */
export function isNativePlatform(): boolean {
  try {
    return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function triggerHaptic(style: HapticStyle = 'medium'): Promise<void> {
  try {
    if (isNativePlatform()) {
      const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
      if (style === 'double_short') {
        await Haptics.impact({ style: ImpactStyle.Light });
        setTimeout(() => {
          void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        }, 48);
        return;
      }
      const mapped =
        style === 'heavy'
          ? ImpactStyle.Heavy
          : style === 'light'
            ? ImpactStyle.Light
            : ImpactStyle.Medium;
      await Haptics.impact({ style: mapped });
      return;
    }
  } catch {
    // Fall through to browser vibrate fallback
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (style === 'double_short') {
        navigator.vibrate([12, 42, 16]);
      } else {
        const ms = style === 'heavy' ? 28 : style === 'light' ? 10 : 18;
        navigator.vibrate(ms);
      }
    }
  } catch {
    // Desktop / restricted browsers silently ignore vibration
  }
}

export async function enterFullscreenLandscape(): Promise<void> {
  try {
    if (isNativePlatform()) {
      const [{ StatusBar }, { ScreenOrientation }] = await Promise.all([
        import('@capacitor/status-bar'),
        import('@capacitor/screen-orientation'),
      ]);
      await StatusBar.hide().catch(() => {});
      await ScreenOrientation.lock({ orientation: 'landscape' }).catch(() => {});
      return;
    }
  } catch {
    // Ignore native unavailability
  }

  try {
    if (typeof document !== 'undefined' && document.documentElement?.requestFullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen().catch(() => {});
    }
    const orient =
      typeof screen !== 'undefined'
        ? (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })
        : undefined;
    if (orient?.lock) {
      await orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Browser gesture/fullscreen restrictions silently ignored
  }
}

export function onHardwareBackButton(handler: () => void): () => void {
  if (!isNativePlatform()) {
    return () => {};
  }
  let removed = false;
  let removeHandle: (() => Promise<void>) | null = null;

  void import('@capacitor/app')
    .then(async ({ App }) => {
      if (removed) return;
      const listener = await App.addListener('backButton', () => {
        handler();
      });
      if (removed) {
        await listener.remove().catch(() => {});
      } else {
        removeHandle = () => listener.remove();
      }
    })
    .catch(() => {});

  return () => {
    removed = true;
    if (removeHandle) {
      void removeHandle().catch(() => {});
    }
  };
}

export function onAppStateChange(handler: (isActive: boolean) => void): () => void {
  if (!isNativePlatform()) {
    return () => {};
  }
  let removed = false;
  let removeHandle: (() => Promise<void>) | null = null;

  void import('@capacitor/app')
    .then(async ({ App }) => {
      if (removed) return;
      const listener = await App.addListener('appStateChange', ({ isActive }) => {
        handler(Boolean(isActive));
      });
      if (removed) {
        await listener.remove().catch(() => {});
      } else {
        removeHandle = () => listener.remove();
      }
    })
    .catch(() => {});

  return () => {
    removed = true;
    if (removeHandle) {
      void removeHandle().catch(() => {});
    }
  };
}

export const NativeBridge = {
  isNativePlatform,
  triggerHaptic,
  enterFullscreenLandscape,
  onHardwareBackButton,
  onAppStateChange,
};
