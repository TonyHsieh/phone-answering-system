import { describe, it, expect } from 'vitest';
import { resolveTunnelMode } from '../scripts/startLiveTunnel.js';

describe('resolveTunnelMode', () => {
  it('uses named Cloudflare tunnel when CLOUDFLARED_TUNNEL_TOKEN and custom PUBLIC_DOMAIN are set', () => {
    const res = resolveTunnelMode(
      { CLOUDFLARED_TUNNEL_TOKEN: 'tok_test_123', PUBLIC_DOMAIN: 'voice.apexservice.cc' },
      3000
    );
    expect(res).toEqual({
      mode: 'named',
      token: 'tok_test_123',
      domain: 'voice.apexservice.cc',
      args: ['tunnel', 'run', '--token', 'tok_test_123'],
    });
  });

  it('throws if CLOUDFLARED_TUNNEL_TOKEN is set without a custom PUBLIC_DOMAIN', () => {
    expect(() =>
      resolveTunnelMode({ CLOUDFLARED_TUNNEL_TOKEN: 'tok_test_123', PUBLIC_DOMAIN: 'localhost:3000' }, 3000)
    ).toThrow(/PUBLIC_DOMAIN/);
    expect(() =>
      resolveTunnelMode(
        { CLOUDFLARED_TUNNEL_TOKEN: 'tok_test_123', PUBLIC_DOMAIN: 'abc-123.trycloudflare.com' },
        3000
      )
    ).toThrow(/PUBLIC_DOMAIN/);
  });

  it('falls back to quick tunnel when CLOUDFLARED_TUNNEL_TOKEN is unset', () => {
    const res = resolveTunnelMode({ PUBLIC_DOMAIN: 'localhost:3000' }, 3000);
    expect(res).toEqual({
      mode: 'quick',
      args: ['tunnel', '--url', 'http://localhost:3000'],
    });
  });
});
