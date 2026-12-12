import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import crypto from 'node:crypto';
import { PostgresRepository } from '../src/adapters/db/PostgresRepository.js';
import { PostgresQueueService } from '../src/adapters/db/PostgresQueueService.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';
import { ServiceContainer } from '../src/core/container.js';

const UNREACHABLE_DB_URL = 'postgres://127.0.0.1:1/bad';

describe('PostgresRepository Outage Fallback (Must-Fix #3)', () => {
  let repo: PostgresRepository;

  beforeAll(() => {
    repo = new PostgresRepository({
      connectionString: UNREACHABLE_DB_URL,
      connectionTimeoutMillis: 200
    });
  });

  afterAll(async () => {
    await repo.close();
  });

  it('returns false from isConnected() when PostgreSQL is unreachable', async () => {
    const stringUrlRepo = new PostgresRepository(UNREACHABLE_DB_URL);
    try {
      const connected = await stringUrlRepo.isConnected();
      expect(connected).toBe(false);
    } finally {
      await stringUrlRepo.close();
    }
  });

  it('falls back cleanly for findOrCreateCustomer, listCustomers, saveQuote, getQuoteByMagicToken, updateQuoteStatus, and listQuotes', async () => {
    const tenant = await repo.ensureDefaultTenant();

    const customer = await repo.findOrCreateCustomer(tenant.id, '+15550001122', 'Jane Fallback');
    expect(customer.id).toBeDefined();
    expect(customer.fullName).toBe('Jane Fallback');

    const sameCustomer = await repo.findOrCreateCustomer(tenant.id, '+15550001122');
    expect(sameCustomer.id).toBe(customer.id);

    const customers = await repo.listCustomers(10);
    expect(customers.some((c) => c.id === customer.id)).toBe(true);

    const magicToken = crypto.randomBytes(32).toString('hex');
    const savedQuote = await repo.saveQuote({
      tenantId: tenant.id,
      customerId: customer.id,
      status: 'pending_owner_approval',
      serviceScope: 'Backyard irrigation repair',
      internalReasoning: { laborHours: 2 },
      internalCostEstimate: 190,
      customerLineItems: [{ title: 'Irrigation Repair', description: 'Fix 2 valves', amount: 280 }],
      totalQuotedPrice: 280,
      magicToken,
      magicTokenExpiresAt: new Date(Date.now() + 48 * 3600 * 1000)
    });
    expect(savedQuote.id).toBeDefined();
    expect(savedQuote.status).toBe('pending_owner_approval');

    const fetched = await repo.getQuoteByMagicToken(magicToken);
    expect(fetched).not.toBeNull();
    expect(fetched?.id).toBe(savedQuote.id);

    const updated = await repo.updateQuoteStatus(savedQuote.id, 'approved', 265);
    expect(updated.status).toBe('approved');
    expect(updated.totalQuotedPrice).toBe(265);

    const quotes = await repo.listQuotes(10);
    expect(quotes.some((q) => q.id === savedQuote.id && q.status === 'approved')).toBe(true);
  });
});

describe('PostgresQueueService Outage Fallback & Container Wiring (Must-Fix #5)', () => {
  let queue: PostgresQueueService;

  beforeAll(() => {
    queue = new PostgresQueueService({
      connectionString: UNREACHABLE_DB_URL,
      connectionTimeoutMillis: 200
    });
  });

  afterAll(async () => {
    await queue.close();
  });

  it('falls back to memory queue for enqueue, listTasks, processNextBatch, and retryTask when DB is unreachable', async () => {
    const okId = await queue.enqueue('send_quote_sms', { quoteId: 'q-1' }, 2);
    const failId = await queue.enqueue('send_owner_alert', { quoteId: 'q-2' }, 1);

    const listed = await queue.listTasks(10);
    expect(listed.map((t) => t.id)).toContain(okId);
    expect(listed.map((t) => t.id)).toContain(failId);

    const processed = await queue.processNextBatch(5, async (task) => {
      if (task.id === failId) {
        throw new Error('simulated transient error');
      }
    });
    expect(processed).toBe(1);

    const afterBatch = await queue.listTasks(10);
    expect(afterBatch.find((t) => t.id === okId)?.status).toBe('completed');
    expect(afterBatch.find((t) => t.id === failId)?.status).toBe('failed');

    expect(await queue.retryTask('non-existent-id')).toBe(false);
    expect(await queue.retryTask(failId)).toBe(true);

    const retriedCount = await queue.processNextBatch(5, async () => {});
    expect(retriedCount).toBe(1);
    const afterRetry = await queue.listTasks(10);
    expect(afterRetry.find((t) => t.id === failId)?.status).toBe('completed');
  });

  it('wires PostgresQueueService in ServiceContainer when DATABASE_URL is configured and MockQueueService otherwise', async () => {
    const withDb = new ServiceContainer({
      NODE_ENV: 'test',
      PORT: 3000,
      HOST: '0.0.0.0',
      PUBLIC_DOMAIN: 'localhost:3000',
      ADAPTER_MODE: 'mock',
      TEST_MODE: 'mock',
      DATABASE_URL: UNREACHABLE_DB_URL
    });
    expect(withDb.queue).toBeInstanceOf(PostgresQueueService);
    await (withDb.queue as PostgresQueueService).close();
    await (withDb.repo as PostgresRepository).close();

    const withoutDb = ServiceContainer.createMockContainer();
    expect(withoutDb.queue).toBeInstanceOf(MockQueueService);
  });
});

