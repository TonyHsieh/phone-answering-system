export interface TelephonyGuardDecision {
  allowed: boolean;
  twimlReject?: string;
  twimlConnect?: string;
  reason?: string;
}

export class TelephonyGuard {
  private callRateMap = new Map<string, number[]>();
  private readonly maxCallsPerHour: number;
  private readonly windowMs: number;
  private readonly maxCallDurationSec: number;

  constructor(options: { maxCallsPerHour?: number; windowMs?: number; maxCallDurationSec?: number } = {}) {
    this.maxCallsPerHour = options.maxCallsPerHour ?? 5;
    this.windowMs = options.windowMs ?? 3600000; // 1 hour
    this.maxCallDurationSec = options.maxCallDurationSec ?? 600; // 10 minutes
  }

  enforceTelephonyLimits(incomingCallerId: string, publicDomain: string): TelephonyGuardDecision {
    const now = Date.now();
    if (this.callRateMap.size > 1000) {
      for (const [callerId, timestamps] of this.callRateMap.entries()) {
        const active = timestamps.filter(ts => now - ts < this.windowMs);
        if (active.length === 0) {
          this.callRateMap.delete(callerId);
        } else {
          this.callRateMap.set(callerId, active);
        }
      }
    }

    const callerHistory = this.callRateMap.get(incomingCallerId) || [];
    
    // Purge records older than the sliding window
    const recentCalls = callerHistory.filter(ts => now - ts < this.windowMs);

    // Check rate limit
    if (recentCalls.length >= this.maxCallsPerHour) {
      return {
        allowed: false,
        reason: 'Rate limit exceeded: max calls per hour reached',
        twimlReject: `<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="busy"/></Response>`
      };
    }

    recentCalls.push(now);
    this.callRateMap.set(incomingCallerId, recentCalls);

    // Return TwiML with hard duration ceiling
    return {
      allowed: true,
      twimlConnect: `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="wss://${publicDomain}/voice/stream" />
  </Connect>
  <Pause length="${this.maxCallDurationSec}"/>
  <Hangup/>
</Response>`
    };
  }

  get trackedCallerCount(): number {
    return this.callRateMap.size;
  }

  reset(): void {
    this.callRateMap.clear();
  }
}
