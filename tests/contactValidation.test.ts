import { describe, it, expect } from 'vitest';
import {
  normalizeToE164,
  validatePhoneNumber,
  validateEmail,
  detectMalformedContactInUtterance,
} from '../src/core/contactValidation.js';

describe('normalizeToE164', () => {
  it('normalizes 10-digit, 11-digit NANP, international, test, and empty phone inputs', () => {
    expect(normalizeToE164('(510) 397-8886')).toBe('+15103978886');
    expect(normalizeToE164('1-510-397-8886')).toBe('+15103978886');
    expect(normalizeToE164('+1 (510) 397-8886')).toBe('+15103978886');
    expect(normalizeToE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizeToE164('+15551234567')).toBe('+15551234567');
    expect(normalizeToE164('   ')).toBe('');
  });
});

describe('validatePhoneNumber (NANP & E.164)', () => {
  it('accepts valid 10-digit and +1 11-digit NANP numbers and normalizes to E.164', () => {
    expect(validatePhoneNumber('(925) 555-1234')).toEqual({
      valid: true,
      e164: '+19255551234',
      digitCount: 10,
    });
    expect(validatePhoneNumber('+1 415-867-5309')).toEqual({
      valid: true,
      e164: '+14158675309',
      digitCount: 11,
    });
    expect(validatePhoneNumber('1-650-253-0000')).toEqual({
      valid: true,
      e164: '+16502530000',
      digitCount: 11,
    });
  });

  it('accepts valid international E.164 numbers and rejects repeated-digit international dummies', () => {
    expect(validatePhoneNumber('+44 20 7946 0958')).toEqual({
      valid: true,
      e164: '+442079460958',
      digitCount: 12,
    });
    expect(validatePhoneNumber('+444444444444').reason).toBe('dummy_number');
  });

  it('rejects incomplete phone numbers with fewer than 10 digits', () => {
    const res = validatePhoneNumber('925-555-12');
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('incomplete');
    expect(res.digitCount).toBe(8);
  });

  it('rejects invalid NANP area codes and exchanges (0xx, 1xx, N11)', () => {
    expect(validatePhoneNumber('125-555-1234').reason).toBe('invalid_nanp');
    expect(validatePhoneNumber('911-555-1234').reason).toBe('invalid_nanp');
    expect(validatePhoneNumber('925-055-1234').reason).toBe('invalid_nanp');
    expect(validatePhoneNumber('925-411-1234').reason).toBe('invalid_nanp');
  });

  it('rejects reserved fictional 555-0100..0199, repeated digits, sequential, and overlong formats', () => {
    expect(validatePhoneNumber('415-555-0199').reason).toBe('dummy_number');
    expect(validatePhoneNumber('415-555-0100').reason).toBe('dummy_number');
    expect(validatePhoneNumber('222-222-2222').reason).toBe('dummy_number');
    expect(validatePhoneNumber('123-456-7890').reason).toBe('invalid_nanp');
    expect(validatePhoneNumber('234567890123').reason).toBe('invalid_format');
  });
});

describe('validateEmail (RFC 5322 & disposable blocklist)', () => {
  it('accepts and normalizes valid email addresses', () => {
    expect(validateEmail('  Jane.Doe+lawn@Example.COM  ')).toEqual({
      valid: true,
      normalized: 'jane.doe+lawn@example.com',
    });
  });

  it('rejects malformed email addresses and invalid TLDs', () => {
    expect(validateEmail('not-an-email').reason).toBe('invalid_format');
    expect(validateEmail('bob@localhost').reason).toBe('invalid_format');
    expect(validateEmail('bob..smith@example.com').reason).toBe('invalid_format');
    expect(validateEmail('bob@example.123').reason).toBe('invalid_format');
  });

  it('rejects disposable email domains', () => {
    expect(validateEmail('tempuser@mailinator.com')).toEqual({
      valid: false,
      reason: 'disposable_domain',
    });
    expect(validateEmail('test@10minutemail.com').reason).toBe('disposable_domain');
  });
});

describe('detectMalformedContactInUtterance', () => {
  it('triggers clarification on incomplete or dummy phone numbers', () => {
    const incomplete = detectMalformedContactInUtterance('My phone number is 925-555-12');
    expect(incomplete?.kind).toBe('phone');
    expect(incomplete?.reason).toBe('incomplete');
    expect(incomplete?.clarificationPrompt).toContain('all 10 digits');

    const dummy = detectMalformedContactInUtterance('You can reach me at 415-555-0199');
    expect(dummy?.kind).toBe('phone');
    expect(dummy?.reason).toBe('dummy_number');
  });

  it('triggers clarification on malformed or disposable emails (direct and spoken)', () => {
    const badDirect = detectMalformedContactInUtterance('My email is jane@invalid');
    expect(badDirect?.kind).toBe('email');
    expect(badDirect?.reason).toBe('invalid_format');

    const disposable = detectMalformedContactInUtterance('Send it to demo@mailinator.com');
    expect(disposable?.kind).toBe('email');
    expect(disposable?.reason).toBe('disposable_domain');

    const badSpoken = detectMalformedContactInUtterance('My email is jane at gmail');
    expect(badSpoken?.kind).toBe('email');
    expect(badSpoken?.reason).toBe('invalid_format');
  });

  it('returns null for valid contacts, zip codes, currency, and yard measurements', () => {
    expect(detectMalformedContactInUtterance('My phone is 925-555-1234')).toBeNull();
    expect(detectMalformedContactInUtterance('My email is jane@example.com')).toBeNull();
    expect(detectMalformedContactInUtterance('My email is jane at example dot com')).toBeNull();
    expect(detectMalformedContactInUtterance('My zip code is 94582')).toBeNull();
    expect(detectMalformedContactInUtterance('$945.82')).toBeNull();
    expect(detectMalformedContactInUtterance('The yard is about 5000 sq ft')).toBeNull();
  });
});
