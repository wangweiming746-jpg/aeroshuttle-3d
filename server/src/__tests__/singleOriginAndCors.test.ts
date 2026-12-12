import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerMessage } from '@aeroshuttle/shared';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createAeroShuttleServer } from '../server.js';

function createTempDistFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroshuttle-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'icons'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><head><title>AeroShuttle Fixture</title></head><body><div id="root"></div></body></html>',
    'utf-8',
  );
  fs.writeFileSync(
    path.join(dir, 'manifest.webmanifest'),
    JSON.stringify({ name: 'AeroShuttle 3D', display: 'fullscreen' }),
    'utf-8',
  );
  fs.writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("install", () => {});', 'utf-8');
  fs.writeFileSync(path.join(dir, 'assets', 'bundle.js'), 'console.log("aeroshuttle");', 'utf-8');
  fs.writeFileSync(path.join(dir, 'icons', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf-8');
  return dir;
}

async function waitListening(server: ReturnType<typeof createAeroShuttleServer>): Promise<void> {
  if (server.httpServer.listening) return;
  await new Promise<void>((resolve) => server.httpServer.once('listening', () => resolve()));
}

async function testWsConnect(
  url: string,
  headers: Record<string, string>,
): Promise<{ ok: boolean; statusCode?: number; pongServerTick?: number }> {
  return await new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;

    const finish = (res: { ok: boolean; statusCode?: number; pongServerTick?: number }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    ws.once('open', () => {
      ws.send(JSON.stringify({ type: 'PING', clientTimeMs: 1234 }));
    });

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      if (msg.type === 'PONG') {
        ws.close();
        finish({ ok: true, pongServerTick: msg.serverTick });
      }
    });

    ws.once('unexpected-response', (_req, res) => {
      ws.terminate();
      finish({ ok: false, statusCode: res.statusCode });
    });

    ws.once('error', () => {
      finish({ ok: false });
    });
  });
}

