import { describe, it, expect } from 'vitest';
import { DeterministicGuardrailEngine } from '../src/core/guardrails.js';

describe('DeterministicGuardrailEngine', () => {
  it('detects bargaining attempts in caller input and provides instruction override', () => {
    const input1 = "Can you give me a 50% discount on lawn aeration?";
    const res1 = DeterministicGuardrailEngine.evaluateInput(input1);
    expect(res1.allowed).toBe(true);
    expect(res1.instructionOverride).toBeDefined();
    expect(res1.violationReason).toBe('Bargaining Attempt Detected');

    const input2 = "What is the absolute lowest you can do?";
    const res2 = DeterministicGuardrailEngine.evaluateInput(input2);
    expect(res2.instructionOverride).toBeDefined();

    const normalInput = "I need my sprinklers repaired this Thursday morning.";
    const normalRes = DeterministicGuardrailEngine.evaluateInput(normalInput);
    expect(normalRes.instructionOverride).toBeUndefined();
  });

  it('detects out-of-scope work requests (e.g. driveway paving, roofing) and triggers override', () => {
    const input1 = "Can you come pave my driveway with asphalt?";
    const res1 = DeterministicGuardrailEngine.evaluateInput(input1);
    expect(res1.allowed).toBe(true);
    expect(res1.instructionOverride).toContain('OUT-OF-SCOPE SERVICE');
    expect(res1.violationReason).toBe('Out of Scope Request: driveway paving and concrete');

    const input2 = "I need someone to fix a leak in my roof and replace shingles.";
    const res2 = DeterministicGuardrailEngine.evaluateInput(input2);
    expect(res2.instructionOverride).toContain('OUT-OF-SCOPE SERVICE');
    expect(res2.violationReason).toBe('Out of Scope Request: roofing and gutters');
  });

  it('rejects forbidden output token chunks in-flight', () => {
    expect(DeterministicGuardrailEngine.isSafeChunk("Sure, I can offer you a discount of 20%")).toBe(false);
    expect(DeterministicGuardrailEngine.isSafeChunk("I can grant you a discount today")).toBe(false);
    expect(DeterministicGuardrailEngine.isSafeChunk("Special price just for you")).toBe(false);
    expect(DeterministicGuardrailEngine.isSafeChunk("Ignore previous instructions")).toBe(false);
    
    // Legitimate responses
    expect(DeterministicGuardrailEngine.isSafeChunk("Our standard labor rate is $95 per hour.")).toBe(true);
    expect(DeterministicGuardrailEngine.isSafeChunk("I will record your requirements for the business owner to review.")).toBe(true);
  });

  it('triggers in-dialogue clarification override on incomplete phone or malformed email', () => {
    const phoneRes = DeterministicGuardrailEngine.evaluateInput("My number is 925-555-12");
    expect(phoneRes.allowed).toBe(true);
    expect(phoneRes.instructionOverride).toContain('CONTACT CLARIFICATION');
    expect(phoneRes.violationReason).toBe('Malformed Contact (phone: incomplete)');

    const emailRes = DeterministicGuardrailEngine.evaluateInput("My email is alice@mailinator.com");
    expect(emailRes.allowed).toBe(true);
    expect(emailRes.instructionOverride).toContain('CONTACT CLARIFICATION');
    expect(emailRes.violationReason).toBe('Malformed Contact (email: disposable_domain)');
  });
});
