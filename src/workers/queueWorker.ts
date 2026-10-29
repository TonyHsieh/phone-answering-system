import {
  IQueueService,
  QueueTask,
  INotificationService,
  IStorageService,
  ISchedulingService,
  IRepository
} from '../core/interfaces.js';

export interface QueueWorkerOptions {
  queue: IQueueService;
  notifications: INotificationService;
  storage: IStorageService;
  scheduling: ISchedulingService;
  repo: IRepository;
  publicDomain?: string;
}

export class QueueWorker {
  private isRunning = false;
  private pollIntervalTimer: NodeJS.Timeout | null = null;
  private readonly publicDomain: string;

  constructor(private readonly opts: QueueWorkerOptions) {
    this.publicDomain = opts.publicDomain || 'localhost:3000';
  }

  async processTask(task: QueueTask): Promise<void> {
    const { taskName, payload } = task;

    switch (taskName) {
      case 'dispatch_owner_quote_alert': {
        const reviewUrl = `https://${this.publicDomain}/quotes/review?token=${payload.magicToken}`;
        const message = `[Action Required] New quote generated: $${payload.totalQuotedPrice}. Review & approve here: ${reviewUrl}`;
        let ownerPhone = payload.ownerPhone;
        let ownerEmail = payload.ownerEmail;
        if (!ownerPhone) {
          try {
            const tenant = await this.opts.repo.ensureDefaultTenant();
            ownerPhone = tenant.ownerPhone;
            ownerEmail = tenant.ownerEmail;
          } catch {}
        }
        await this.opts.notifications.sendSMS(ownerPhone || '+15559876543', message);
        await this.opts.notifications.sendEmail(
          ownerEmail || 'owner@apexservices.com',
          'New Customer Quote Pending Approval',
          `<p>A new quote is pending your review.</p><p><a href="${reviewUrl}">Click here to review & approve</a></p>`
        );
        break;
      }

      case 'dispatch_customer_approved_quote': {
        let recipientPhone = payload.customerPhone;
        let customerName = payload.customerName || 'Customer';
        if (!recipientPhone && payload.customerId) {
          try {
            const customers = await this.opts.repo.listCustomers(100);
            const found = customers.find(c => c.id === payload.customerId);
            if (found) {
              recipientPhone = found.phoneNumber;
              customerName = found.fullName || customerName;
            }
          } catch {}
        }
        recipientPhone = recipientPhone || '+15550001111';
        const message = `Hello ${customerName}! Your service quote for $${payload.total} from Apex Home & Lawn Care has been approved by our team. We look forward to serving you!`;
        await this.opts.notifications.sendSMS(recipientPhone, message);
        break;
      }

      case 'persist_call_recording': {
        const buffer = Buffer.from(payload.audioBase64 || '', 'base64');
        const url = await this.opts.storage.uploadRecording(payload.callSid, buffer, 'audio/wav');
        console.log(`[QueueWorker] Call recording persisted at: ${url}`);
        break;
      }

      case 'book_calendar_appointment': {
        await this.opts.scheduling.bookAppointment({
          customerName: payload.customerName,
          email: payload.customerEmail,
          start: payload.start,
          end: payload.end,
          summary: payload.summary
        });
        break;
      }

      default:
        console.warn(`[QueueWorker] Unrecognized task name: ${taskName}`);
    }
  }

  async runBatch(batchSize = 10): Promise<number> {
    return this.opts.queue.processNextBatch(batchSize, async (task) => {
      await this.processTask(task);
    });
  }

  startPolling(intervalMs = 1000): void {
    this.isRunning = true;
    const tick = async () => {
      if (!this.isRunning) return;
      try {
        await this.runBatch();
      } catch (err) {
        console.error('[QueueWorker] Error in queue poll tick:', err);
      } finally {
        if (this.isRunning) {
          this.pollIntervalTimer = setTimeout(tick, intervalMs);
        }
      }
    };
    void tick();
  }

  stop(): void {
    this.isRunning = false;
    if (this.pollIntervalTimer) {
      clearTimeout(this.pollIntervalTimer);
      this.pollIntervalTimer = null;
    }
  }
}