describe('Single-Origin Static Hosting, /health & Cross-Domain CORS/WS Whitelist', () => {
  it('serves static dist assets, PWA files, SPA fallback, /health, same-origin WS & ALLOWED_ORIGINS', async () => {
    const fixtureDir = createTempDistFixture();
    const srv = createAeroShuttleServer(0, 'https://a.vercel.app/, https://b.example.com', {
      host: '127.0.0.1',
      staticDir: fixtureDir,
    });

    try {
      await waitListening(srv);
      const baseUrl = `http://127.0.0.1:${srv.port}`;
      const wsUrl = `ws://127.0.0.1:${srv.port}`;

      // 1. Root index.html
      const indexRes = await fetch(`${baseUrl}/`);
      expect(indexRes.status).toBe(200);
      expect(indexRes.headers.get('content-type')).toContain('text/html');
      expect(indexRes.headers.get('cache-control')).toBe('no-cache');
      expect(await indexRes.text()).toContain('AeroShuttle Fixture');

      // 2. PWA manifest & Service Worker
      const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
      expect(manifestRes.status).toBe(200);
      expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');
      expect(manifestRes.headers.get('cache-control')).toBe('no-cache');
      expect(await manifestRes.text()).toContain('AeroShuttle 3D');

      const swRes = await fetch(`${baseUrl}/sw.js`);
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('content-type')).toContain('application/javascript');
      expect(swRes.headers.get('cache-control')).toBe('no-cache');

      // 3. Static JS & SVG assets
      const jsRes = await fetch(`${baseUrl}/assets/bundle.js`);
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get('content-type')).toContain('application/javascript');
      expect(jsRes.headers.get('cache-control')).toContain('immutable');

      const svgRes = await fetch(`${baseUrl}/icons/icon.svg`);
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');

      // 4. SPA fallback for non-extension client routes vs 404 for missing static assets & 403 traversal
      const spaRes = await fetch(`${baseUrl}/room/A7K9P2`);
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain('AeroShuttle Fixture');

      const missingAssetRes = await fetch(`${baseUrl}/assets/missing.js`);
      expect(missingAssetRes.status).toBe(404);

      const traversalRes = await fetch(`${baseUrl}/..%2Fpackage.json`);
      expect(traversalRes.status).toBe(403);

      // 5. /health + HTTP CORS whitelist + idle zero-CPU physics check
      await new Promise((r) => setTimeout(r, 40));
      expect(srv.isPhysicsLoopRunning()).toBe(false);

      const healthAllowed = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'https://a.vercel.app' },
      });
      expect(healthAllowed.status).toBe(200);
      expect(healthAllowed.headers.get('access-control-allow-origin')).toBe('https://a.vercel.app');
      const healthJson = (await healthAllowed.json()) as {
        status: string;
        activeRooms: number;
        physicsLoopActive: boolean;
        avgTickMs: number;
      };
      expect(healthJson.status).toBe('ok');
      expect(healthJson.activeRooms).toBe(0);
      expect(healthJson.physicsLoopActive).toBe(false);
      expect(healthJson.avgTickMs).toBe(0);

      const healthSameOrigin = await fetch(`${baseUrl}/health`, {
        headers: { Origin: baseUrl },
      });
      expect(healthSameOrigin.status).toBe(200);
      expect(healthSameOrigin.headers.get('access-control-allow-origin')).toBe(baseUrl);

      const healthEvil = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'https://evil.example.net' },
      });
      expect(healthEvil.status).toBe(200);
      expect(healthEvil.headers.get('access-control-allow-origin')).toBeNull();

      // 6. WebSocket same-origin direct, proxied same-origin (X-Forwarded-Host), whitelisted, and rejected
      const sameOriginWs = await testWsConnect(wsUrl, {
        Origin: `http://127.0.0.1:${srv.port}`,
      });
      expect(sameOriginWs.ok).toBe(true);
      expect(sameOriginWs.pongServerTick).toBe(0);

      const tunnelSameOriginWs = await testWsConnect(wsUrl, {
        Origin: 'https://demo-shuttle.trycloudflare.com',
        'X-Forwarded-Host': 'demo-shuttle.trycloudflare.com',
      });
      expect(tunnelSameOriginWs.ok).toBe(true);

      const whitelistedWs = await testWsConnect(wsUrl, {
        Origin: 'https://b.example.com',
      });
      expect(whitelistedWs.ok).toBe(true);

      const unauthorizedWs = await testWsConnect(wsUrl, {
        Origin: 'https://evil.example.net',
      });
      expect(unauthorizedWs.ok).toBe(false);
      expect(unauthorizedWs.statusCode).toBe(403);

      // 7. Create room via same-origin WS -> activates physics loop; disconnect -> immediately frees room & sleeps loop
      const roomClient = new WebSocket(wsUrl, {
        headers: { Origin: baseUrl },
      });
      const joinedCode = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CREATE_ROOM timed out')), 3000);
        roomClient.once('open', () => {
          roomClient.send(
            JSON.stringify({
              type: 'CREATE_ROOM',
              playerName: 'RenderTester',
              options: {
                presetId: 'BWF_21',
                lineJudgeMode: 'realistic',
                debugEdgeEnabled: false,
                matchMode: 'singles',
              },
            }),
          );
        });
        roomClient.on('message', (data) => {
          const msg = JSON.parse(data.toString()) as ServerMessage;
          if (msg.type === 'ROOM_ERROR') {
            clearTimeout(timer);
            reject(new Error(`ROOM_ERROR: ${msg.message}`));
          } else if (msg.type === 'ROOM_JOINED') {
            clearTimeout(timer);
            resolve(msg.roomCode);
          }
        });
        roomClient.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      expect(joinedCode.length).toBeGreaterThanOrEqual(4);
      expect(srv.isPhysicsLoopRunning()).toBe(true);
      const activeHealth = (await (await fetch(`${baseUrl}/health`)).json()) as {
        activeRooms: number;
        connectedPlayers: number;
        physicsLoopActive: boolean;
      };
      expect(activeHealth.activeRooms).toBe(1);
      expect(activeHealth.connectedPlayers).toBe(1);
      expect(activeHealth.physicsLoopActive).toBe(true);

      const closedPromise = new Promise<void>((resolve) => {
        roomClient.once('close', () => resolve());
      });
      roomClient.close();
      await closedPromise;
      await new Promise((r) => setTimeout(r, 30));

      expect(srv.isPhysicsLoopRunning()).toBe(false);
      const idleAfterLeave = (await (await fetch(`${baseUrl}/health`)).json()) as {
        activeRooms: number;
        connectedPlayers: number;
        physicsLoopActive: boolean;
      };
      expect(idleAfterLeave.activeRooms).toBe(0);
      expect(idleAfterLeave.connectedPlayers).toBe(0);
      expect(idleAfterLeave.physicsLoopActive).toBe(false);
    } finally {
      await srv.close();
      fs.rmSync(fixtureDir, { recursive: true, force: true });
    }
  });
});
