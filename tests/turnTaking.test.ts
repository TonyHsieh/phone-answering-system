import { describe, it, expect } from 'vitest';
import {
  isCompleteShortAnswer,
  needsThinkingPatience,
  computeEndpointingDelayMs,
} from '../src/core/turnTaking.js';

describe('turnTaking (Adaptive Endpointing & Hesitation Patience)', () => {
  it('recognizes crisp complete short answers and dispatches fast on speechFinal', () => {
    expect(isCompleteShortAnswer('Yes')).toBe(true);
    expect(isCompleteShortAnswer('94582')).toBe(true);
    expect(isCompleteShortAnswer('zip code 94582')).toBe(true);
    expect(isCompleteShortAnswer('925-555-1234')).toBe(true);
    expect(isCompleteShortAnswer('um')).toBe(false);

    expect(
      computeEndpointingDelayMs({ text: 'Yes', baseTimeoutMs: 550, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(100);
    expect(
      computeEndpointingDelayMs({ text: '94582', baseTimeoutMs: 550, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(100);
    expect(
      computeEndpointingDelayMs({ text: 'Sarah Lin', baseTimeoutMs: 550, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(220);
  });

  it('grants extra patience on thinking fillers, incomplete phone digits, and trailing clauses', () => {
    expect(needsThinkingPatience('My yard is about, um').reason).toBe('hesitation_filler');
    expect(needsThinkingPatience('Hold on').reason).toBe('hesitation_filler');
    expect(needsThinkingPatience('My number is 925 555').reason).toBe('incomplete_digits');
    expect(needsThinkingPatience('I need mowing and').reason).toBe('trailing_clause');

    const fillerDelay = computeEndpointingDelayMs({
      text: 'I have a big yard, uh',
      baseTimeoutMs: 550,
      speechFinal: true,
      msSinceBargeIn: 5000,
    });
    expect(fillerDelay).toBeGreaterThanOrEqual(1400);

    const midNumberDelay = computeEndpointingDelayMs({
      text: '925 555',
      baseTimeoutMs: 550,
      speechFinal: true,
      msSinceBargeIn: 5000,
    });
    expect(midNumberDelay).toBeGreaterThanOrEqual(1400);
  });

  it('respects barge-in grace window and fast test-mode timeout', () => {
    expect(
      computeEndpointingDelayMs({ text: 'Yes', baseTimeoutMs: 550, speechFinal: true, msSinceBargeIn: 500 })
    ).toBe(950);
    expect(
      computeEndpointingDelayMs({ text: 'um', baseTimeoutMs: 50, speechFinal: true, msSinceBargeIn: 100 })
    ).toBe(50);
  });
});
