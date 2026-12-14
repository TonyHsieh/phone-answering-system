import { describe, it, expect } from 'vitest';
import { QueueWorker } from '../src/workers/queueWorker.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';
import {
  MockNotificationService,
  MockStorageService,
  MockSchedulingService
} from '../src/adapters/mock/MockServices.js';
import { MockRepository } from '../src/adapters/mock/MockRepository.js';

describe('QueueWorker', () => {
  it('processes dispatch_owner_quote_alert task by sending SMS and Email with magic review link', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const storage = new MockStorageService();
    const scheduling = new MockSchedulingService();
    const repo = new MockRepository();

    const worker = new QueueWorker({
      queue,
      notifications,
      storage,
      scheduling,
      repo,
      publicDomain: 'portal.apexservices.com'
    });

    await queue.enqueue('dispatch_owner_quote_alert', {
      quoteId: 'quote-123',
      magicToken: 'tok_abc123',
      totalQuotedPrice: 450.0
    });

    const processed = await worker.runBatch(10);
    expect(processed).toBe(1);

    // Verify SMS sent
    expect(notifications.sentSMS).toHaveLength(1);
    expect(notifications.sentSMS[0].message).toContain('https://portal.apexservices.com/quotes/review?token=tok_abc123');

    // Verify Email sent
    expect(notifications.sentEmails).toHaveLength(1);
    expect(notifications.sentEmails[0].htmlContent).toContain('href="https://portal.apexservices.com/quotes/review?token=tok_abc123"');
  });

  it('retries failing tasks and transitions to failed status after max attempts', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const storage = new MockStorageService();
    const scheduling = new MockSchedulingService();
    const repo = new MockRepository();

    // Mock failure in notifications
    notifications.sendSMS = async () => {
      throw new Error('Twilio API Network Split');
    };

    const worker = new QueueWorker({
      queue,
      notifications,
      storage,
      scheduling,
      repo
    });

    const taskId = await queue.enqueue('dispatch_owner_quote_alert', {
      quoteId: 'quote-fail',
      magicToken: 'tok_fail'
    }, 2); // Max 2 attempts

    // Attempt 1: fails, stays pending
    await worker.runBatch();
    expect(queue.tasks[0].attempts).toBe(1);
    expect(queue.tasks[0].status).toBe('pending');
    expect(queue.tasks[0].lastError).toContain('Twilio API Network Split');

    // Attempt 2: fails, transitions to 'failed' (Dead Letter Queue)
    await worker.runBatch();
    expect(queue.tasks[0].attempts).toBe(2);
    expect(queue.tasks[0].status).toBe('failed');
  });

  it('includes upcoming calendar slots and dynamic urgency copy in approved customer quote SMS', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const worker = new QueueWorker({
      queue,
      notifications,
      storage: new MockStorageService(),
      scheduling: new MockSchedulingService(),
      repo: new MockRepository(),
    });

    await queue.enqueue('dispatch_customer_approved_quote', {
      customerName: 'Sarah Lin',
      customerPhone: '+19255551234',
      total: 269,
    });

    const processed = await worker.runBatch(5);
    expect(processed).toBe(1);
    expect(notifications.sentSMS).toHaveLength(1);
    expect(notifications.sentSMS[0].message).toContain('Upcoming openings:');
    expect(notifications.sentSMS[0].message).toContain('1) ');
    expect(notifications.sentSMS[0].message).toContain('2) ');
    expect(notifications.sentSMS[0].message).toContain('first-come, first-served');
  });

  it('uses configured ownerPhone override (normalized to E.164) for owner quote alerts', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    const worker = new QueueWorker({
      queue,
      notifications,
      storage: new MockStorageService(),
      scheduling: new MockSchedulingService(),
      repo: new MockRepository(),
      publicDomain: 'portal.apexservices.com',
      ownerPhone: '510-397-8886',
    });

    await queue.enqueue('dispatch_owner_quote_alert', {
      quoteId: 'quote-override',
      magicToken: 'tok_override',
      totalQuotedPrice: 310,
    });

    const processed = await worker.runBatch(5);
    expect(processed).toBe(1);
    expect(notifications.sentSMS).toHaveLength(1);
    expect(notifications.sentSMS[0].to).toBe('+15103978886');
  });

  it('completes dispatch_owner_quote_alert without retrying SMS when secondary email fails', async () => {
    const queue = new MockQueueService();
    const notifications = new MockNotificationService();
    notifications.sendEmail = async () => {
      throw new Error('Resend Email API error (403): domain not verified');
    };
    const worker = new QueueWorker({
      queue,
      notifications,
      storage: new MockStorageService(),
      scheduling: new MockSchedulingService(),
      repo: new MockRepository(),
      publicDomain: 'portal.apexservices.com',
      ownerPhone: '+15103978886',
    });

    await queue.enqueue('dispatch_owner_quote_alert', {
      quoteId: 'quote-email-fail',
      magicToken: 'tok_email_fail',
      totalQuotedPrice: 250,
    });

    const processed = await worker.runBatch(5);
    expect(processed).toBe(1);
    expect(queue.tasks[0].status).toBe('completed');
    expect(notifications.sentSMS).toHaveLength(1);
  });
});
