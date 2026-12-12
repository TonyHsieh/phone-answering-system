import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ISchedulingService } from '../../core/interfaces.js';

export interface CalendarOptions {
  credentialsJson?: string;
  calendarId?: string;
  fetchImpl?: typeof globalThis.fetch;
}

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function addDaysUtc(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function parseServiceAccountCredentials(raw: string): ServiceAccountCredentials | null {
  if (!raw || !raw.trim().startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCredentials>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.trim().length > 0 &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email.trim(),
        private_key: parsed.private_key,
        token_uri: typeof parsed.token_uri === 'string' && parsed.token_uri.trim() ? parsed.token_uri.trim() : undefined,
      };
    }
  } catch {
    // Malformed JSON falls back to offline mode without leaking secrets
  }
  return null;
}

export class GoogleCalendarScheduling implements ISchedulingService {
  private readonly credentials: ServiceAccountCredentials | null;
  private readonly calendarId: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private cachedAccessToken: string | null = null;
  private tokenExpiresAtMs = 0;

  public appointments: Array<{
    customerName: string;
    email: string;
    start: string;
    end: string;
    summary: string;
  }> = [];

  constructor(opts: CalendarOptions = {}) {
    let raw = opts.credentialsJson || process.env.GOOGLE_CALENDAR_CREDENTIALS || '';
    if (raw && !raw.trim().startsWith('{')) {
      const resolvedPath = path.resolve(process.cwd(), raw.trim());
      if (fs.existsSync(resolvedPath)) {
        try {
          raw = fs.readFileSync(resolvedPath, 'utf8');
        } catch {
          raw = '';
        }
      }
    }
    this.credentials = parseServiceAccountCredentials(raw);
    this.calendarId = opts.calendarId || 'primary';
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  }

  private buildCandidateSlots(dateStr: string): Array<{ start: string; end: string }> {
    const nextDateStr = addDaysUtc(dateStr, 1);
    // Pacific business hours in UTC: 9-11 AM, 12-2 PM, 2:30-4:30 PM PST (10-12, 1-3, 3:30-5:30 PM PDT)
    return [
      { start: `${dateStr}T17:00:00Z`, end: `${dateStr}T19:00:00Z` },
      { start: `${dateStr}T20:00:00Z`, end: `${dateStr}T22:00:00Z` },
      { start: `${dateStr}T22:30:00Z`, end: `${nextDateStr}T00:30:00Z` },
    ];
  }

  private filterBusySlots(
    candidates: Array<{ start: string; end: string }>,
    busyIntervals: Array<{ start: string; end: string }>
  ): Array<{ start: string; end: string }> {
    return candidates.filter((slot) => {
      const slotStart = Date.parse(slot.start);
      const slotEnd = Date.parse(slot.end);
      return !busyIntervals.some((busy) => {
        const busyStart = Date.parse(busy.start);
        const busyEnd = Date.parse(busy.end);
        if (Number.isNaN(busyStart) || Number.isNaN(busyEnd)) return false;
        return slotStart < busyEnd && slotEnd > busyStart;
      });
    });
  }

  private async getAccessToken(): Promise<string> {
    if (!this.credentials) {
      throw new Error('Google Calendar service account credentials not configured');
    }
    if (this.cachedAccessToken && Date.now() < this.tokenExpiresAtMs) {
      return this.cachedAccessToken;
    }

    const tokenUri = this.credentials.token_uri || DEFAULT_TOKEN_URI;
    const nowSec = Math.floor(Date.now() / 1000);
    const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claimB64 = Buffer.from(
      JSON.stringify({
        iss: this.credentials.client_email,
        scope: CALENDAR_SCOPE,
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    ).toString('base64url');

    const signingInput = `${headerB64}.${claimB64}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(this.credentials.private_key, 'base64url');
    const assertion = `${signingInput}.${signature}`;

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString();

    const response = await this.fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!response.ok) {
      throw new Error(`Google OAuth2 token exchange failed with status ${response.status}`);
    }

    const data = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error('Google OAuth2 token response missing access_token');
    }

    const expiresInSec = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
    this.cachedAccessToken = data.access_token;
    this.tokenExpiresAtMs = Date.now() + Math.max(60, expiresInSec - 60) * 1000;
    return this.cachedAccessToken;
  }

  async checkAvailability(dateStr: string): Promise<Array<{ start: string; end: string }>> {
    const candidates = this.buildCandidateSlots(dateStr);

    if (!this.credentials) {
      return this.filterBusySlots(candidates, this.appointments);
    }

    try {
      const token = await this.getAccessToken();
      const nextDateStr = addDaysUtc(dateStr, 1);
      const response = await this.fetchImpl('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeMin: `${dateStr}T16:00:00Z`,
          timeMax: `${nextDateStr}T02:00:00Z`,
          items: [{ id: this.calendarId }],
        }),
      });
      if (!response.ok) {
        return [];
      }

      const data = (await response.json()) as {
        calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
      };
      const remoteBusy = data.calendars?.[this.calendarId]?.busy ?? [];
      return this.filterBusySlots(candidates, [...remoteBusy, ...this.appointments]);
    } catch {
      return [];
    }
  }

  async bookAppointment(details: {
    customerName: string;
    email: string;
    start: string;
    end: string;
    summary: string;
  }): Promise<boolean> {
    if (!this.credentials) {
      this.appointments.push(details);
      return true;
    }

    try {
      const token = await this.getAccessToken();
      const eventBody: Record<string, unknown> = {
        summary: details.summary,
        description: `Customer: ${details.customerName}`,
        start: { dateTime: details.start },
        end: { dateTime: details.end },
      };
      const trimmedEmail = details.email?.trim() ?? '';
      if (EMAIL_REGEX.test(trimmedEmail)) {
        eventBody.attendees = [{ email: trimmedEmail }];
      }

      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(this.calendarId)}/events`;
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody),
      });
      if (!response.ok) {
        return false;
      }

      this.appointments.push(details);
      return true;
    } catch {
      return false;
    }
  }
}
