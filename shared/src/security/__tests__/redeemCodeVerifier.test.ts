import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REDEEM_HASH_ENTRIES,
  REDEEM_HASH_SALT,
  RedeemCodeVerifier,
  sha256Hex,
  sha256HexSync,
  type RedeemActionId,
} from '../RedeemCodeVerifier.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('M9 Offline Salted SHA-256 Redeem Code Security Suite', () => {
  it('1. Matches NIST FIPS 180-4 SHA-256 standard vectors in both sync pure-TS and async WebCrypto', async () => {
    const emptyExpected = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const abcExpected = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

    expect(sha256HexSync('')).toBe(emptyExpected);
    expect(sha256HexSync('abc')).toBe(abcExpected);
    expect(await sha256Hex('')).toBe(emptyExpected);
    expect(await sha256Hex('abc')).toBe(abcExpected);
  });

  it('2. Verifies all 5 synthetic redeem actions and enforces 5-failure -> 30 s cooldown', async () => {
    const salt = 'unit-test-salt-only';
    const syntheticCodes: Array<{ action: RedeemActionId; token: string }> = [
      { action: 'GRANT_COINS_500K', token: 'UNIT-TEST-ALPHA-01' },
      { action: 'UNLOCK_ALL_REAL_RACKETS', token: 'UNIT-TEST-BETA-02' },
      { action: 'UNLOCK_ALL_ARCADE_ARSENAL', token: 'UNIT-TEST-GAMMA-03' },
      { action: 'UNLOCK_FULL_ACCESS_AND_LAB', token: 'UNIT-TEST-DELTA-04' },
      { action: 'RESET_PROFILE', token: 'UNIT-TEST-EPSILON-05' },
    ];
    const entries = syntheticCodes.map((c) => ({
      action: c.action,
      label: c.action,
      sha256: sha256HexSync(`${salt}:${c.token}`),
    }));

    let fakeNow = 1_000_000;
    const mem = new Map<string, string>();
    const verifier = new RedeemCodeVerifier({
      salt,
      entries,
      maxAttempts: 5,
      cooldownMs: 30_000,
      nowProvider: () => fakeNow,
      storage: {
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => {
          mem.set(k, v);
        },
      },
    });

    // Valid tokens match regardless of case/whitespace
    for (const c of syntheticCodes) {
      const ok = await verifier.verify(`  ${c.token.toLowerCase()}  `);
      expect(ok.ok).toBe(true);
      if (ok.ok) expect(ok.action).toBe(c.action);
    }

    // 4 wrong attempts stay INVALID; 5th enters COOLDOWN for 30 s
    for (let i = 1; i <= 4; i++) {
      const r = await verifier.verify(`WRONG-${i}`);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe('INVALID');
        expect(r.attemptsLeft).toBe(5 - i);
      }
    }
    const fifth = await verifier.verify('WRONG-5');
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) {
      expect(fifth.reason).toBe('COOLDOWN');
      expect(fifth.cooldownRemainingSec).toBe(30);
    }

    // Still locked during cooldown even with valid token
    fakeNow += 15_000;
    const during = await verifier.verify(syntheticCodes[0].token);
    expect(during.ok).toBe(false);
    if (!during.ok) {
      expect(during.reason).toBe('COOLDOWN');
      expect(during.cooldownRemainingSec).toBe(15);
    }

    // After 30 s cooldown expires, valid token succeeds cleanly
    fakeNow += 16_000;
    const after = await verifier.verify(syntheticCodes[0].token);
    expect(after.ok).toBe(true);
  });

  it('3. Audits production generated hashes, .gitignore, zero plaintext leaks, and clean UI copy', () => {
    expect(REDEEM_HASH_SALT.length).toBeGreaterThanOrEqual(16);
    expect(REDEEM_HASH_ENTRIES.length).toBe(5);
    for (const entry of REDEEM_HASH_ENTRIES) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toContain('DEV_REDEEM_CODES.local.txt');

    // Read local codes ONLY in memory to assert zero plaintext presence across src trees (never log them!)
    const localFile = path.join(REPO_ROOT, 'DEV_REDEEM_CODES.local.txt');
    expect(fs.existsSync(localFile)).toBe(true);
    const localLines = fs.readFileSync(localFile, 'utf8').split(/\r?\n/);
    const extractedCodes: string[] = [];
    for (const line of localLines) {
      const m = line.match(/:\s*(AS9-[A-Z0-9]{4}-[A-Z0-9]{4})\b/);
      if (m) extractedCodes.push(m[1]);
    }
    expect(extractedCodes.length).toBe(5);

    const srcFiles = [
      ...walkFiles(path.join(REPO_ROOT, 'shared', 'src')),
      ...walkFiles(path.join(REPO_ROOT, 'client', 'src')),
      ...walkFiles(path.join(REPO_ROOT, 'server', 'src')),
    ];
    let leakCount = 0;
    for (const f of srcFiles) {
      const content = fs.readFileSync(f, 'utf8');
      for (const code of extractedCodes) {
        if (content.includes(code)) {
          leakCount += 1;
        }
      }
    }
    expect(leakCount).toBe(0);

    // Ensure settings / views contain zero forbidden wording ("後門", "作弊", "backdoor", "cheat")
    const forbidden = ['後門', '作弊', 'backdoor', 'cheat'];
    for (const rel of ['client/src/views/LobbyView.tsx', 'client/src/views/OfflineMatchView.tsx']) {
      const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').toLowerCase();
      for (const word of forbidden) {
        expect(text).not.toContain(word);
      }
    }
  });
});
