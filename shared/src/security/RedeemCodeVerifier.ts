import {
  REDEEM_HASH_ENTRIES,
  REDEEM_HASH_SALT,
  type RedeemActionId,
  type RedeemHashEntry,
} from './redeemHashes.generated.js';

export { REDEEM_HASH_ENTRIES, REDEEM_HASH_SALT };
export type { RedeemActionId, RedeemHashEntry };

// Standard FIPS 180-4 SHA-256 round constants
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function utf8Bytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0xd800 || code >= 0xe000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      i += 1;
      const next = str.charCodeAt(i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Pure TypeScript FIPS 180-4 synchronous SHA-256 fallback (works in HTTP/WebView/Node/Workers).
 */
export function sha256HexSync(input: string): string {
  const msg = utf8Bytes(input);
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Prefers Web Crypto subtle.digest('SHA-256'), gracefully falls back to pure TS SHA-256.
 */
export async function sha256Hex(input: string): Promise<string> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      const data = utf8Bytes(input);
      const digest = await subtle.digest('SHA-256', data as BufferSource);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch {
    // Fallback to pure TS SHA-256
  }
  return sha256HexSync(input);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function normalizeRedeemCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export interface RedeemVerifyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RedeemVerifierOptions {
  salt?: string;
  entries?: readonly RedeemHashEntry[];
  maxAttempts?: number;
  cooldownMs?: number;
  nowProvider?: () => number;
  storage?: RedeemVerifyStorage | null;
  storageKey?: string;
}

export type RedeemVerifyResult =
  | { ok: true; action: RedeemActionId; label: string }
  | { ok: false; reason: 'EMPTY' | 'INVALID' | 'COOLDOWN'; attemptsLeft: number; cooldownRemainingSec: number };

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_COOLDOWN_MS = 30_000;
const DEFAULT_STORAGE_KEY = 'aeroshuttle.redeemGuard.v1';

interface GuardState {
  failures: number;
  cooldownUntilMs: number;
}

export class RedeemCodeVerifier {
  private readonly salt: string;
  private readonly entries: readonly RedeemHashEntry[];
  private readonly maxAttempts: number;
  private readonly cooldownMs: number;
  private readonly nowProvider: () => number;
  private readonly storage: RedeemVerifyStorage | null;
  private readonly storageKey: string;
  private state: GuardState;

  constructor(opts: RedeemVerifierOptions = {}) {
    this.salt = opts.salt ?? REDEEM_HASH_SALT;
    this.entries = opts.entries ?? REDEEM_HASH_ENTRIES;
    this.maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.nowProvider = opts.nowProvider ?? (() => Date.now());
    this.storageKey = opts.storageKey ?? DEFAULT_STORAGE_KEY;
    this.storage =
      opts.storage !== undefined
        ? opts.storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    this.state = this.loadState();
  }

  private loadState(): GuardState {
    if (!this.storage) return { failures: 0, cooldownUntilMs: 0 };
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return { failures: 0, cooldownUntilMs: 0 };
      const parsed = JSON.parse(raw) as Partial<GuardState>;
      return {
        failures: typeof parsed.failures === 'number' && Number.isFinite(parsed.failures) ? parsed.failures : 0,
        cooldownUntilMs:
          typeof parsed.cooldownUntilMs === 'number' && Number.isFinite(parsed.cooldownUntilMs)
            ? parsed.cooldownUntilMs
            : 0,
      };
    } catch {
      return { failures: 0, cooldownUntilMs: 0 };
    }
  }

  private saveState(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
  }

  public getCooldownRemainingSec(): number {
    const remMs = this.state.cooldownUntilMs - this.nowProvider();
    return remMs > 0 ? Math.ceil(remMs / 1000) : 0;
  }

  public getFailureCount(): number {
    return this.state.failures;
  }

  public async verify(rawCode: string): Promise<RedeemVerifyResult> {
    const now = this.nowProvider();
    if (this.state.cooldownUntilMs > now) {
      return {
        ok: false,
        reason: 'COOLDOWN',
        attemptsLeft: 0,
        cooldownRemainingSec: Math.ceil((this.state.cooldownUntilMs - now) / 1000),
      };
    }
    if (this.state.cooldownUntilMs > 0 && now >= this.state.cooldownUntilMs) {
      this.state.failures = 0;
      this.state.cooldownUntilMs = 0;
      this.saveState();
    }

    const normalized = normalizeRedeemCode(rawCode);
    if (!normalized) {
      return {
        ok: false,
        reason: 'EMPTY',
        attemptsLeft: Math.max(0, this.maxAttempts - this.state.failures),
        cooldownRemainingSec: 0,
      };
    }

    const digest = await sha256Hex(`${this.salt}:${normalized}`);
    let matched: RedeemHashEntry | null = null;
    for (const entry of this.entries) {
      if (constantTimeEqual(digest, entry.sha256)) {
        matched = entry;
      }
    }

    if (matched) {
      this.state.failures = 0;
      this.state.cooldownUntilMs = 0;
      this.saveState();
      return { ok: true, action: matched.action, label: matched.label };
    }

    this.state.failures += 1;
    if (this.state.failures >= this.maxAttempts) {
      this.state.cooldownUntilMs = now + this.cooldownMs;
      this.saveState();
      return {
        ok: false,
        reason: 'COOLDOWN',
        attemptsLeft: 0,
        cooldownRemainingSec: Math.ceil(this.cooldownMs / 1000),
      };
    }

    this.saveState();
    return {
      ok: false,
      reason: 'INVALID',
      attemptsLeft: Math.max(0, this.maxAttempts - this.state.failures),
      cooldownRemainingSec: 0,
    };
  }
}
