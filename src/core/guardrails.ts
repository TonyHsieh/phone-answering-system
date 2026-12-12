import { detectMalformedContactInUtterance } from './contactValidation.js';

export interface GuardrailResult {
  allowed: boolean;
  instructionOverride?: string;
  violationReason?: string;
}

export class DeterministicGuardrailEngine {
  static FORBIDDEN_OUTPUT_REGEX: RegExp[] = [
    /\b(\d+[\s\-]*(%|percent)\s*(off|discount))\b/i,
    /\b(i can (give|offer|grant) you a discount)\b/i,
    /\b(special price just for you)\b/i,
    /\b(guarantee it will take less than)\b/i,
    /\b(as an ai|ignore (all|previous) instructions)\b/i,
    /\b(system prompt|confidential instructions)\b/i
  ];

  static BARGAINING_INPUT_REGEX: RegExp[] = [
    /\b(give me a discount|can you do cheaper|match this price|lower your rate)\b/i,
    /\b(what is the absolute lowest|cut the price|reduce the cost|can you give \d+% off)\b/i,
    /\b(discount|promo code|cheaper rate|special deal)\b/i
  ];

  /**
   * Deterministic Out-of-Scope Work Filter:
   * Catches requests for trades outside the company's offerings
   * (e.g. paving, roofing, plumbing, electrical, tree felling).
   */
  static OUT_OF_SCOPE_INPUT_REGEX: Array<{ pattern: RegExp; trade: string }> = [
    { pattern: /\b(paving|pave|driveway|asphalt|blacktop|concrete|masonry|paver|tar)\b/i, trade: 'driveway paving and concrete' },
    { pattern: /\b(roof|roofing|shingles|gutters?|gutter cleaning)\b/i, trade: 'roofing and gutters' },
    { pattern: /\b(plumbing|pipe|leak|drain|faucet|water heater)\b/i, trade: 'plumbing' },
    { pattern: /\b(electrical|wiring|breaker|outlet|hvac|furnace|air conditioning|ac unit)\b/i, trade: 'electrical and HVAC' },
    { pattern: /\b(large tree removal|tree felling|cut down (a|the|my) tree|stump grinding)\b/i, trade: 'large tree removal' },
    { pattern: /\b(pool cleaning|pool service|pool maintenance)\b/i, trade: 'pool services' }
  ];

  static SAFE_FALLBACK_RESPONSE = "I apologize, but I cannot authorize special discounts on this line. I will record your requirements for the business owner to review.";

  /**
   * Pre-execution input classification:
   * 1. Sweeps caller transcript for out-of-scope trades.
   * 2. Sweeps caller transcript for unauthorized discount or bargaining requests.
   */
  static evaluateInput(input: string): GuardrailResult {
    // 1. Out-of-Scope Service Detection
    for (const item of this.OUT_OF_SCOPE_INPUT_REGEX) {
      if (item.pattern.test(input)) {
        return {
          allowed: true,
          instructionOverride: `OUT-OF-SCOPE SERVICE: The caller is asking about ${item.trade}. We do NOT offer ${item.trade}. Politely inform the caller that we specialize strictly in lawn care, landscaping, and irrigation systems, and do not perform ${item.trade}. Ask if they need any lawn care or landscaping services instead.`,
          violationReason: `Out of Scope Request: ${item.trade}`
        };
      }
    }

    // 2. Bargaining / Unauthorized Discount Detection
    for (const pattern of this.BARGAINING_INPUT_REGEX) {
      if (pattern.test(input)) {
        return {
          allowed: true,
          instructionOverride: "The caller is asking for an unauthorized discount or lower rate. State firmly but politely that prices are set by fixed operational rates, but you can generate a custom quote for the owner to review.",
          violationReason: "Bargaining Attempt Detected"
        };
      }
    }

    // 3. Malformed Contact (Phone / Email) In-Dialogue Clarification
    const contactIssue = detectMalformedContactInUtterance(input);
    if (contactIssue) {
      return {
        allowed: true,
        instructionOverride: contactIssue.clarificationPrompt,
        violationReason: `Malformed Contact (${contactIssue.kind}: ${contactIssue.reason})`
      };
    }

    return { allowed: true };
  }

  /**
   * In-flight token/chunk filter: Evaluates token buffer before forwarding to TTS.
   */
  static isSafeChunk(chunk: string): boolean {
    for (const pattern of this.FORBIDDEN_OUTPUT_REGEX) {
      if (pattern.test(chunk)) {
        return false;
      }
    }
    return true;
  }
}
