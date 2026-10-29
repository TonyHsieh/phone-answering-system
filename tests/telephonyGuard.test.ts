import { describe, it, expect } from 'vitest';
import { TelephonyGuard } from '../src/core/telephonyGuard.js';

describe('TelephonyGuard', () => {
  it('allows calls up to the rate limit with full TwiML connect and pause/hangup', () => {
    const guard = new TelephonyGuard({ maxCallsPerHour: 3 });
    const caller = '+15551112233';

    const call1 = guard.enforceTelephonyLimits(caller, 'voice.example.com');
    expect(call1.allowed).toBe(true);
    expect(call1.twimlConnect).toContain('<Stream url="wss://voice.example.com/voice/stream" />');
    expect(call1.twimlConnect).toContain('<Pause length="600"/>');
    expect(call1.twimlConnect).toContain('<Hangup/>');

    const call2 = guard.enforceTelephonyLimits(caller, 'voice.example.com');
    expect(call2.allowed).toBe(true);

    const call3 = guard.enforceTelephonyLimits(caller, 'voice.example.com');
    expect(call3.allowed).toBe(true);

    // 4th call exceeds limit of 3
    const call4 = guard.enforceTelephonyLimits(caller, 'voice.example.com');
    expect(call4.allowed).toBe(false);
    expect(call4.twimlReject).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="busy"/></Response>');
  });

  it('tracks distinct caller IDs separately', () => {
    const guard = new TelephonyGuard({ maxCallsPerHour: 2 });
    expect(guard.enforceTelephonyLimits('+15551112233', 'test.com').allowed).toBe(true);
    expect(guard.enforceTelephonyLimits('+15551112233', 'test.com').allowed).toBe(true);
    expect(guard.enforceTelephonyLimits('+15551112233', 'test.com').allowed).toBe(false);

    // Different caller ID is unaffected
    expect(guard.enforceTelephonyLimits('+15559998877', 'test.com').allowed).toBe(true);
  });
});
