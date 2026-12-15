import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerMessage } from '@aeroshuttle/shared';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ConnectionRateLimiter,
  MAX_WS_PAYLOAD_BYTES,
  validateRawPayload,
} from './antiCheat.js';
import { RoomManager, type ClientConnectionHandle } from './roomManager.js';

export interface ServerHealthMetrics {
  status: 'ok';
  uptimeSec: number;
  activeRooms: number;
  connectedPlayers: number;
  physicsLoopActive: boolean;
  avgTickMs: number;
  maxTickMs: number;
}

export interface ServerListenOptions {
  host?: string;
  staticDir?: string | null;
}

export interface AeroShuttleServerInstance {
  port: number;
  staticClientDir: string | null;
  httpServer: http.Server;
  roomManager: RoomManager;
  getHealthMetrics: () => ServerHealthMetrics;
  isPhysicsLoopRunning: () => boolean;
  close: () => Promise<void>;
}

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
};

function parseAllowedOrigins(raw: string | undefined): Set<string> | null {
  if (!raw || raw.trim() === '' || raw.trim() === '*') {
    return null;
  }
  const items = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s.length > 0);
  return items.length > 0 ? new Set(items) : null;
}

function extractRequestHost(headers: http.IncomingHttpHeaders): string | undefined {
  const forwarded = headers['x-forwarded-host'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0 && forwarded[0].trim().length > 0) {
    return forwarded[0].split(',')[0].trim();
  }
  return typeof headers.host === 'string' && headers.host.trim().length > 0
    ? headers.host.trim()
    : undefined;
}

function stripDefaultPort(host: string, protocol: string): string {
  const lower = host.toLowerCase();
  if (protocol === 'http:' && lower.endsWith(':80')) {
    return lower.slice(0, -3);
  }
  if (protocol === 'https:' && lower.endsWith(':443')) {
    return lower.slice(0, -4);
  }
  return lower;
}

