import {
  IQueueService,
  QueueTask,
  INotificationService,
  IStorageService,
  ISchedulingService,
  IRepository
} from '../core/interfaces.js';
import { BookingService, buildCustomerQuoteSmsWithUrgency } from '../core/bookingService.js';
import { normalizeToE164 } from '../core/contactValidation.js';

export interface QueueWorkerOptions {
  queue: IQueueService;
  notifications: INotificationService;
  storage: IStorageService;
  scheduling: ISchedulingService;
  repo: IRepository;
  publicDomain?: string;
  ownerPhone?: string;
}

export class QueueWorker {
  private isRunning = false;
  private pollIntervalTimer: NodeJS.Timeout | null = null;
  private readonly publicDomain: string;
  private readonly bookingService: BookingService;

  constructor(private readonly opts: QueueWorkerOptions) {
    this.publicDomain = opts.publicDomain || 'localhost:3000';
    this.bookingService = new BookingService(opts.scheduling);
  }

  async processTask(task: QueueTask): Promise<void> {
    const { taskName, payload } = task;

    switch (taskName) {
      case 'dispatch_owner_quote_alert': {
        const reviewUrl = `https://${this.publicDomain}/quotes/review?token=${payload.magicToken}`;
        const message = `[Action Required] New quote generated: $${payload.totalQuotedPrice}. Review & approve here: ${reviewUrl}`;
        let ownerPhone = this.opts.ownerPhone || payload.ownerPhone;
        let ownerEmail = payload.ownerEmail;
        if (!ownerPhone || !ownerEmail) {
          try {
            const tenant = await this.opts.repo.ensureDefaultTenant();
            ownerPhone = ownerPhone || tenant.ownerPhone;
            ownerEmail = ownerEmail || tenant.ownerEmail;
          } catch {}
        }
        await this.opts.notifications.sendSMS(normalizeToE164(ownerPhone || '+15559876543'), message);
        try {
          await this.opts.notifications.sendEmail(
            ownerEmail || 'owner@apexservices.com',
            'New Customer Quote Pending Approval',
            `<p>A new quote is pending your review.</p><p><a href="${reviewUrl}">Click here to review & approve</a></p>`
          );
        } catch (emailErr: any) {
          console.warn(
            `[QueueWorker] Secondary owner email failed after SMS succeeded: ${emailErr?.message || emailErr}`
          );
        }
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
        let slots = [] as Awaited<ReturnType<BookingService['getUpcomingOpenSlots']>>;
        try {
          slots = await this.bookingService.getUpcomingOpenSlots(2);
        } catch {}
        const message = buildCustomerQuoteSmsWithUrgency({
          customerName,
          total: Number(payload.total) || 0,
          businessName: 'Apex Home & Lawn Care',
          slots,
        });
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
        const bookingRes = await this.bookingService.bookAppointment({
          idempotencyKey: payload.idempotencyKey || task.id,
          callerConfirmed: payload.callerConfirmed !== false,
          customerName: payload.customerName,
          email: payload.customerEmail,
          start: payload.start,
          end: payload.end,
          summary: payload.summary,
        });
        if (!bookingRes.booked) {
          throw new Error(`Calendar booking rejected: ${bookingRes.reason}`);
        }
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
