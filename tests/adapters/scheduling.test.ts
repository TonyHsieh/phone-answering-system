import crypto from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { GoogleCalendarScheduling } from '../../src/adapters/scheduling/GoogleCalendarScheduling.js';
import { ISchedulingService } from '../../src/core/interfaces.js';

function createEphemeralServiceAccount() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const credentialsJson = JSON.stringify({
    client_email: 'calendar-bot@test-project.iam.gserviceaccount.com',
    private_key: privateKey,
  });
  return { credentialsJson, publicKey };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GoogleCalendarScheduling Protocol & Contract', () => {
  it('returns Pacific daytime UTC slots in fallback mode and filters already-booked slots', async () => {
    const scheduling: ISchedulingService = new GoogleCalendarScheduling({ credentialsJson: '' });

    const slots = await scheduling.checkAvailability('2026-10-24');
    expect(slots).toEqual([
      { start: '2026-10-24T17:00:00Z', end: '2026-10-24T19:00:00Z' },
      { start: '2026-10-24T20:00:00Z', end: '2026-10-24T22:00:00Z' },
      { start: '2026-10-24T22:30:00Z', end: '2026-10-25T00:30:00Z' },
    ]);

    const success = await scheduling.bookAppointment({
      customerName: 'Carol Danvers',
      email: 'carol@example.com',
      start: '2026-10-24T17:00:00Z',
      end: '2026-10-24T19:00:00Z',
      summary: 'Irrigation valve replacement',
    });
    expect(success).toBe(true);

    const remaining = await scheduling.checkAvailability('2026-10-24');
    expect(remaining).toEqual([
      { start: '2026-10-24T20:00:00Z', end: '2026-10-24T22:00:00Z' },
      { start: '2026-10-24T22:30:00Z', end: '2026-10-25T00:30:00Z' },
    ]);
  });

  it('signs RS256 OAuth2 JWT, caches bearer token, and subtracts Google FreeBusy intervals', async () => {
    const { credentialsJson, publicKey } = createEphemeralServiceAccount();
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(String(init?.body ?? ''));
        expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        const assertion = params.get('assertion') ?? '';
        const [headerB64, claimB64, sigB64] = assertion.split('.');
        const verifier = crypto.createVerify('RSA-SHA256');
        verifier.update(`${headerB64}.${claimB64}`);
        verifier.end();
        expect(verifier.verify(publicKey, sigB64, 'base64url')).toBe(true);
        return makeJsonResponse({ access_token: 'ya29.test-token', expires_in: 3600 });
      }
      if (url === 'https://www.googleapis.com/calendar/v3/freeBusy') {
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer ya29.test-token');
        const payload = JSON.parse(String(init?.body ?? '{}'));
        expect(payload.timeMin).toBe('2026-06-15T16:00:00Z');
        expect(payload.timeMax).toBe('2026-06-16T02:00:00Z');
        return makeJsonResponse({
          calendars: {
            primary: {
              busy: [{ start: '2026-06-15T17:30:00Z', end: '2026-06-15T18:30:00Z' }],
            },
          },
        });
      }
      return makeJsonResponse({ error: 'unexpected url' }, 404);
    });

    const scheduling = new GoogleCalendarScheduling({
      credentialsJson,
      calendarId: 'primary',
      fetchImpl: fetchMock,
    });

    const openSlots = await scheduling.checkAvailability('2026-06-15');
    expect(openSlots).toEqual([
      { start: '2026-06-15T20:00:00Z', end: '2026-06-15T22:00:00Z' },
      { start: '2026-06-15T22:30:00Z', end: '2026-06-16T00:30:00Z' },
    ]);

    // Second call should reuse cached bearer token without hitting OAuth2 token endpoint again
    await scheduling.checkAvailability('2026-06-15');
    const tokenCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('oauth2.googleapis.com/token'));
    expect(tokenCalls).toHaveLength(1);
  });

  it('inserts Google Calendar event on bookAppointment and handles HTTP 500 errors gracefully', async () => {
    const { credentialsJson } = createEphemeralServiceAccount();
    let eventStatus = 200;
    let capturedEventBody: Record<string, unknown> | null = null;

    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return makeJsonResponse({ access_token: 'ya29.booking-token', expires_in: 3600 });
      }
      if (url.includes('/calendar/v3/calendars/primary/events')) {
        capturedEventBody = JSON.parse(String(init?.body ?? '{}'));
        return makeJsonResponse({ id: 'evt_123' }, eventStatus);
      }
      if (url === 'https://www.googleapis.com/calendar/v3/freeBusy') {
        return makeJsonResponse({ error: 'internal' }, 500);
      }
      return makeJsonResponse({}, 404);
    });

    const scheduling = new GoogleCalendarScheduling({
      credentialsJson,
      fetchImpl: fetchMock,
    });

    const ok = await scheduling.bookAppointment({
      customerName: 'Sarah Lin',
      email: 'sarah@example.com',
      start: '2026-06-15T20:00:00Z',
      end: '2026-06-15T22:00:00Z',
      summary: 'Sprinkler head replacement',
    });
    expect(ok).toBe(true);
    expect(capturedEventBody).toEqual({
      summary: 'Sprinkler head replacement',
      description: 'Customer: Sarah Lin',
      start: { dateTime: '2026-06-15T20:00:00Z' },
      end: { dateTime: '2026-06-15T22:00:00Z' },
      attendees: [{ email: 'sarah@example.com' }],
    });
    expect(scheduling.appointments).toHaveLength(1);

    // HTTP 500 on events.insert returns false and does not record appointment
    eventStatus = 500;
    const failed = await scheduling.bookAppointment({
      customerName: 'Bob Smith',
      email: 'not-an-email',
      start: '2026-06-15T22:30:00Z',
      end: '2026-06-16T00:30:00Z',
      summary: 'Lawn aeration',
    });
    expect(failed).toBe(false);
    expect(capturedEventBody).not.toHaveProperty('attendees');
    expect(scheduling.appointments).toHaveLength(1);

    // HTTP 500 on freeBusy fails closed with empty slots
    const failedSlots = await scheduling.checkAvailability('2026-06-15');
    expect(failedSlots).toEqual([]);
  });
});
