import { describe, it, expect } from 'vitest';
import {
  resolveTunnelMode,
  buildCloudflaredEnv,
  isLocalPostgresUrl,
} from '../scripts/startLiveTunnel.js';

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

describe('buildCloudflaredEnv', () => {
  it('strips CLOUDFLARED_TUNNEL_TOKEN so cloudflared does not log it in startup env dump', () => {
    const original = { PATH: '/usr/bin', CLOUDFLARED_TUNNEL_TOKEN: 'secret-token-value' };
    const sanitized = buildCloudflaredEnv(original);
    expect(sanitized.CLOUDFLARED_TUNNEL_TOKEN).toBeUndefined();
    expect(sanitized.PATH).toBe('/usr/bin');
    expect(original.CLOUDFLARED_TUNNEL_TOKEN).toBe('secret-token-value');
  });
});

describe('isLocalPostgresUrl', () => {
  it('detects local 127.0.0.1 and localhost port 5432 URLs only', () => {
    expect(isLocalPostgresUrl('postgres://127.0.0.1:5432/voice_gateway')).toBe(true);
    expect(isLocalPostgresUrl('postgresql://localhost/voice_gateway')).toBe(true);
    expect(isLocalPostgresUrl('postgres://db.example.com:5432/voice_gateway')).toBe(false);
    expect(isLocalPostgresUrl('postgres://127.0.0.1:5433/voice_gateway')).toBe(false);
    expect(isLocalPostgresUrl(undefined)).toBe(false);
    expect(isLocalPostgresUrl('not-a-url')).toBe(false);
  });
});
