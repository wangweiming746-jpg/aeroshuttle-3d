export interface AudioPrefs {
  volume: number;
  muted: boolean;
}

const STORAGE_KEY = 'aeroshuttle.audio.v1';
const DEFAULT_PREFS: AudioPrefs = { volume: 0.75, muted: false };

function clampVolume(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return DEFAULT_PREFS.volume;
  return Math.max(0, Math.min(1, Math.round(n * 20) / 20));
}

export function loadAudioPrefs(): AudioPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    return {
      volume: clampVolume(parsed.volume),
      muted: Boolean(parsed.muted),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveAudioPrefs(prefs: AudioPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        volume: clampVolume(prefs.volume),
        muted: Boolean(prefs.muted),
      }),
    );
  } catch {
    // Ignore quota / privacy mode storage failures
  }
}
