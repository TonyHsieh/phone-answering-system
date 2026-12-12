import { ISchedulingService } from './interfaces.js';

const ISO_TZ_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface CalendarSlot {
  start: string;
  end: string;
}

export interface PresentedSlot extends CalendarSlot {
  display: string;
}

export interface BookingRequest {
  idempotencyKey: string;
  callerConfirmed: boolean;
  customerName: string;
  email: string;
  start: string;
  end: string;
  summary: string;
}

export type BookingFailureReason =
  | 'confirmation_required'
  | 'invalid_timestamp'
  | 'slot_conflict'
  | 'provider_rejected';

export interface BookingResult {
  booked: boolean;
  idempotentReplay?: boolean;
  reason?: BookingFailureReason;
  startUtc?: string;
  endUtc?: string;
}

export function isTimezoneAwareIso(ts: string): boolean {
  return ISO_TZ_REGEX.test(ts) && !Number.isNaN(Date.parse(ts));
}

export function formatSlotForPresentation(slot: CalendarSlot, timeZone = 'America/Los_Angeles'): string {
  const startDate = new Date(slot.start);
  const endDate = new Date(slot.end);
  const datePart = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(startDate);
  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart}: ${timeFmt.format(startDate)} - ${timeFmt.format(endDate)}`;
}

export function buildCustomerQuoteSmsWithUrgency(params: {
  customerName: string;
  total: number;
  businessName: string;
  slots: PresentedSlot[];
}): string {
  const base = `Hello ${params.customerName}! Your service quote for $${params.total} from ${params.businessName} has been approved.`;
  if (params.slots.length === 0) {
    return `${base} We look forward to serving you!`;
  }
  const slotLines = params.slots.map((s, i) => `${i + 1}) ${s.display}`).join('\n');
  return `${base}\nUpcoming openings:\n${slotLines}\nNote: Slots are held on a first-come, first-served basis and fill up quickly as other jobs are booked.`;
}

export class BookingService {
  private readonly idempotencyStore = new Map<string, BookingResult>();
  private readonly confirmedBookings: Array<{ startMs: number; endMs: number; start: string; end: string }> = [];

  constructor(private readonly scheduling: ISchedulingService) {}

  async bookAppointment(req: BookingRequest): Promise<BookingResult> {
    if (!req.callerConfirmed) {
      return { booked: false, reason: 'confirmation_required' };
    }
    if (!isTimezoneAwareIso(req.start) || !isTimezoneAwareIso(req.end)) {
      return { booked: false, reason: 'invalid_timestamp' };
    }
    const startMs = Date.parse(req.start);
    const endMs = Date.parse(req.end);
    if (endMs <= startMs) {
      return { booked: false, reason: 'invalid_timestamp' };
    }

    const existing = this.idempotencyStore.get(req.idempotencyKey);
    if (existing) {
      return { ...existing, idempotentReplay: true };
    }

    if (this.hasOverlap(startMs, endMs)) {
      return { booked: false, reason: 'slot_conflict' };
    }

    const dateStr = new Date(startMs).toISOString().slice(0, 10);
    const openSlots = await this.scheduling.checkAvailability(dateStr);
    const fitsAvailable = openSlots.some((s) => {
      if (!isTimezoneAwareIso(s.start) || !isTimezoneAwareIso(s.end)) return false;
      return startMs >= Date.parse(s.start) && endMs <= Date.parse(s.end);
    });
    if (!fitsAvailable) {
      return { booked: false, reason: 'slot_conflict' };
    }

    const startUtc = new Date(startMs).toISOString();
    const endUtc = new Date(endMs).toISOString();
    const ok = await this.scheduling.bookAppointment({
      customerName: req.customerName,
      email: req.email,
      start: startUtc,
      end: endUtc,
      summary: req.summary,
    });
    if (!ok) {
      return { booked: false, reason: 'provider_rejected' };
    }

    this.confirmedBookings.push({ startMs, endMs, start: startUtc, end: endUtc });
    const result: BookingResult = { booked: true, idempotentReplay: false, startUtc, endUtc };
    this.idempotencyStore.set(req.idempotencyKey, result);
    return result;
  }

  async getUpcomingOpenSlots(
    count = 2,
    fromDate = new Date(),
    timeZone = 'America/Los_Angeles'
  ): Promise<PresentedSlot[]> {
    const collected: PresentedSlot[] = [];
    const cursor = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate() + 1));

    for (let dayOffset = 0; dayOffset < 10 && collected.length < count; dayOffset++) {
      const candidate = new Date(cursor.getTime() + dayOffset * 86_400_000);
      if (candidate.getUTCDay() === 0) continue; // Skip Sundays (Mon-Sat operating hours)
      const dateStr = candidate.toISOString().slice(0, 10);
      const slots = await this.scheduling.checkAvailability(dateStr);
      for (const slot of slots) {
        if (!isTimezoneAwareIso(slot.start) || !isTimezoneAwareIso(slot.end)) continue;
        const sMs = Date.parse(slot.start);
        const eMs = Date.parse(slot.end);
        if (this.hasOverlap(sMs, eMs)) continue;
        collected.push({ ...slot, display: formatSlotForPresentation(slot, timeZone) });
        if (collected.length >= count) break;
      }
    }
    return collected;
  }

  private hasOverlap(startMs: number, endMs: number): boolean {
    return this.confirmedBookings.some((b) => startMs < b.endMs && endMs > b.startMs);
  }
}
