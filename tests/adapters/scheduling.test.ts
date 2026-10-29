import { describe, it, expect } from 'vitest';
import { GoogleCalendarScheduling } from '../../src/adapters/scheduling/GoogleCalendarScheduling.js';
import { ISchedulingService } from '../../src/core/interfaces.js';

describe('GoogleCalendarScheduling Protocol & Contract', () => {
  it('implements ISchedulingService, queries availability, and books appointments', async () => {
    const scheduling: ISchedulingService = new GoogleCalendarScheduling();

    const slots = await scheduling.checkAvailability('2026-10-24');
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0].start).toContain('2026-10-24T09:00:00Z');

    const success = await scheduling.bookAppointment({
      customerName: 'Carol Danvers',
      email: 'carol@example.com',
      start: '2026-10-24T09:00:00Z',
      end: '2026-10-24T11:00:00Z',
      summary: 'Irrigation valve replacement'
    });

    expect(success).toBe(true);
  });
});
