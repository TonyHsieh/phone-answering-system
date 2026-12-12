import { describe, it, expect } from 'vitest';
import {
  isCompleteShortAnswer,
  needsThinkingPatience,
  computeEndpointingDelayMs,
  formatPhoneNumbersForTTS,
} from '../src/core/turnTaking.js';

describe('turnTaking (Adaptive Endpointing & Hesitation Patience)', () => {
  it('recognizes crisp complete short answers and avoids premature cut-in on mid-thought periods', () => {
    expect(isCompleteShortAnswer('Yes')).toBe(true);
    expect(isCompleteShortAnswer('94582')).toBe(true);
    expect(isCompleteShortAnswer('zip code 94582')).toBe(true);
    expect(isCompleteShortAnswer('925-555-1234')).toBe(true);
    expect(isCompleteShortAnswer('um')).toBe(false);

    expect(
      computeEndpointingDelayMs({ text: 'Yes', baseTimeoutMs: 750, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(200);
    expect(
      computeEndpointingDelayMs({ text: '94582', baseTimeoutMs: 750, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(200);
    // Deepgram smart_format adds "." on pauses; should wait 450ms, not 100ms
    expect(
      computeEndpointingDelayMs({ text: 'I need mowing.', baseTimeoutMs: 750, speechFinal: true, msSinceBargeIn: 5000 })
    ).toBe(450);
  });

  it('grants extra patience on thinking fillers, incomplete phone digits, and trailing clauses', () => {
    expect(needsThinkingPatience('My yard is about, um').reason).toBe('hesitation_filler');
    expect(needsThinkingPatience('Hold on').reason).toBe('hesitation_filler');
    expect(needsThinkingPatience('My number is 925 555').reason).toBe('incomplete_digits');
    expect(needsThinkingPatience('I need mowing and').reason).toBe('trailing_clause');

    const fillerDelay = computeEndpointingDelayMs({
      text: 'I have a big yard, uh',
      baseTimeoutMs: 750,
      speechFinal: true,
      msSinceBargeIn: 5000,
    });
    expect(fillerDelay).toBeGreaterThanOrEqual(1600);

    const midNumberDelay = computeEndpointingDelayMs({
      text: '925 555',
      baseTimeoutMs: 750,
      speechFinal: true,
      msSinceBargeIn: 5000,
    });
    expect(midNumberDelay).toBeGreaterThanOrEqual(1600);
  });

  it('formats 10-digit phone numbers digit-by-digit for natural TTS playback without touching zips or prices', () => {
    expect(formatPhoneNumbersForTTS('We will text 510-397-8886 shortly.')).toBe(
      'We will text 5 1 0, 3 9 7, 8 8 8 6 shortly.'
    );
    expect(formatPhoneNumbersForTTS('Got (925) 555-1234 and +15103978886.')).toBe(
      'Got 9 2 5, 5 5 5, 1 2 3 4 and 5 1 0, 3 9 7, 8 8 8 6.'
    );
    expect(formatPhoneNumbersForTTS('Zip code 94582, total $239.00.')).toBe(
      'Zip code 94582, total $239.00.'
    );
  });

  it('respects barge-in grace window and fast test-mode timeout', () => {
    expect(
      computeEndpointingDelayMs({ text: 'Yes', baseTimeoutMs: 750, speechFinal: true, msSinceBargeIn: 500 })
    ).toBe(1100);
    expect(
      computeEndpointingDelayMs({ text: 'um', baseTimeoutMs: 50, speechFinal: true, msSinceBargeIn: 100 })
    ).toBe(50);
  });
});
