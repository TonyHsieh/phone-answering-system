import { z } from 'zod';

export type PhoneValidationReason = 'incomplete' | 'invalid_nanp' | 'dummy_number' | 'invalid_format';
export interface PhoneValidationResult { valid: boolean; e164?: string; digitCount: number; reason?: PhoneValidationReason; }

export type EmailValidationReason = 'invalid_format' | 'disposable_domain';
export interface EmailValidationResult { valid: boolean; normalized?: string; reason?: EmailValidationReason; }

export interface ContactClarification {
  kind: 'phone' | 'email';
  reason: PhoneValidationReason | EmailValidationReason;
  clarificationPrompt: string;
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'tempmail.com', '10minutemail.com',
  'throwaway.email', 'yopmail.com', 'trashmail.com', 'sharklasers.com',
]);

const EmailSchema = z.string().trim().toLowerCase().max(254).email();
const SEQUENTIAL_NUMBERS = new Set(['1234567890', '0123456789', '9876543210']);

function emailClarification(reason: EmailValidationReason): ContactClarification {
  return {
    kind: 'email',
    reason,
    clarificationPrompt:
      reason === 'disposable_domain'
        ? 'CONTACT CLARIFICATION: The caller gave a disposable email address. Politely ask for a permanent email address so we can send their quote.'
        : 'CONTACT CLARIFICATION: The email address sounded incomplete or invalid. Politely ask the caller to repeat and spell their email address clearly.',
  };
}

export function normalizeToE164(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (digits.length > 0) return `+${digits}`;
  return trimmed;
}

export function validatePhoneNumber(raw: string): PhoneValidationResult {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');

  if (digits.length < 10) {
    return { valid: false, digitCount: digits.length, reason: 'incomplete' };
  }

  let national = '';
  if (digits.length === 10) {
    national = digits;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    national = digits.slice(1);
  } else if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 15) {
    if (/^(\d)\1+$/.test(digits)) {
      return { valid: false, digitCount: digits.length, reason: 'dummy_number' };
    }
    return { valid: true, e164: normalizeToE164(trimmed), digitCount: digits.length };
  } else {
    return { valid: false, digitCount: digits.length, reason: 'invalid_format' };
  }

  const area = national.slice(0, 3);
  const exchange = national.slice(3, 6);
  const subscriber = national.slice(6, 10);

  if (!/^[2-9]\d{2}$/.test(area) || area.endsWith('11')) {
    return { valid: false, digitCount: digits.length, reason: 'invalid_nanp' };
  }
  if (!/^[2-9]\d{2}$/.test(exchange) || exchange.endsWith('11')) {
    return { valid: false, digitCount: digits.length, reason: 'invalid_nanp' };
  }

  const isReservedFictional =
    exchange === '555' && subscriber >= '0100' && subscriber <= '0199';
  const isAllSameDigit = /^(\d)\1{9}$/.test(national);
  if (isReservedFictional || isAllSameDigit || SEQUENTIAL_NUMBERS.has(national)) {
    return { valid: false, digitCount: digits.length, reason: 'dummy_number' };
  }

  return { valid: true, e164: normalizeToE164(trimmed), digitCount: digits.length };
}

export function validateEmail(raw: string): EmailValidationResult {
  const parsed = EmailSchema.safeParse(raw);
  if (!parsed.success) {
    return { valid: false, reason: 'invalid_format' };
  }
  const normalized = parsed.data;
  const [local, domain] = normalized.split('@');
  if (!local || !domain || local.length > 64 || normalized.includes('..')) {
    return { valid: false, reason: 'invalid_format' };
  }
  const tld = domain.split('.').pop() ?? '';
  if (!/^[a-z]{2,24}$/.test(tld)) {
    return { valid: false, reason: 'invalid_format' };
  }
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { valid: false, reason: 'disposable_domain' };
  }
  return { valid: true, normalized };
}

export function detectMalformedContactInUtterance(
  utterance: string
): ContactClarification | null {
  const trimmed = utterance.trim();
  if (!trimmed) return null;

  // 1. Check explicit email candidates (including spoken "at ... dot ...")
  if (/@|\bemail\b/i.test(trimmed)) {
    const directMatch = trimmed.match(/[^\s,;]+@[^\s,;]+/);
    if (directMatch) {
      const check = validateEmail(directMatch[0].replace(/[.,!?]+$/, ''));
      if (!check.valid && check.reason) return emailClarification(check.reason);
    } else if (/\bemail\b/i.test(trimmed) && /\bat\b/i.test(trimmed)) {
      const spoken = trimmed.match(/([a-z0-9._%+-]+)\s+at\s+([a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)*)/i);
      const candidate = spoken ? `${spoken[1]}@${spoken[2].replace(/\s+dot\s+/gi, '.')}` : '';
      const check = validateEmail(candidate);
      if (!check.valid && check.reason) return emailClarification(check.reason);
    }
  }

  // 2. Check phone number candidates while ignoring zip codes, currency, and measurements
  const isNonPhoneNumeric =
    /\$\d|\b(zip|postal|code|sq\.?\s*ft|square\s*feet|acres?|dollars?|bucks|hours?|minutes?|address)\b/i.test(
      trimmed
    );
  const hasPhoneCue = /\b(phone|number|reach me|call me|text me|cell|mobile)\b/i.test(trimmed);
  const phoneClusters = hasPhoneCue
    ? trimmed.match(/(?:\+?\d[\d\s().-]{2,}\d)/g)
    : trimmed.match(/(?:\+?\d[\d\s().-]{6,}\d)/g);

  if (phoneClusters && phoneClusters.length > 0 && (!isNonPhoneNumeric || hasPhoneCue)) {
    // If any numeric cluster in the utterance is already a valid phone number,
    // ignore unrelated numbers (like zip codes or street numbers) in the same sentence.
    const hasValidPhone = phoneClusters.some((c) => validatePhoneNumber(c).valid);
    if (!hasValidPhone) {
      const candidate = phoneClusters[phoneClusters.length - 1];
      const check = validatePhoneNumber(candidate);
      if (!check.valid && check.reason) {
        return {
          kind: 'phone',
          reason: check.reason,
          clarificationPrompt:
            check.reason === 'incomplete'
              ? 'CONTACT CLARIFICATION: The caller gave an incomplete phone number (fewer than 10 digits). Immediately ask: "I didn\'t quite catch all 10 digits of your phone number. Could you repeat that for me?"'
              : 'CONTACT CLARIFICATION: The phone number does not look like a valid 10-digit US/Canada number. Politely ask the caller to confirm their 10-digit area code and phone number.',
        };
      }
    }
  }

  return null;
}
