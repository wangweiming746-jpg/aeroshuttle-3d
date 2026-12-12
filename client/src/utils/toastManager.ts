export type ToastTone = 'info' | 'warning' | 'fault' | 'success';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
  createdAt: number;
}

export type ToastListener = (toast: ToastMessage | null) => void;

export class ToastController {
  private current: ToastMessage | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private listeners = new Set<ToastListener>();

  constructor(private readonly defaultDurationMs = 2000) {}

  public subscribe(listener: ToastListener): () => void {
    this.listeners.add(listener);
    listener(this.current);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getCurrent(): ToastMessage | null {
    return this.current;
  }

  public show(text: string, tone: ToastTone = 'info', durationMs = this.defaultDurationMs): ToastMessage {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const msg: ToastMessage = {
      id: this.nextId++,
      text: text.trim(),
      tone,
      createdAt: Date.now(),
    };
    this.current = msg;
    this.emit();

    const safeDuration = Math.max(200, Math.min(2500, durationMs));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.current = null;
      this.emit();
    }, safeDuration);
    return msg;
  }

  public clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.current !== null) {
      this.current = null;
      this.emit();
    }
  }

  public dispose(): void {
    this.clear();
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }
}
