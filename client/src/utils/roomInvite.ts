export interface PingQualityInfo {
  color: 'green' | 'yellow' | 'red';
  dotColorHex: string;
  label: string;
}

export interface ReconnectSessionRecord {
  roomCode: string;
  playerName: string;
  serverUrl: string;
  reconnectToken: string;
  savedAtMs: number;
}

const RECONNECT_STORAGE_KEY = 'aeroshuttle.online.reconnect.v1';

/**
 * Parses ?room=XXXXXX from a browser URL query string.
 */
export function parseRoomCodeFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const cleaned = search.startsWith('?') ? search.slice(1) : search;
    const params = new URLSearchParams(cleaned);
    const raw = params.get('room');
    if (!raw) return null;
    const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return code.length >= 4 && code.length <= 12 ? code : null;
  } catch {
    return null;
  }
}

export function buildRoomInviteUrl(origin: string, pathname: string, roomCode: string): string {
  const cleanCode = roomCode.trim().toUpperCase();
  const baseOrigin = origin.replace(/\/+$/, '');
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${baseOrigin}${cleanPath}?room=${encodeURIComponent(cleanCode)}`;
}

export function getPingQuality(pingMs: number): PingQualityInfo {
  if (pingMs < 80) {
    return { color: 'green', dotColorHex: '#22c55e', label: '極佳' };
  }
  if (pingMs < 180) {
    return { color: 'yellow', dotColorHex: '#eab308', label: '普通' };
  }
  return { color: 'red', dotColorHex: '#ef4444', label: '高延遲' };
}

export function saveReconnectSession(
  record: Omit<ReconnectSessionRecord, 'savedAtMs'>,
  storage: Pick<Storage, 'setItem'> | undefined =
    typeof sessionStorage !== 'undefined' ? sessionStorage : undefined,
): void {
  if (!storage || !record.roomCode || !record.reconnectToken) return;
  try {
    const payload: ReconnectSessionRecord = { ...record, savedAtMs: Date.now() };
    storage.setItem(RECONNECT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function loadReconnectSession(
  storage: Pick<Storage, 'getItem'> | undefined =
    typeof sessionStorage !== 'undefined' ? sessionStorage : undefined,
  maxAgeMs = 15 * 60 * 1000,
): ReconnectSessionRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RECONNECT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReconnectSessionRecord>;
    if (
      typeof parsed.roomCode !== 'string' ||
      typeof parsed.reconnectToken !== 'string' ||
      typeof parsed.playerName !== 'string' ||
      typeof parsed.savedAtMs !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAtMs > maxAgeMs) {
      return null;
    }
    return parsed as ReconnectSessionRecord;
  } catch {
    return null;
  }
}

export function clearReconnectSession(
  storage: Pick<Storage, 'removeItem'> | undefined =
    typeof sessionStorage !== 'undefined' ? sessionStorage : undefined,
): void {
  if (!storage) return;
  try {
    storage.removeItem(RECONNECT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
