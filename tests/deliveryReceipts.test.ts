import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';

describe('Notification Delivery Receipts & /office Dashboard Badges', () => {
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

  it('upserts Twilio SMS delivery lifecycle (queued -> delivered) and rejects missing MessageSid', async () => {
    const bad = await server.inject({
      method: 'POST',
      url: '/webhooks/twilio/sms-status',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'MessageStatus=queued',
    });
    expect(bad.statusCode).toBe(400);

    const q = await container.repo.saveQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000002',
      status: 'approved',
      serviceScope: 'Backyard Sprinkler Repair',
      internalReasoning: {},
      internalCostEstimate: 150,
      customerLineItems: [{ title: 'Repair', description: 'Heads', amount: 200 }],
      totalQuotedPrice: 200,
      magicToken: 'tok_delivered_1',
      magicTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    const queued = await server.inject({
      method: 'POST',
      url: `/webhooks/twilio/sms-status?quoteId=${q.id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'MessageSid=SM_TEST_001&MessageStatus=queued&To=%2B19255551234',
    });
    expect(queued.statusCode).toBe(200);
    expect(JSON.parse(queued.body).status).toBe('queued');

    const delivered = await server.inject({
      method: 'POST',
      url: '/webhooks/twilio/sms-status',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'MessageSid=SM_TEST_001&MessageStatus=delivered&To=%2B19255551234',
    });
    expect(delivered.statusCode).toBe(200);
    expect(JSON.parse(delivered.body).status).toBe('delivered');

    const receipts = await container.repo.listDeliveryReceipts(20);
    const matched = receipts.filter((r) => r.providerMessageId === 'SM_TEST_001');
    expect(matched).toHaveLength(1);
    expect(matched[0].quoteId).toBe(q.id);
    expect(matched[0].status).toBe('delivered');
  });

  it('records Twilio carrier failure and Resend email webhook events (delivered, bounced, 400)', async () => {
    const badResend = await server.inject({
      method: 'POST',
      url: '/webhooks/resend/email-status',
      payload: { type: 'email.delivered', data: {} },
    });
    expect(badResend.statusCode).toBe(400);

    const qFail = await container.repo.saveQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000003',
      status: 'approved',
      serviceScope: 'Mulch Spreading',
      internalReasoning: {},
      internalCostEstimate: 120,
      customerLineItems: [{ title: 'Mulch', description: '4 yards', amount: 180 }],
      totalQuotedPrice: 180,
      magicToken: 'tok_failed_1',
      magicTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    const failedSms = await server.inject({
      method: 'POST',
      url: `/webhooks/twilio/sms-status?quoteId=${qFail.id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'MessageSid=SM_FAIL_002&MessageStatus=undelivered&To=%2B19255559999&ErrorCode=21211&ErrorMessage=Invalid+number',
    });
    expect(failedSms.statusCode).toBe(200);
    expect(JSON.parse(failedSms.body).status).toBe('failed');

    const qEmail = await container.repo.saveQuote({
      tenantId: '00000000-0000-0000-0000-000000000001',
      customerId: '00000000-0000-0000-0000-000000000004',
      status: 'approved',
      serviceScope: 'Lawn Aeration',
      internalReasoning: {},
      internalCostEstimate: 140,
      customerLineItems: [{ title: 'Aeration', description: 'Front', amount: 190 }],
      totalQuotedPrice: 190,
      magicToken: 'tok_email_1',
      magicTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    const emailSent = await server.inject({
      method: 'POST',
      url: '/webhooks/resend/email-status',
      payload: {
        type: 'email.sent',
        data: { email_id: 're_msg_101', to: ['jane@example.com'], tags: { quoteId: qEmail.id } },
      },
    });
    expect(emailSent.statusCode).toBe(200);
    expect(JSON.parse(emailSent.body).status).toBe('sent');

    const emailBounced = await server.inject({
      method: 'POST',
      url: '/webhooks/resend/email-status',
      payload: {
        type: 'email.bounced',
        data: { email_id: 're_msg_102', to: ['bad@example.com'], bounce: { message: 'Mailbox full' } },
      },
    });
    expect(emailBounced.statusCode).toBe(200);
    expect(JSON.parse(emailBounced.body).status).toBe('bounced');

    // Verify /office renders Delivered, In-Flight, and Delivery Failed (with error code tooltip)
    const officeRes = await server.inject({ method: 'GET', url: '/office' });
    expect(officeRes.statusCode).toBe(200);
    expect(officeRes.body).toContain('&#9679; Delivered');
    expect(officeRes.body).toContain('&#9679; In-Flight');
    expect(officeRes.body).toContain('&#9679; Delivery Failed');
    expect(officeRes.body).toContain('Code 21211: Invalid number');
  });
});
