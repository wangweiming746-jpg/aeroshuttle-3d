import { describe, expect, it } from 'vitest';
import { resolveDefaultServerUrl } from '../net/networkTransport.js';

describe('Client WebSocket URL Auto-Resolution', () => {
  it('prioritizes explicit VITE_WS_URL when configured', () => {
    expect(
      resolveDefaultServerUrl({
        viteWsUrl: 'https://api.example.com'.replace('https://', 'wss://'),
        isProd: true,
        location: { protocol: 'https:', host: 'play.example.com', hostname: 'play.example.com', port: '' },
      }),
    ).toBe('wss://api.example.com');
  });

  it('derives same-origin wss:// and ws:// in production or non-5173 hosts', () => {
    expect(
      resolveDefaultServerUrl({
        viteWsUrl: '',
        isProd: true,
        location: {
          protocol: 'https:',
          host: 'aeroshuttle.onrender.com',
          hostname: 'aeroshuttle.onrender.com',
          port: '',
        },
      }),
    ).toBe('wss://aeroshuttle.onrender.com');

    expect(
      resolveDefaultServerUrl({
        viteWsUrl: '',
        isProd: true,
        location: {
          protocol: 'http:',
          host: '192.168.1.42:2567',
          hostname: '192.168.1.42',
          port: '2567',
        },
      }),
    ).toBe('ws://192.168.1.42:2567');

    expect(
      resolveDefaultServerUrl({
        viteWsUrl: '',
        isProd: false,
        location: {
          protocol: 'https:',
          host: 'abc.trycloudflare.com',
          hostname: 'abc.trycloudflare.com',
          port: '',
        },
      }),
    ).toBe('wss://abc.trycloudflare.com');
  });

  it('keeps local & LAN dev default port 2567 when running on Vite port 5173', () => {
    expect(
      resolveDefaultServerUrl({
        viteWsUrl: '',
        isProd: false,
        location: {
          protocol: 'http:',
          host: 'localhost:5173',
          hostname: 'localhost',
          port: '5173',
        },
      }),
    ).toBe('ws://localhost:2567');

    expect(
      resolveDefaultServerUrl({
        viteWsUrl: '',
        isProd: false,
        location: {
          protocol: 'http:',
          host: '192.168.1.42:5173',
          hostname: '192.168.1.42',
          port: '5173',
        },
      }),
    ).toBe('ws://192.168.1.42:2567');
  });

  it('falls back to ws://localhost:2567 outside browser contexts', () => {
    expect(resolveDefaultServerUrl({ viteWsUrl: undefined, isProd: true, location: undefined })).toBe(
      'ws://localhost:2567',
    );
  });
});
