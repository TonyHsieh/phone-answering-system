import { describe, it, expect, afterEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';
import { EnvSchema, EnvConfig } from '../src/config/env.js';

function makeEnv(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return EnvSchema.parse({
    NODE_ENV: 'test',
    ADAPTER_MODE: 'mock',
    PUBLIC_DOMAIN: 'example.trycloudflare.com',
    ADMIN_PASSWORD: 'portal-secret-password',
    ...overrides
  });
}

describe('Public CTIA-Compliant Legal Pages (/privacy & /terms)', () => {
  const servers: FastifyInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await s.close();
    }
  });

  it('serves /privacy publicly without Basic Auth even when ADMIN_PASSWORD is set', async () => {
    const env = makeEnv();
    const container = ServiceContainer.createMockContainer(env);
    const tenant = await container.repo.ensureDefaultTenant();
    const server = await buildServer(container, env);
    servers.push(server);
    await server.ready();

    const res = await server.inject({ method: 'GET', url: '/privacy' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<title>Privacy Policy');
    expect(res.body).toContain('<h1>Privacy Policy</h1>');
    expect(res.body).toContain(tenant.businessName.replace(/&/g, '&amp;'));
    expect(res.body).toContain(
      'We do not sell or share your SMS opt-in data or personal information with third parties or affiliates for marketing or promotional purposes.'
    );
    expect(res.body).toContain('href="/terms"');
  });

  it('serves /terms publicly without Basic Auth even when ADMIN_PASSWORD is set', async () => {
    const env = makeEnv();
    const container = ServiceContainer.createMockContainer(env);
    const server = await buildServer(container, env);
    servers.push(server);
    await server.ready();

    const res = await server.inject({ method: 'GET', url: '/terms' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<title>Terms &amp; Conditions');
    expect(res.body).toContain('<h1>Terms &amp; Conditions</h1>');
    expect(res.body).toContain('Message and data rates may apply.');
    expect(res.body).toContain('<strong>Reply STOP to opt out</strong>');
    expect(res.body).toContain('<strong>Reply HELP for help</strong>');
    expect(res.body).toContain('href="/privacy"');
    expect(res.body).toContain('Carriers are not liable for any delayed or undelivered messages.');
  });

  it('falls back safely and escapes HTML when repository throws or returns special characters', async () => {
    const env = makeEnv();
    const container = ServiceContainer.createMockContainer(env);
    container.repo.ensureDefaultTenant = async () => {
      throw new Error('DB offline');
    };
    const server = await buildServer(container, env);
    servers.push(server);
    await server.ready();

    const privacyRes = await server.inject({ method: 'GET', url: '/privacy' });
    expect(privacyRes.statusCode).toBe(200);
    expect(privacyRes.body).toContain('Apex Home &amp; Lawn Care');

    const termsRes = await server.inject({ method: 'GET', url: '/terms' });
    expect(termsRes.statusCode).toBe(200);
    expect(termsRes.body).toContain('Apex Home &amp; Lawn Care Service Alerts');
  });
});
