import { describe, it, expect } from 'vitest';
import {
  buildCustomerQuoteSmsWithUrgency,
  buildCustomerQuoteEmailHtml,
  buildAppointmentConfirmationSms,
  buildAppointmentConfirmationEmailHtml,
} from '../src/core/bookingService.js';
import { QueueWorker } from '../src/workers/queueWorker.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';
import { MockNotificationService, MockStorageService, MockSchedulingService } from '../src/adapters/mock/MockServices.js';
import { MockRepository } from '../src/adapters/mock/MockRepository.js';
import { EnvSchema } from '../src/config/env.js';

describe('A2P 10DLC SMS & Customer Email Notifications', () => {
  it('formats A2P 10DLC compliant quote SMS with brand name, slots, and opt-out footer', () => {
    const slots = [
      { start: '2026-06-15T16:00:00Z', end: '2026-06-15T18:00:00Z', display: 'Mon, Jun 15: 9:00 AM - 11:00 AM' },
      { start: '2026-06-16T16:00:00Z', end: '2026-06-16T18:00:00Z', display: 'Tue, Jun 16: 9:00 AM - 11:00 AM' },
    ];
    const sms = buildCustomerQuoteSmsWithUrgency({
      customerName: 'Sarah',
      total: 269,
      businessName: 'Apex Home & Lawn Care',
      slots,
    });
    expect(sms.startsWith('Apex Home & Lawn Care: Hello Sarah!')).toBe(true);
    expect(sms).toContain('Upcoming openings:');
    expect(sms).toContain('1) Mon, Jun 15: 9:00 AM - 11:00 AM');
    expect(sms).toContain('first-come, first-served');
    expect(sms).toContain('Msg & data rates may apply');
    expect(sms).toContain('Reply HELP for help');
    expect(sms).toContain('STOP to opt out');

    const emptySms = buildCustomerQuoteSmsWithUrgency({ customerName: 'Sarah', total: 269, businessName: 'Apex', slots: [] });
    expect(emptySms).toContain('Apex: Hello Sarah!');
    expect(emptySms).toContain('STOP to opt out');
  });

  it('builds escaped HTML quote email and A2P appointment confirmation templates', () => {
    const quoteHtml = buildCustomerQuoteEmailHtml({
      customerName: '<script>alert("xss")</script>Sarah',
      total: 325.5,
      businessName: 'Apex & Co',
      slots: [{ start: '2026-06-15T16:00:00Z', end: '2026-06-15T18:00:00Z' }],
      timeZone: 'America/Los_Angeles',
      supportPhone: '(510) 555-0199',
    });
    expect(quoteHtml).not.toContain('<script>');
    expect(quoteHtml).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;Sarah');
    expect(quoteHtml).toContain('$325.50');
    expect(quoteHtml).toContain('9:00 AM - 11:00 AM');
    expect(quoteHtml).toContain('(510) 555-0199');

    const apptSms = buildAppointmentConfirmationSms({
      customerName: 'Alex',
      serviceSummary: 'Sprinkler repair',
      start: '2026-06-15T16:00:00Z',
      businessName: 'Apex Home & Lawn Care',
      timeZone: 'America/Los_Angeles',
    });
    expect(apptSms).toContain('Apex Home & Lawn Care: Hello Alex!');
    expect(apptSms).toContain('Reply HELP for help, STOP to opt out.');

    const apptHtml = buildAppointmentConfirmationEmailHtml({
      customerName: 'Alex <b>Lee</b>',
      serviceSummary: 'Sprinkler & Lawn',
      start: '2026-06-15T16:00:00Z',
      end: '2026-06-15T18:00:00Z',
      businessName: 'Apex Home & Lawn Care',
      timeZone: 'America/Los_Angeles',
    });
    expect(apptHtml).not.toContain('<b>Lee</b>');
    expect(apptHtml).toContain('Sprinkler &amp; Lawn');
    expect(apptHtml).toContain('reschedule');
  });

  it('dispatches both A2P SMS and HTML email for approved customer quote and isolates email errors', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const worker = new QueueWorker({
      queue,
      notifications,
      storage: new MockStorageService(),
      scheduling: new MockSchedulingService(),
      repo: new MockRepository(),
      ownerPhone: '+15105550199',
    });

    await queue.enqueue('dispatch_customer_approved_quote', {
      customerName: 'Sarah Lin',
      customerPhone: '925-555-1234',
      customerEmail: 'sarah@example.com',
      total: 269,
    });
    expect(await worker.runBatch(5)).toBe(1);
    expect(notifications.sentSMS[0].to).toBe('+19255551234');
    expect(notifications.sentSMS[0].message).toContain('STOP to opt out');
    expect(notifications.sentEmails).toHaveLength(1);
    expect(notifications.sentEmails[0].to).toBe('sarah@example.com');
    expect(notifications.sentEmails[0].htmlContent).toContain('$269.00');

    notifications.sendEmail = async () => { throw new Error('Resend 403 domain not verified'); };
    await queue.enqueue('dispatch_customer_approved_quote', {
      customerName: 'Bob',
      customerPhone: '+19255550000',
      customerEmail: 'bob@example.com',
      total: 150,
    });
    expect(await worker.runBatch(5)).toBe(1);
    expect(queue.tasks[1].status).toBe('completed');
    expect(notifications.sentSMS).toHaveLength(2);
  });

  it('sends both A2P confirmation SMS and HTML email on successful book_calendar_appointment', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const worker = new QueueWorker({
      queue,
      notifications,
      storage: new MockStorageService(),
      scheduling: new MockSchedulingService(),
      repo: new MockRepository(),
      ownerPhone: '+15105550199',
      ownerEmail: 'boss@apex.test',
    });

    await queue.enqueue('book_calendar_appointment', {
      idempotencyKey: 'appt-100',
      callerConfirmed: true,
      customerName: 'Jane Doe',
      customerPhone: '(415) 555-7788',
      customerEmail: 'jane@example.com',
      start: '2026-06-15T09:00:00Z',
      end: '2026-06-15T11:00:00Z',
      summary: 'Lawn mowing & edging',
    });
    expect(await worker.runBatch(5)).toBe(1);
    expect(notifications.sentSMS).toHaveLength(1);
    expect(notifications.sentSMS[0].to).toBe('+14155557788');
    expect(notifications.sentSMS[0].message).toContain('Reply HELP for help, STOP to opt out.');
    expect(notifications.sentEmails).toHaveLength(1);
    expect(notifications.sentEmails[0].to).toBe('jane@example.com');
    expect(notifications.sentEmails[0].htmlContent).toContain('Lawn mowing &amp; edging');

    const parsedEnv = EnvSchema.parse({ RESEND_FROM_EMAIL: 'estimates@apexlawn.com', OWNER_EMAIL: 'owner@apexlawn.com' });
    expect(parsedEnv.RESEND_FROM_EMAIL).toBe('estimates@apexlawn.com');
    expect(parsedEnv.OWNER_EMAIL).toBe('owner@apexlawn.com');
  });
});
