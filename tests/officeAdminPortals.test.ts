import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';

describe('In-Office Operations & Administrator Telemetry Portals', () => {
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

  it('renders in-office operations portal on GET /office', async () => {
    // Seed a call audit and a quote
    await container.repo.saveCallAudit({
      tenantId: '00000000-0000-0000-0000-000000000001',
      twilioCallSid: 'CA_TEST_OFFICE_123',
      durationSeconds: 95,
      rawTranscript: 'Caller: I need sod installation.\nAI: We can quote that for you.',
      guardrailViolations: []
    });

    const res = await server.inject({
      method: 'GET',
      url: '/office'
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Office Operations Portal');
    expect(res.body).toContain('CA_TEST_OFFICE');
    expect(res.body).toContain('Manual Query / Job Intake');
    expect(res.body).toContain('<th>Date / Time</th>');
    expect(res.body).toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4}/);
  });

  it('accepts manual in-office query submission on POST /office/queries and generates quote', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/office/queries',
      headers: {
        'content-type': 'application/x-www-form-urlencoded'
      },
      payload: [
        'customerName=Sarah+Connor',
        'phoneNumber=%2B15553334444',
        'serviceType=Retaining+Wall+Repair',
        'scopeDescription=Rebuild+collapsed+cinderblock+retaining+wall+section.',
        'laborHours=5.0',
        'materialsEstimate=150.0'
      ].join('&')
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Customer query logged!');
    expect(res.body).toContain('Sarah Connor');

    // Verify quote in repository
    const quotes = await container.repo.listQuotes();
    const wallQuote = quotes.find((q) => q.serviceScope.includes('retaining wall'));
    expect(wallQuote).toBeDefined();
    expect(wallQuote?.totalQuotedPrice).toBeGreaterThan(0);
  });

  it('renders administrator control plane on GET /admin', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/admin'
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Administrator Telemetry Control Plane');
    expect(res.body).toContain('Backend Health & Connection');
    expect(res.body).toContain('Real-Time Message Flow');
    expect(res.body).toContain('Guardrail Security Log');
  });

  it('provides real-time diagnostics API on GET /admin/api/status', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/admin/api/status'
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.status).toBe('ok');
    expect(data.adapterMode).toBe('mock');
    expect(data.dbConnected).toBe(true);
    expect(data.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('allows manual task retry on POST /admin/api/tasks/:id/retry', async () => {
    const taskId = await container.queue.enqueue('test_task', { foo: 'bar' });
    // Simulate failing the tasks
    await container.queue.processNextBatch(10, async () => {
      throw new Error('Forced failure');
    });

    const tasksBefore = await container.queue.listTasks();
    const task = tasksBefore.find((t) => t.id === taskId);
    expect(task?.attempts).toBe(1);

    // Call retry endpoint
    const res = await server.inject({
      method: 'POST',
      url: `/admin/api/tasks/${taskId}/retry`
    });

    expect(res.statusCode).toBe(302); // Redirect back to /admin
    expect(res.headers.location).toBe('/admin');

    const tasksAfter = await container.queue.listTasks();
    const retriedTask = tasksAfter.find((t) => t.id === taskId);
    expect(retriedTask?.status).toBe('pending');
    expect(retriedTask?.attempts).toBe(0);
  });
});
