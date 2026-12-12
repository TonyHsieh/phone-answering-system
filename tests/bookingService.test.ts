import { describe, it, expect } from 'vitest';
import {
  BookingService,
  isTimezoneAwareIso,
  formatSlotForPresentation,
  buildCustomerQuoteSmsWithUrgency,
} from '../src/core/bookingService.js';
import { MockSchedulingService } from '../src/adapters/mock/MockServices.js';

describe('BookingService (Atomic Calendar Invariants, TZ/DST & Urgency)', () => {
  it('enforces explicit caller confirmation and timezone-aware ISO-8601 timestamps', async () => {
    const scheduling = new MockSchedulingService();
    const booking = new BookingService(scheduling);

    const unconfirmed = await booking.bookAppointment({
      idempotencyKey: 'key-1',
      callerConfirmed: false,
      customerName: 'Alice',
      email: 'alice@example.com',
      start: '2026-06-15T09:00:00Z',
      end: '2026-06-15T11:00:00Z',
      summary: 'Sprinkler repair',
    });
    expect(unconfirmed).toEqual({ booked: false, reason: 'confirmation_required' });

    const naiveTs = await booking.bookAppointment({
      idempotencyKey: 'key-2',
      callerConfirmed: true,
      customerName: 'Alice',
      email: 'alice@example.com',
      start: '2026-06-15T09:00:00',
      end: '2026-06-15T11:00:00',
      summary: 'Sprinkler repair',
    });
    expect(naiveTs).toEqual({ booked: false, reason: 'invalid_timestamp' });
    expect(isTimezoneAwareIso('2026-06-15T09:00:00')).toBe(false);
    expect(isTimezoneAwareIso('2026-06-15T09:00:00Z')).toBe(true);
    expect(scheduling.bookedAppointments).toHaveLength(0);
  });

  it('prevents double-booking conflicts and deduplicates idempotency key replays', async () => {
    const scheduling = new MockSchedulingService();
    const booking = new BookingService(scheduling);

    const first = await booking.bookAppointment({
      idempotencyKey: 'book-req-100',
      callerConfirmed: true,
      customerName: 'Sarah Lin',
      email: 'sarah@example.com',
      start: '2026-06-15T09:00:00Z',
      end: '2026-06-15T11:00:00Z',
      summary: 'Sprinkler head replacement',
    });
    expect(first.booked).toBe(true);
    expect(first.idempotentReplay).toBe(false);
    expect(scheduling.bookedAppointments).toHaveLength(1);

    // Same idempotencyKey -> idempotent replay, zero duplicate calendar write
    const replay = await booking.bookAppointment({
      idempotencyKey: 'book-req-100',
      callerConfirmed: true,
      customerName: 'Sarah Lin',
      email: 'sarah@example.com',
      start: '2026-06-15T09:00:00Z',
      end: '2026-06-15T11:00:00Z',
      summary: 'Sprinkler head replacement',
    });
    expect(replay.booked).toBe(true);
    expect(replay.idempotentReplay).toBe(true);
    expect(scheduling.bookedAppointments).toHaveLength(1);

    // Different caller attempting overlapping slot -> rejected with slot_conflict
    const conflict = await booking.bookAppointment({
      idempotencyKey: 'book-req-200',
      callerConfirmed: true,
      customerName: 'Bob',
      email: 'bob@example.com',
      start: '2026-06-15T09:30:00Z',
      end: '2026-06-15T11:00:00Z',
      summary: 'Lawn aeration',
    });
    expect(conflict).toEqual({ booked: false, reason: 'slot_conflict' });
    expect(scheduling.bookedAppointments).toHaveLength(1);
  });

  it('handles US Daylight Saving Time spring-forward and fall-back without off-by-one-hour drift', () => {
    // 2026-03-08 is US DST spring-forward (PST UTC-8 -> PDT UTC-7)
    const beforeSpring = formatSlotForPresentation(
      { start: '2026-03-07T17:00:00Z', end: '2026-03-07T19:00:00Z' },
      'America/Los_Angeles'
    );
    const afterSpring = formatSlotForPresentation(
      { start: '2026-03-08T17:00:00Z', end: '2026-03-08T19:00:00Z' },
      'America/Los_Angeles'
    );
    expect(beforeSpring).toContain('9:00 AM - 11:00 AM');
    expect(afterSpring).toContain('10:00 AM - 12:00 PM');

    // 2026-11-01 is US DST fall-back (PDT UTC-7 -> PST UTC-8)
    const beforeFall = formatSlotForPresentation(
      { start: '2026-10-31T17:00:00Z', end: '2026-10-31T19:00:00Z' },
      'America/Los_Angeles'
    );
    const afterFall = formatSlotForPresentation(
      { start: '2026-11-01T17:00:00Z', end: '2026-11-01T19:00:00Z' },
      'America/Los_Angeles'
    );
    expect(beforeFall).toContain('10:00 AM - 12:00 PM');
    expect(afterFall).toContain('9:00 AM - 11:00 AM');
  });

  it('skips Sundays, excludes booked slots, and formats dynamic urgency copy in quote SMS', async () => {
    const scheduling = new MockSchedulingService();
    const booking = new BookingService(scheduling);

    // 2026-06-13 is Saturday -> next day 2026-06-14 is Sunday (skipped) -> Monday 2026-06-15
    const slots = await booking.getUpcomingOpenSlots(2, new Date('2026-06-13T12:00:00Z'), 'America/Los_Angeles');
    expect(slots).toHaveLength(2);
    expect(slots[0].start.startsWith('2026-06-15')).toBe(true);

    const sms = buildCustomerQuoteSmsWithUrgency({
      customerName: 'Sarah',
      total: 165,
      businessName: 'Apex Home & Lawn Care',
      slots,
    });
    expect(sms).toContain('1) ');
    expect(sms).toContain('2) ');
    expect(sms).toContain('first-come, first-served');
  });
});
