import { describe, it, expect, vi } from 'vitest';
import { VoicePipelineSession } from '../src/core/voicePipeline.js';
import { MockSTTProvider } from '../src/adapters/mock/MockSTTProvider.js';
import { MockTTSProvider } from '../src/adapters/mock/MockTTSProvider.js';
import { MockLLMProvider } from '../src/adapters/mock/MockLLMProvider.js';
import { MockTelephonyBridge } from '../src/adapters/mock/MockTelephonyBridge.js';
import { MockRepository } from '../src/adapters/mock/MockRepository.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';
import { TelephonyGuard } from '../src/core/telephonyGuard.js';
import { ServiceContainer } from '../src/core/container.js';
import { buildServer } from '../src/server.js';

describe('Wave 2 Should-Fix Hardening (#7–#11)', () => {
  it('#7: quote auto-generation log omits raw customerName and customerPhone', async () => {
    const repo = new MockRepository();
    const queue = new MockQueueService();
    const tenant = await repo.ensureDefaultTenant();
    const llm = new MockLLMProvider({
      streamTokens: [
        JSON.stringify({
          isQuoteRequest: true,
          customerName: 'Alice SecretName',
          customerPhone: '5105559876',
          serviceType: 'Weekly Lawn Mowing',
          scopeDescription: 'Front and back yard mowing and edging for residential property.',
          laborHoursEstimate: 2,
          materialsEstimate: 25,
          lineItems: [{ title: 'Lawn Mowing', description: 'Weekly mow and edge', amount: 215 }]
        })
      ],
      delayPerTokenMs: 0
    });

    const session = new VoicePipelineSession({
      telephony: new MockTelephonyBridge(),
      stt: new MockSTTProvider(),
      tts: new MockTTSProvider(),
      llm,
      repo,
      queue,
      tenant,
      callerPhone: '+15105559876',
      endpointingTimeoutMs: 50,
      greetOnStart: false
    });

    await session.initialize();
    session.fullConversationTranscript.push(
      'Caller: Hi, my name is Alice SecretName and I need a lawn mowing quote at 510-555-9876.'
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await session.handleCallEnd();
      const customers = await repo.listCustomers(10);
      expect(customers).toHaveLength(1);

      const quoteLog = logSpy.mock.calls
        .map((args) => args.join(' '))
        .find((msg) => msg.includes('Automatically generated Quote #'));

      expect(quoteLog).toBeDefined();
      expect(quoteLog).toContain(customers[0].id);
      expect(quoteLog).not.toContain('Alice SecretName');
      expect(quoteLog).not.toContain('5105559876');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('#8: POST /quotes/review/action validates adjustedTotal and prevents double-approval', async () => {
    const container = ServiceContainer.createMockContainer();
    const server = await buildServer(container);
    try {
      const tenant = await container.repo.ensureDefaultTenant();
      const customer = await container.repo.findOrCreateCustomer(tenant.id, '+15105551111', 'Jane Doe');
      const quote = await container.repo.saveQuote({
        tenantId: tenant.id,
        customerId: customer.id,
        status: 'pending_owner_approval',
        serviceScope: 'Backyard lawn aeration and overseeding',
        internalReasoning: { laborHours: 2, laborRateHourly: 95, materials: 25, riskMultiplier: 1.05 },
        internalCostEstimate: 215,
        customerLineItems: [{ title: 'Lawn Aeration', description: 'Full yard aeration', amount: 250 }],
        totalQuotedPrice: 250,
        magicToken: 'valid-token-123',
        magicTokenExpiresAt: new Date(Date.now() + 3600_000)
      });

      for (const badTotal of ['abc', '-50', '0']) {
        const res = await server.inject({
          method: 'POST',
          url: '/quotes/review/action',
          payload: { token: quote.magicToken, action: 'approve', adjustedTotal: badTotal }
        });
        expect(res.statusCode).toBe(400);
      }

      const tasksBefore = await container.queue.listTasks(50);
      expect(tasksBefore.filter((t) => t.taskName === 'dispatch_customer_approved_quote')).toHaveLength(0);

      // First approval succeeds and enqueues exactly 1 SMS dispatch task
      const firstApprove = await server.inject({
        method: 'POST',
        url: '/quotes/review/action',
        payload: { token: quote.magicToken, action: 'approve', adjustedTotal: '275.50' }
      });
      expect(firstApprove.statusCode).toBe(200);

      const tasksAfterFirst = await container.queue.listTasks(50);
      expect(tasksAfterFirst.filter((t) => t.taskName === 'dispatch_customer_approved_quote')).toHaveLength(1);

      // Second approval returns 409 and does NOT enqueue a second task
      const secondApprove = await server.inject({
        method: 'POST',
        url: '/quotes/review/action',
        payload: { token: quote.magicToken, action: 'approve', adjustedTotal: '300' }
      });
      expect(secondApprove.statusCode).toBe(409);

      const tasksAfterSecond = await container.queue.listTasks(50);
      expect(tasksAfterSecond.filter((t) => t.taskName === 'dispatch_customer_approved_quote')).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('#9: MockRepository.getQuoteByMagicToken enforces expiration timestamp', async () => {
    const repo = new MockRepository();
    const tenant = await repo.ensureDefaultTenant();
    const customer = await repo.findOrCreateCustomer(tenant.id, '+15105552222', 'Bob');

    const activeQuote = await repo.saveQuote({
      tenantId: tenant.id,
      customerId: customer.id,
      status: 'pending_owner_approval',
      serviceScope: 'Hedge trimming',
      internalReasoning: {},
      internalCostEstimate: 100,
      customerLineItems: [{ title: 'Hedge Trimming', description: 'Front hedges', amount: 150 }],
      totalQuotedPrice: 150,
      magicToken: 'active-token',
      magicTokenExpiresAt: new Date(Date.now() + 60_000)
    });

    await repo.saveQuote({
      tenantId: tenant.id,
      customerId: customer.id,
      status: 'pending_owner_approval',
      serviceScope: 'Expired mulch job',
      internalReasoning: {},
      internalCostEstimate: 100,
      customerLineItems: [{ title: 'Mulch', description: 'Garden beds', amount: 150 }],
      totalQuotedPrice: 150,
      magicToken: 'expired-token',
      magicTokenExpiresAt: new Date(Date.now() - 60_000)
    });

    expect((await repo.getQuoteByMagicToken('active-token'))?.id).toBe(activeQuote.id);
    expect(await repo.getQuoteByMagicToken('expired-token')).toBeNull();
  });

  it('#10: TelephonyGuard evicts expired caller entries when callRateMap exceeds 1000 callers', () => {
    vi.useFakeTimers();
    try {
      const guard = new TelephonyGuard({ windowMs: 3600_000 });
      for (let i = 0; i < 1001; i++) {
        guard.enforceTelephonyLimits(`+1555${String(i).padStart(7, '0')}`, 'example.com');
      }
      expect(guard.trackedCallerCount).toBe(1001);

      vi.advanceTimersByTime(3600_001);
      guard.enforceTelephonyLimits('+15559999999', 'example.com');
      expect(guard.trackedCallerCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('#11: GET /admin renders real audit/delivery events and no fabricated message flow logs', async () => {
    const container = ServiceContainer.createMockContainer();
    const server = await buildServer(container);
    try {
      const emptyRes = await server.inject({ method: 'GET', url: '/admin' });
      expect(emptyRes.statusCode).toBe(200);
      expect(emptyRes.body).not.toContain('First audio packet received in 84ms');
      expect(emptyRes.body).not.toContain('WebSocket bi-directional 8kHz μ-law stream handshake connected');
      expect(emptyRes.body).toContain('No recent message flow events recorded yet.');

      const tenant = await container.repo.ensureDefaultTenant();
      await container.repo.saveCallAudit({
        tenantId: tenant.id,
        twilioCallSid: 'CA_REAL_AUDIT_999',
        durationSeconds: 42,
        guardrailViolations: []
      });
      await container.repo.recordDeliveryReceipt({
        providerMessageId: 'SM_REAL_DELIVERY_888',
        channel: 'sms',
        recipient: '+15105553333',
        status: 'delivered'
      });

      const populatedRes = await server.inject({ method: 'GET', url: '/admin' });
      expect(populatedRes.statusCode).toBe(200);
      expect(populatedRes.body).toContain('CA_REAL_AUDIT_999');
      expect(populatedRes.body).toContain('SM_REAL_DELIVERY_888');
    } finally {
      await server.close();
    }
  });
});
