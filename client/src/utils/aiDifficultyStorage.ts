import { normalizeAiDifficulty, type AiDifficulty } from '@aeroshuttle/shared';

const STORAGE_KEY = 'aeroshuttle_ai_difficulty_v1';

export function loadAiDifficulty(): AiDifficulty {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'INTERMEDIATE';
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return 'INTERMEDIATE';
    return normalizeAiDifficulty(raw);
  } catch {
    return 'INTERMEDIATE';
  }
}

export function saveAiDifficulty(diff: AiDifficulty): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, diff);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}
