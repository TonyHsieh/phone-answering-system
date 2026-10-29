import { describe, it, expect, vi } from 'vitest';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';
import { PostgresRepository } from '../src/adapters/db/PostgresRepository.js';

describe('Resilience: Gateway handles offline PostgreSQL gracefully', () => {
  it('does not crash when PostgreSQL connection times out or fails', async () => {
    // Point to non-existent postgres port that will immediately fail/timeout
    const deadPostgresUrl = 'postgres://127.0.0.1:54321/nonexistent_db';
    const deadRepo = new PostgresRepository(deadPostgresUrl);

    const container = ServiceContainer.createMockContainer({
      repo: deadRepo
    });

    const server = await buildServer(container);

    // 1. /voice/incoming should succeed without crashing
    const res = await server.inject({
      method: 'POST',
      url: '/voice/incoming',
      payload: { From: '+15559998877' }
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<Stream url="wss://');

    // 2. ensureDefaultTenant should return fallback tenant instead of throwing
    const tenant = await deadRepo.ensureDefaultTenant();
    expect(tenant).toBeDefined();
    expect(tenant.businessName).toBe('Apex Home & Lawn Care');

    await deadRepo.close();
    await server.close();
  });
});