describe('PostgresQueueService Live Integration (PostgreSQL 16)', () => {
  const dbUrl = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/voice_gateway';
  let queue: PostgresQueueService;
  let repo: PostgresRepository;
  let rawPool: pg.Pool;
  let dbAvailable = false;
  const createdTaskIds: string[] = [];

  beforeAll(async () => {
    rawPool = new pg.Pool({ connectionString: dbUrl, connectionTimeoutMillis: 1500 });
    queue = new PostgresQueueService(dbUrl);
    repo = new PostgresRepository(dbUrl);

    try {
      await rawPool.query('SELECT 1');
      dbAvailable = true;
    } catch (err: any) {
      console.warn('PostgreSQL is not reachable in this test environment. Skipping live queue test:', err.message);
      await rawPool.end().catch(() => {});
    }
  });

  afterAll(async () => {
    if (dbAvailable && createdTaskIds.length > 0) {
      await rawPool.query(`DELETE FROM queue_tasks WHERE id = ANY($1::uuid[])`, [createdTaskIds]).catch(() => {});
    }
    if (dbAvailable) {
      await rawPool.end().catch(() => {});
    }
    await queue.close();
    await repo.close();
  });

  it('reports isConnected() === true on live PostgreSQL', async () => {
    if (!dbAvailable) return;
    expect(await repo.isConnected()).toBe(true);
  });

  it('enqueues, processes, retries with backoff/exhaustion, and resets tasks in queue_tasks', async () => {
    if (!dbAvailable) return;

    const okId = await queue.enqueue('test_live_ok', { step: 1 }, 2);
    const retryId = await queue.enqueue('test_live_backoff', { step: 2 }, 2);
    const exhaustId = await queue.enqueue('test_live_exhaust', { step: 3 }, 1);
    createdTaskIds.push(okId, retryId, exhaustId);

    const processed = await queue.processNextBatch(20, async (task) => {
      if (task.id === retryId) throw new Error('temporary failure');
      if (task.id === exhaustId) throw new Error('permanent failure');
    });
    expect(processed).toBeGreaterThanOrEqual(1);

    const tasks = await queue.listTasks(50);
    const okTask = tasks.find((t) => t.id === okId);
    const retryTask = tasks.find((t) => t.id === retryId);
    const exhaustTask = tasks.find((t) => t.id === exhaustId);

    expect(okTask?.status).toBe('completed');
    expect(retryTask?.status).toBe('pending');
    expect(retryTask?.attempts).toBe(1);
    expect(retryTask?.lastError).toBe('temporary failure');
    expect(exhaustTask?.status).toBe('failed');
    expect(exhaustTask?.attempts).toBe(1);
    expect(exhaustTask?.lastError).toBe('permanent failure');

    // retryTask resets status, attempts, last_error, and next_retry_at
    const resetOk = await queue.retryTask(exhaustId);
    expect(resetOk).toBe(true);

    const retriedProcessed = await queue.processNextBatch(20, async (task) => {
      if (task.id !== exhaustId) return;
    });
    expect(retriedProcessed).toBeGreaterThanOrEqual(1);

    const afterReset = await queue.listTasks(50);
    expect(afterReset.find((t) => t.id === exhaustId)?.status).toBe('completed');
  });
});
