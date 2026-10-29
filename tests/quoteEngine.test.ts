import { describe, it, expect } from 'vitest';
import { QuoteEngine } from '../src/core/quoteEngine.js';
import { MockRepository } from '../src/adapters/mock/MockRepository.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';

describe('QuoteEngine', () => {
  it('generates a mathematically correct two-tier quote with cryptographic magic token', async () => {
    const repo = new MockRepository();
    const queue = new MockQueueService();
    const engine = new QuoteEngine(repo, queue);

    const validPayload = {
      serviceType: 'Lawn Aeration & Overseeding',
      scopeDescription: 'Front and back lawn core aeration followed by premium Kentucky Bluegrass overseeding.',
      laborHoursEstimate: 3.5,
      materialsEstimate: 120.0,
      riskFactor: 1.15,
      reasoningJustification: 'Standard yard size, clay soil condition requires heavy tines.',
      lineItems: [
        { title: 'Core Aeration Service', description: 'Double-pass mechanical aeration', amount: 280.0 },
        { title: 'Grass Seed Application', description: '50 lbs premium certified seed', amount: 165.0 },
        { title: 'Starter Fertilizer', description: 'High-phosphorus root development fertilizer', amount: 75.0 }
      ]
    };

    const quote = await engine.generateTwoTierQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000002',
      rawPayload: validPayload,
      laborRateHourly: 95.0
    });

    // Check Tier 1 Internal COGS: (3.5 * 95 + 120) * 1.15 = (332.5 + 120) * 1.15 = 452.5 * 1.15 = 520.375 -> 520.38
    expect(quote.internalCostEstimate).toBe(520.38);

    // Check Tier 2 Customer Total: 280 + 165 + 75 = 520.00
    expect(quote.totalQuotedPrice).toBe(520.0);

    // Magic token check
    expect(quote.magicToken).toHaveLength(64); // 32 bytes hex
    expect(quote.magicTokenExpiresAt.getTime()).toBeGreaterThan(Date.now() + 47 * 3600 * 1000);

    // Enqueued notification task
    expect(queue.tasks).toHaveLength(1);
    expect(queue.tasks[0].taskName).toBe('dispatch_owner_quote_alert');
    expect(queue.tasks[0].payload.magicToken).toBe(quote.magicToken);
  });

  it('rejects payloads failing strict Zod schema validation', async () => {
    const repo = new MockRepository();
    const queue = new MockQueueService();
    const engine = new QuoteEngine(repo, queue);

    const invalidPayload = {
      serviceType: 'L', // too short (<2 chars)
      scopeDescription: 'Short', // too short (<10 chars)
      laborHoursEstimate: -2, // negative
      materialsEstimate: 0,
      riskFactor: 3.5, // outside 1.0 - 2.0
      reasoningJustification: 'None',
      lineItems: []
    };

    await expect(
      engine.generateTwoTierQuote({
        tenantId: 't1',
        customerId: 'c1',
        rawPayload: invalidPayload
      })
    ).rejects.toThrow();
  });
});