export function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  allowedOrigins: Set<string> | null,
): boolean {
  if (!allowedOrigins) {
    return true;
  }
  if (!origin) {
    return false;
  }
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  if (allowedOrigins.has(normalizedOrigin)) {
    return true;
  }
  if (hostHeader) {
    try {
      const parsed = new URL(normalizedOrigin);
      const originHost = stripDefaultPort(parsed.host, parsed.protocol);
      const requestHost = stripDefaultPort(hostHeader.split(',')[0].trim(), parsed.protocol);
      if (originHost.length > 0 && originHost === requestHost) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveStaticClientDir(override?: string | null): string | null {
  if (override === null) {
    return null;
  }
  if (typeof override === 'string') {
    const resolved = path.resolve(override);
    return fs.existsSync(path.join(resolved, 'index.html')) ? resolved : null;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

function getCacheControlForRelPath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/');
  if (
    normalized === 'index.html' ||
    normalized === 'sw.js' ||
    normalized === 'manifest.webmanifest'
  ) {
    return 'no-cache';
  }
  if (normalized.startsWith('assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

function sendStaticFile(
  res: http.ServerResponse,
  filePath: string,
  relPath: string,
  isHead: boolean,
): void {
  const ext = path.extname(filePath).toLowerCase();
  const mime = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl = getCacheControlForRelPath(relPath);
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': content.byteLength,
      'Cache-Control': cacheControl,
    });
    if (isHead) {
      res.end();
    } else {
      res.end(content);
    }
  });
}

export function createAeroShuttleServer(
  requestedPort = Number(process.env.PORT ?? 2567),
  allowedOriginsEnv = process.env.ALLOWED_ORIGINS,
  options?: ServerListenOptions,
): AeroShuttleServerInstance {
  const allowedOrigins = parseAllowedOrigins(allowedOriginsEnv);
  const staticClientDir = resolveStaticClientDir(options?.staticDir);
  const bindHost = options?.host ?? '0.0.0.0';
  const roomManager = new RoomManager();
  let nextClientId = 1;

  const startedAtMs = Date.now();
  let tickSamples = 0;
  let totalTickMs = 0;
  let maxTickMs = 0;
  let loopTimer: ReturnType<typeof setInterval> | null = null;
  let lastMs = Date.now();

  const stopPhysicsLoop = () => {
    if (loopTimer !== null) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
  };

  const syncPhysicsLoop = () => {
    if (roomManager.getRoomCount() > 0) {
      if (loopTimer === null) {
        lastMs = Date.now();
        loopTimer = setInterval(() => {
          if (roomManager.getRoomCount() === 0) {
            stopPhysicsLoop();
            return;
          }
          const now = Date.now();
          const dt = Math.min((now - lastMs) / 1000, 0.05);
          lastMs = now;
          const tStart = performance.now();
          roomManager.tickAll(dt);
          const elapsedMs = performance.now() - tStart;
          tickSamples += 1;
          totalTickMs += elapsedMs;
          if (elapsedMs > maxTickMs) {
            maxTickMs = elapsedMs;
          }
          if (roomManager.getRoomCount() === 0) {
            stopPhysicsLoop();
          }
        }, 8);
      }
    } else {
      stopPhysicsLoop();
    }
  };

  const getHealthMetrics = (): ServerHealthMetrics => ({
    status: 'ok',
    uptimeSec: Number(((Date.now() - startedAtMs) / 1000).toFixed(2)),
    activeRooms: roomManager.getRoomCount(),
    connectedPlayers: roomManager.getConnectedPlayerCount(),
    physicsLoopActive: loopTimer !== null,
    avgTickMs: tickSamples > 0 ? Number((totalTickMs / tickSamples).toFixed(4)) : 0,
    maxTickMs: Number(maxTickMs.toFixed(4)),
  });

  const httpServer = http.createServer((req, res) => {
    const reqOrigin = req.headers.origin;
    const reqHost = extractRequestHost(req.headers);
    if (reqOrigin && (!allowedOrigins || isOriginAllowed(reqOrigin, reqHost, allowedOrigins))) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    } else if (!reqOrigin && !allowedOrigins) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const rawUrlPath = (req.url ?? '/').split('?')[0];
    if ((req.method === 'GET' || req.method === 'HEAD') && rawUrlPath === '/health') {
      const payload = JSON.stringify(getHealthMetrics());
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(payload);
      }
      return;
    }

    if (
      staticClientDir &&
      (req.method === 'GET' || req.method === 'HEAD') &&
      !rawUrlPath.startsWith('/api/')
    ) {
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(rawUrlPath);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Bad Request' }));
        return;
      }

      if (decodedPath.includes('\0')) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Bad Request' }));
        return;
      }

      const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      const candidate = path.resolve(staticClientDir, relPath);
      const relative = path.relative(staticClientDir, candidate);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      const isHead = req.method === 'HEAD';
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        sendStaticFile(res, candidate, relPath, isHead);
        return;
      }

      // Strict HTTP 404 for missing /audio/* files — NEVER fall back to SPA index.html
      if (rawUrlPath.startsWith('/audio/') || relPath.startsWith('audio/')) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Audio Not Found' }));
        return;
      }

      if (path.extname(relPath) === '') {
        const fallbackIndex = path.join(staticClientDir, 'index.html');
        if (fs.existsSync(fallbackIndex)) {
          sendStaticFile(res, fallbackIndex, 'index.html', isHead);
          return;
        }
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    verifyClient: (info, done) => {
      if (!allowedOrigins) {
        done(true);
        return;
      }
      const reqHost = extractRequestHost(info.req.headers);
      if (isOriginAllowed(info.origin, reqHost, allowedOrigins)) {
        done(true);
      } else {
        done(false, 403, 'Forbidden Origin');
      }
    },
  });

  wss.on('connection', (ws: WebSocket) => {
    const clientId = `c-${nextClientId++}`;
    const rateLimiter = new ConnectionRateLimiter();
    const handle: ClientConnectionHandle = {
      id: clientId,
      send: (msg: ServerMessage) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      },
    };

    ws.on('message', (raw) => {
      const parsedRes = validateRawPayload(raw.toString());
      if (!parsedRes.ok) {
        handle.send({
          type: 'ROOM_ERROR',
          code: parsedRes.code,
          message: parsedRes.reason,
        });
        return;
      }

      const msg = parsedRes.msg;
      const rate = rateLimiter.consume(msg.type);
      if (!rate.allowed) {
        handle.send({
          type: 'ROOM_ERROR',
          code: 'RATE_LIMITED',
          message: `封包速率超出限制 (違規 ${rate.violationCount}/10)`,
        });
        if (rate.shouldDisconnect) {
          ws.close(1008, 'RATE_LIMITED');
        }
        return;
      }

      if (msg.type === 'PING') {
        const mem = roomManager.getMembership(clientId);
        handle.send({
          type: 'PONG',
          clientTimeMs: msg.clientTimeMs,
          serverTimeMs: Date.now(),
          serverTick: mem ? mem.room.getTick() : 0,
        });
        return;
      }

      if (msg.type === 'CREATE_ROOM') {
        roomManager.createRoom(handle, msg.playerName, msg.options);
        syncPhysicsLoop();
        return;
      }

      if (msg.type === 'JOIN_ROOM') {
        roomManager.joinRoom(handle, msg.roomCode, msg.playerName, msg.reconnectToken);
        syncPhysicsLoop();
        return;
      }

      if (msg.type === 'QUICK_MATCH') {
        roomManager.quickMatch(handle, msg.playerName, msg.options);
        syncPhysicsLoop();
        return;
      }

      const membership = roomManager.getMembership(clientId);
      if (!membership) {
        handle.send({ type: 'ROOM_ERROR', code: 'UNAUTHORIZED_ACTION', message: '尚未加入任何對戰房間' });
        return;
      }

      const { room, slotId } = membership;
      switch (msg.type) {
        case 'CLIENT_SCENE_READY':
          room.handleClientSceneReady(slotId);
          break;
        case 'SERVE':
          room.handleServe(slotId, msg);
          break;
        case 'INPUT':
          room.handleInput(slotId, msg.packet);
          break;
        case 'HIT_CLAIM':
          room.handleHitClaim(slotId, msg.claim);
          break;
        case 'UPDATE_ROOM_SETTINGS':
          room.updateRoomOptions(slotId, msg.options);
          break;
        case 'SWAP_SEAT':
          roomManager.swapClientSeat(clientId, msg.targetSlotId);
          break;
        case 'TOGGLE_READY':
          room.toggleReady(slotId, msg.ready);
          break;
        case 'KICK_PLAYER':
          roomManager.kickClient(clientId, msg.targetSlotId);
          break;
        case 'REQUEST_RESYNC':
          room.handleResync(slotId);
          break;
        case 'PROPOSE_REMATCH':
          room.proposeRematch(slotId);
          break;
        case 'RESPOND_REMATCH':
          room.respondRematch(slotId, msg.accept);
          break;
        case 'LEAVE_ROOM':
          roomManager.detachClient(clientId, true);
          syncPhysicsLoop();
          break;
        case 'REPORT_PING':
          room.updatePlayerPing(slotId, msg.pingMs);
          break;
        case 'REQUEST_CHALLENGE':
          room.handleChallengeRequest(slotId);
          break;
        case 'SKIP_WAIT':
          room.handleSkipWait();
          break;
        case 'DEBUG_EDGE_SHOT':
          room.handleDebugEdgeShot(slotId);
          break;
        case 'FILL_BOTS_AND_START':
          room.fillBotsAndStart(slotId);
          break;
        case 'REMATCH':
          room.handleRematch();
          break;
      }
    });

    ws.on('close', () => {
      roomManager.detachClient(clientId);
      syncPhysicsLoop();
    });
  });

  httpServer.listen(requestedPort, bindHost);

  const instance: AeroShuttleServerInstance = {
    get port(): number {
      const addr = httpServer.address();
      if (addr && typeof addr === 'object') {
        return addr.port;
      }
      return requestedPort;
    },
    staticClientDir,
    httpServer,
    roomManager,
    getHealthMetrics,
    isPhysicsLoopRunning: () => loopTimer !== null,
    close: () =>
      new Promise((resolve, reject) => {
        stopPhysicsLoop();
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          httpServer.closeAllConnections?.();
          httpServer.close((err) => (err ? reject(err) : resolve()));
        });
      }),
  };

  return instance;
}
