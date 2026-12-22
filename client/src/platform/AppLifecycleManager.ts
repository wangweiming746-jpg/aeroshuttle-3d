import { onAppStateChange } from './NativeBridge.js';

export interface LifecycleEventSource {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  hidden?: boolean;
}

export interface AppLifecycleOptions {
  onBackground: () => void;
  onForeground: () => void;
  doc?: LifecycleEventSource | null;
  win?: LifecycleEventSource | null;
  registerCapacitorAppState?: (handler: (isActive: boolean) => void) => () => void;
}

/**
 * Unified mobile & desktop lifecycle manager:
 * binds visibilitychange, pagehide, blur/focus, and Capacitor appStateChange
 * so switching away immediately pauses simulation/audio and cancels charges,
 * and returning zeroes the first delta frame cleanly.
 */
export class AppLifecycleManager {
  private readonly doc: LifecycleEventSource | null;
  private readonly win: LifecycleEventSource | null;
  private readonly onBackgroundCb: () => void;
  private readonly onForegroundCb: () => void;
  private readonly unsubCap: () => void;
  private isInBackground = false;
  private disposed = false;

  constructor(options: AppLifecycleOptions) {
    this.onBackgroundCb = options.onBackground;
    this.onForegroundCb = options.onForeground;
    this.doc =
      options.doc !== undefined
        ? options.doc
        : typeof document !== 'undefined'
          ? (document as unknown as LifecycleEventSource)
          : null;
    this.win =
      options.win !== undefined
        ? options.win
        : typeof window !== 'undefined'
          ? (window as unknown as LifecycleEventSource)
          : null;

    this.doc?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.win?.addEventListener('pagehide', this.handlePageHide);
    this.win?.addEventListener('blur', this.handleBlur);
    this.win?.addEventListener('focus', this.handleFocus);
    this.win?.addEventListener('pointercancel', this.handlePointerCancel);

    const registerNative = options.registerCapacitorAppState ?? onAppStateChange;
    this.unsubCap = registerNative((isActive) => {
      if (isActive) {
        this.transitionToForeground();
      } else {
        this.transitionToBackground();
      }
    });
  }

  public getIsInBackground(): boolean {
    return this.isInBackground;
  }

  private transitionToBackground(): void {
    if (this.disposed || this.isInBackground) {
      return;
    }
    this.isInBackground = true;
    this.onBackgroundCb();
  }

  private transitionToForeground(): void {
    if (this.disposed || !this.isInBackground) {
      return;
    }
    this.isInBackground = false;
    this.onForegroundCb();
  }

  private readonly handleVisibilityChange = (): void => {
    if (this.doc?.hidden) {
      this.transitionToBackground();
    } else {
      this.transitionToForeground();
    }
  };

  private readonly handlePageHide = (): void => {
    this.transitionToBackground();
  };

  private readonly handleBlur = (): void => {
    this.transitionToBackground();
  };

  private readonly handleFocus = (): void => {
    if (!this.doc?.hidden) {
      this.transitionToForeground();
    }
  };

  private readonly handlePointerCancel = (ev: Event): void => {
    if (this.disposed) return;
    const pe = ev as PointerEvent;
    const hasCoords =
      typeof pe.clientX === 'number' &&
      typeof pe.clientY === 'number' &&
      Number.isFinite(pe.clientX) &&
      Number.isFinite(pe.clientY);
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 720;
    const isNearEdge =
      hasCoords && (pe.clientX <= 32 || pe.clientX >= w - 32 || pe.clientY <= 32 || pe.clientY >= h - 32);
    if (isNearEdge || pe.pointerType === 'touch') {
      // System edge-gesture cancel: immediately pause offline match without losing focus permanently
      this.onBackgroundCb();
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.doc?.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.win?.removeEventListener('pagehide', this.handlePageHide);
    this.win?.removeEventListener('blur', this.handleBlur);
    this.win?.removeEventListener('focus', this.handleFocus);
    this.win?.removeEventListener('pointercancel', this.handlePointerCancel);
    this.unsubCap();
  }
}
