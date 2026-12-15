import type { ClientMessage, NetworkStats, ServerMessage } from '@aeroshuttle/shared';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export type SimulatedLatencyMs = 0 | 50 | 100 | 150;

export interface ITransport {
  send: (msg: ClientMessage) => void;
  onMessage: (handler: (msg: ServerMessage) => void) => () => void;
  onStatusChange: (handler: (status: ConnectionStatus) => void) => () => void;
  setSimulatedLatency: (rttMs: SimulatedLatencyMs, jitterMs?: number) => void;
  getSimulatedLatency: () => SimulatedLatencyMs;
  getStats: () => NetworkStats;
  reconnect?: () => void;
  close: () => void;
}

export interface ServerUrlLocationLike {
  protocol?: string;
  host?: string;
  hostname?: string;
  port?: string;
}

export interface ServerUrlResolveContext {
  viteWsUrl?: string;
  isProd?: boolean;
  location?: ServerUrlLocationLike;
}

export function resolveDefaultServerUrl(ctx: ServerUrlResolveContext): string {
  const envUrl = ctx.viteWsUrl?.trim();
  if (envUrl && envUrl.length > 0) {
    return envUrl;
  }
  const loc = ctx.location;
  if (loc && loc.hostname) {
    if (!ctx.isProd && loc.port === '5173') {
      return `ws://${loc.hostname}:2567`;
    }
    const wsProtocol = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    const host =
      loc.host && loc.host.length > 0
        ? loc.host
        : loc.port && loc.port.length > 0
          ? `${loc.hostname}:${loc.port}`
          : loc.hostname;
    return `${wsProtocol}//${host}`;
  }
  return 'ws://localhost:2567';
}

export function getDefaultServerUrl(): string {
  const env = (
    import.meta as unknown as { env?: { VITE_WS_URL?: string; PROD?: boolean } }
  ).env;
  return resolveDefaultServerUrl({
    viteWsUrl: env?.VITE_WS_URL,
    isProd: Boolean(env?.PROD),
    location: typeof window !== 'undefined' ? window.location : undefined,
  });
}

export class WebSocketTransport implements ITransport {
  private readonly url: string;
  private ws: WebSocket | null = null;
  private manuallyClosed = false;
  private reconnectTimerId: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private status: ConnectionStatus = 'connecting';
  private readonly msgHandlers = new Set<(msg: ServerMessage) => void>();
  private readonly statusHandlers = new Set<(status: ConnectionStatus) => void>();

  private simulatedRttMs: SimulatedLatencyMs = 0;
  private simulatedJitterMs = 0;
  private pingTimerId: ReturnType<typeof setInterval> | null = null;
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  private pingMs = 0;
  private jitterMs = 0;
  private lastRttSample = 0;
  private pingsSent = 0;
  private pongsReceived = 0;

  constructor(url: string = getDefaultServerUrl()) {
    this.url = url;
    this.connect(url);
  }

  public reconnect(): void {
    if (this.manuallyClosed) return;
    if (this.reconnectTimerId !== null) {
      clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
    this.reconnectAttempts = 0;
    this.setStatus('connecting');
    this.connect(this.url);
  }

  private setStatus(next: ConnectionStatus): void {
    this.status = next;
    for (const h of this.statusHandlers) {
      h(next);
    }
  }

  private connect(url: string): void {
    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setStatus('connected');
        this.sendPing();
        this.pingTimerId = setInterval(() => this.sendPing(), 1000);
      };

      ws.onmessage = (evt) => {
        let parsed: ServerMessage;
        try {
          parsed = JSON.parse(String(evt.data)) as ServerMessage;
        } catch {
          return;
        }
        const halfDelay = this.computeOneWayDelayMs();
        if (halfDelay <= 0) {
          this.dispatchInbound(parsed);
        } else {
          const tid = setTimeout(() => {
            this.pendingTimers.delete(tid);
            this.dispatchInbound(parsed);
          }, halfDelay);
          this.pendingTimers.add(tid);
        }
      };

      ws.onerror = () => {
        this.setStatus('error');
      };

      ws.onclose = () => {
        if (this.pingTimerId !== null) {
          clearInterval(this.pingTimerId);
          this.pingTimerId = null;
        }
        if (this.status !== 'error') {
          this.setStatus('disconnected');
        }
        if (!this.manuallyClosed && this.reconnectAttempts < 6 && this.reconnectTimerId === null) {
          const delayMs = Math.min(2500, 600 + this.reconnectAttempts * 450);
          this.reconnectAttempts += 1;
          this.reconnectTimerId = setTimeout(() => {
            this.reconnectTimerId = null;
            if (!this.manuallyClosed) {
              this.setStatus('connecting');
              this.connect(this.url);
            }
          }, delayMs);
        }
      };
    } catch {
      this.setStatus('error');
    }
  }

  private dispatchInbound(msg: ServerMessage): void {
    if (msg.type === 'PONG') {
      this.pongsReceived += 1;
      const rtt = Math.max(0, performance.now() - msg.clientTimeMs);
      if (this.lastRttSample > 0) {
        const diff = Math.abs(rtt - this.lastRttSample);
        this.jitterMs = this.jitterMs * 0.75 + diff * 0.25;
      }
      this.lastRttSample = rtt;
      this.pingMs = this.pingMs === 0 ? rtt : this.pingMs * 0.7 + rtt * 0.3;
    }
    for (const h of this.msgHandlers) {
      h(msg);
    }
  }

  private sendPing(): void {
    this.pingsSent += 1;
    this.send({ type: 'PING', clientTimeMs: performance.now() });
  }

  private computeOneWayDelayMs(): number {
    if (this.simulatedRttMs <= 0) {
      return 0;
    }
    const baseHalf = this.simulatedRttMs * 0.5;
    const jitter = (Math.random() - 0.5) * this.simulatedJitterMs;
    return Math.max(0, Math.round(baseHalf + jitter));
  }

  public setSimulatedLatency(rttMs: SimulatedLatencyMs, jitterMs?: number): void {
    this.simulatedRttMs = rttMs;
    this.simulatedJitterMs = jitterMs ?? (rttMs > 0 ? Math.min(18, Math.round(rttMs * 0.12)) : 0);
  }

  public getSimulatedLatency(): SimulatedLatencyMs {
    return this.simulatedRttMs;
  }

  public getStats(): NetworkStats {
    const loss =
      this.pingsSent > 2 ? Math.max(0, (this.pingsSent - this.pongsReceived - 1) / this.pingsSent) : 0;
    return {
      pingMs: Math.round(this.pingMs),
      jitterMs: Math.round(this.jitterMs),
      packetLossRate: Math.min(1, loss),
    };
  }

  public send(msg: ClientMessage): void {
    const raw = JSON.stringify(msg);
    const delay = this.computeOneWayDelayMs();
    const transmit = () => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(raw);
      }
    };
    if (delay <= 0) {
      transmit();
    } else {
      const tid = setTimeout(() => {
        this.pendingTimers.delete(tid);
        transmit();
      }, delay);
      this.pendingTimers.add(tid);
    }
  }

  public onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }

  public onStatusChange(handler: (status: ConnectionStatus) => void): () => void {
    this.statusHandlers.add(handler);
    handler(this.status);
    return () => this.statusHandlers.delete(handler);
  }

  public close(): void {
    this.manuallyClosed = true;
    if (this.reconnectTimerId !== null) {
      clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
    if (this.pingTimerId !== null) {
      clearInterval(this.pingTimerId);
      this.pingTimerId = null;
    }
    for (const tid of this.pendingTimers) {
      clearTimeout(tid);
    }
    this.pendingTimers.clear();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
