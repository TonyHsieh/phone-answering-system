import { ISchedulingService } from './interfaces.js';
import { escapeHtml } from '../views/htmlEscape.js';

const ISO_TZ_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const A2P_COMPLIANCE_FOOTER = 'Msg & data rates may apply. Reply HELP for help, STOP to opt out.';

export interface CalendarSlot {
  start: string;
  end: string;
}

export interface PresentedSlot extends CalendarSlot {
  display: string;
}

export type TimeSlot = CalendarSlot & { display?: string };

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

function formatDateTimeForPresentation(iso: string, timeZone = 'America/Los_Angeles'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function buildCustomerQuoteSmsWithUrgency(params: {
  customerName: string;
  total: number;
  businessName: string;
  slots: PresentedSlot[];
}): string {
  const base = `${params.businessName}: Hello ${params.customerName}! Your service quote for $${params.total} has been approved.`;
  if (params.slots.length === 0) {
    return `${base} We look forward to serving you!\n${A2P_COMPLIANCE_FOOTER}`;
  }
  const slotLines = params.slots.map((s, i) => `${i + 1}) ${s.display}`).join('\n');
  return `${base}\nUpcoming openings:\n${slotLines}\nNote: Slots are held on a first-come, first-served basis and fill up quickly as other jobs are booked.\n${A2P_COMPLIANCE_FOOTER}`;
}

export function buildCustomerQuoteEmailHtml(params: {
  customerName: string;
  total: number;
  businessName: string;
  slots: TimeSlot[];
  timeZone?: string;
  supportPhone?: string;
}): string {
  const biz = escapeHtml(params.businessName);
  const name = escapeHtml(params.customerName);
  const totalText = escapeHtml(`$${params.total.toFixed(2)}`);
  const slotsHtml = params.slots.length > 0
    ? `<h3>Upcoming Openings</h3><ol>${params.slots
        .map((s) => `<li>${escapeHtml(s.display || formatSlotForPresentation(s, params.timeZone))}</li>`)
        .join('')}</ol><p><em>Note: Slots are held on a first-come, first-served basis and fill up quickly as other jobs are booked.</em></p>`
    : '<p>Reply or call us to schedule a convenient appointment time.</p>';
  const contactLine = params.supportPhone
    ? `<p>Questions or ready to book? Call or text us at ${escapeHtml(params.supportPhone)}.</p>`
    : '<p>Questions or ready to book? Reply to this email and our team will assist you.</p>';
  return `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;"><h2>${biz} — Approved Estimate</h2><p>Hello ${name},</p><p>Your service estimate for <strong>${totalText}</strong> has been approved.</p>${slotsHtml}${contactLine}</div>`;
}

export function buildAppointmentConfirmationSms(params: {
  customerName: string;
  serviceSummary: string;
  start: string;
  businessName: string;
  timeZone?: string;
  supportPhone?: string;
}): string {
  const when = formatDateTimeForPresentation(params.start, params.timeZone);
  const support = params.supportPhone ? ` Call ${params.supportPhone} to reschedule.` : '';
  return `${params.businessName}: Hello ${params.customerName}! Your appointment for ${params.serviceSummary} is confirmed for ${when}.${support}\n${A2P_COMPLIANCE_FOOTER}`;
}

export function buildAppointmentConfirmationEmailHtml(params: {
  customerName: string;
  serviceSummary: string;
  start: string;
  end: string;
  businessName: string;
  timeZone?: string;
  supportPhone?: string;
}): string {
  const biz = escapeHtml(params.businessName);
  const name = escapeHtml(params.customerName);
  const summary = escapeHtml(params.serviceSummary);
  const windowText = escapeHtml(formatSlotForPresentation({ start: params.start, end: params.end }, params.timeZone));
  const reschedule = params.supportPhone
    ? `<p>Need to reschedule or cancel? Call or text us at ${escapeHtml(params.supportPhone)}.</p>`
    : '<p>Need to reschedule or cancel? Reply to this email or call our office.</p>';
  return `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;"><h2>${biz} — Appointment Confirmed</h2><p>Hello ${name},</p><p>Your appointment for <strong>${summary}</strong> is confirmed for <strong>${windowText}</strong>.</p>${reschedule}</div>`;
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
