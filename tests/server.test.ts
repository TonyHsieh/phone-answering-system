import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { WebSocket } from 'ws';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';
import { QuoteEngine } from '../src/core/quoteEngine.js';

describe('Fastify Gateway Server', () => {
  let server: any;
  let container: ServiceContainer;

  beforeAll(async () => {
    container = ServiceContainer.createMockContainer();
    server = await buildServer(container);
    await server.ready();
  });

  afterAll(async () => {
    await server.close();
  });

  it('responds with 200 OK on GET /healthz', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/healthz'
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('ok');
    expect(body.adapterMode).toBe('mock');
  });

  it('returns valid TwiML on POST /voice/incoming', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/voice/incoming',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        host: 'localhost:3000'
      },
      payload: 'From=%2B15559876543&To=%2B15551234567'
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/xml');
    expect(res.body).toContain('<Response>');
    expect(res.body).toContain('<Stream url="wss://localhost:3000/voice/stream" />');
    expect(res.body).toContain('<Pause length="600"/>');
  });

  it('renders server-rendered HTML owner quote review portal on GET /quotes/review', async () => {
    const quoteEngine = new QuoteEngine(container.repo, container.queue);
    const quote = await quoteEngine.generateTwoTierQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000002',
      rawPayload: {
        serviceType: 'Tree Trimming',
        scopeDescription: 'Pruning large oak tree branches overhanging roof line.',
        laborHoursEstimate: 4.0,
        materialsEstimate: 50.0,
        riskFactor: 1.2,
        reasoningJustification: 'Working at height with power equipment.',
        lineItems: [
          { title: 'Oak Canopy Pruning', description: 'Clearance prune 3 limbs', amount: 480.0 },
          { title: 'Debris Chipping & Haul', description: 'Wood chipping and disposal', amount: 120.0 }
        ]
      }
    });

    const res = await server.inject({
      method: 'GET',
      url: `/quotes/review?token=${quote.magicToken}`
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    // Tier 1 check
    expect(res.body).toContain('Tier 1: Internal Cost Breakdown');
    expect(res.body).toContain('Working at height with power equipment');
    // Tier 2 check
    expect(res.body).toContain('Tier 2: Customer-Facing Line Items');
    expect(res.body).toContain('Oak Canopy Pruning');
    expect(res.body).toContain('$600.00'); // Customer total
    // Navigation check
    expect(res.body).toContain('href="/office"');
    expect(res.body).toContain('Back to Office Desk');
  });

  it('processes owner one-click approval on POST /quotes/review/action', async () => {
    const quoteEngine = new QuoteEngine(container.repo, container.queue);
    const quote = await quoteEngine.generateTwoTierQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000002',
      rawPayload: {
        serviceType: 'Gutter Cleaning',
        scopeDescription: 'Clean 180 linear feet of gutters and downspout flush.',
        laborHoursEstimate: 2.0,
        materialsEstimate: 10.0,
        riskFactor: 1.0,
        reasoningJustification: 'Standard 1-story residential roof.',
        lineItems: [
          { title: 'Gutter Cleaning', description: 'Clean gutters & flush downspouts', amount: 200.0 }
        ]
      }
    });

    const res = await server.inject({
      method: 'POST',
      url: '/quotes/review/action',
      headers: {
        'content-type': 'application/x-www-form-urlencoded'
      },
      payload: `token=${quote.magicToken}&action=approve&adjustedTotal=190.00`
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Quote successfully approved');
    expect(res.body).toContain('$190.00');
    expect(res.body).toContain('href="/office"');
    expect(res.body).toContain('Return to Office Desk');

    // Verify DB update
    const updated = await container.repo.getQuoteByMagicToken(quote.magicToken);
    expect(updated?.status).toBe('approved');
    expect(updated?.totalQuotedPrice).toBe(190.0);
  });

  it('accepts Twilio media stream WebSocket connection and completes start handshake', async () => {
    const port = 3055;
    await server.listen({ port, host: '127.0.0.1' });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/stream`);
    const receivedMessages: any[] = [];

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({
          event: 'start',
          start: {
            streamSid: 'MZ_INTEGRATION_TEST',
            callSid: 'CA_INTEGRATION_TEST'
          }
        }));
      });

      ws.on('message', (raw) => {
        try {
          const data = JSON.parse(raw.toString());
          receivedMessages.push(data);
          if (data.event === 'media') {
            resolve();
          }
        } catch {}
      });

      ws.on('error', (err) => reject(err));
      setTimeout(() => resolve(), 800);
    });

    ws.close();
    expect(receivedMessages.length).toBeGreaterThan(0);
    expect(receivedMessages.some(m => m.event === 'media')).toBe(true);
  });
});
