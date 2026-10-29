import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import crypto from 'node:crypto';
import { PostgresRepository } from '../src/adapters/db/PostgresRepository.js';

describe('PostgresRepository Live Integration (devenv PostgreSQL)', () => {
  const dbUrl = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/voice_gateway';
  let repo: PostgresRepository;
  let rawPool: pg.Pool;
  let testTenantId: string;
  let dbAvailable = false;

  beforeAll(async () => {
    rawPool = new pg.Pool({ connectionString: dbUrl, connectionTimeoutMillis: 1500 });
    repo = new PostgresRepository(dbUrl);

    // Verify DB connectivity
    try {
      await rawPool.query('SELECT 1');
      dbAvailable = true;
    } catch (err: any) {
      console.warn('PostgreSQL is not reachable in this test environment. Skipping live DB test:', err.message);
      await rawPool.end().catch(() => {});
      return;
    }

    // Insert a test tenant for integration assertions
    testTenantId = crypto.randomUUID();
    await rawPool.query(
      `INSERT INTO tenants (id, business_name, twilio_phone_number, owner_phone, owner_email, pricing_rules)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (twilio_phone_number) DO NOTHING`,
      [
        testTenantId,
        'Live Devenv Test Landscaping',
        '+15557778899',
        '+15551112222',
        'owner@devenvtest.com',
        JSON.stringify({ laborRateHourly: 105.0, tripFee: 50.0 })
      ]
    );
  });

  afterAll(async () => {
    if (rawPool && dbAvailable) {
      try {
        if (testTenantId) {
          await rawPool.query(`DELETE FROM tenants WHERE id = $1`, [testTenantId]);
        }
        await rawPool.end();
        await repo.close();
      } catch {}
    }
  });

  it('queries tenant by Twilio phone number', async () => {
    if (!dbAvailable) return;
    const tenant = await repo.getTenantByPhoneNumber('+15557778899');
    expect(tenant).toBeDefined();
    expect(tenant?.businessName).toBe('Live Devenv Test Landscaping');
  });

  it('creates and finds customer idempotently', async () => {
    if (!dbAvailable) return;
    const customer1 = await repo.findOrCreateCustomer(testTenantId, '+15554443322', 'Alice Green');
    expect(customer1.id).toBeDefined();
    expect(customer1.fullName).toBe('Alice Green');

    // Finding same customer returns existing record
    const customer2 = await repo.findOrCreateCustomer(testTenantId, '+15554443322');
    expect(customer2.id).toBe(customer1.id);
  });

  it('persists two-tier quote and retrieves via 48h magic token', async () => {
    if (!dbAvailable) return;
    const customer = await repo.findOrCreateCustomer(testTenantId, '+15559990011', 'Bob Stone');
    const magicToken = crypto.randomBytes(32).toString('hex');
    const magicTokenExpiresAt = new Date(Date.now() + 48 * 3600 * 1000);

    const savedQuote = await repo.saveQuote({
      tenantId: testTenantId,
      customerId: customer.id,
      status: 'pending_owner_approval',
      serviceScope: 'Sprinkler head replacement & valve inspection',
      internalReasoning: { laborHours: 2, laborRateHourly: 105, materials: 40, riskMultiplier: 1.1 },
      internalCostEstimate: 275.0,
      customerLineItems: [
        { title: 'Sprinkler Head Replacement', description: 'Replace 4 popup heads', amount: 220.0 },
        { title: 'System Tune-up', description: 'Controller inspection', amount: 80.0 }
      ],
      totalQuotedPrice: 300.0,
      magicToken,
      magicTokenExpiresAt
    });

    expect(savedQuote.id).toBeDefined();
    expect(savedQuote.totalQuotedPrice).toBe(300.0);

    // Retrieve via magic token
    const fetched = await repo.getQuoteByMagicToken(magicToken);
    expect(fetched).not.toBeNull();
    expect(fetched?.id).toBe(savedQuote.id);
    expect(fetched?.totalQuotedPrice).toBe(300.0);

    // Update status to approved with adjusted price
    const updated = await repo.updateQuoteStatus(savedQuote.id, 'approved', 290.0);
    expect(updated.status).toBe('approved');
    expect(updated.totalQuotedPrice).toBe(290.0);
  });

  it('saves call audit with guardrail violations', async () => {
    if (!dbAvailable) return;
    const audit = await repo.saveCallAudit({
      tenantId: testTenantId,
      twilioCallSid: `CA_LIVE_${Date.now()}`,
      recordingUrl: 'https://storage.example.com/recording.wav',
      rawTranscript: 'Caller: Can you fix my pipe?\nAI: Yes we can.',
      guardrailViolations: ['Bargaining Attempt Detected'],
      durationSeconds: 145
    });

    expect(audit.id).toBeDefined();
    expect(audit.durationSeconds).toBe(145);
    expect(audit.guardrailViolations).toContain('Bargaining Attempt Detected');
  });
});
