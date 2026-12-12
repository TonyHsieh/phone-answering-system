import crypto from 'node:crypto';

/**
 * Verifies an HTTP Basic Authorization header against an expected password
 * using constant-time comparison. Accepts any username with a matching password.
 */
export function verifyBasicAuth(
  authHeader: string | undefined,
  expectedPassword: string
): boolean {
  if (!authHeader || !expectedPassword) return false;
  const match = /^Basic\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return false;
  }

  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return false;

  const providedPassword = decoded.slice(colonIdx + 1);
  const providedDigest = crypto.createHash('sha256').update(providedPassword, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedPassword, 'utf8').digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * Verifies a Twilio webhook X-Twilio-Signature header using HMAC-SHA1 over
 * the full request URL concatenated with lexicographically sorted form params.
 */
export function verifyTwilioSignature(params: {
  authToken: string;
  signature: string | undefined;
  url: string;
  body: Record<string, string>;
}): boolean {
  const { authToken, signature, url, body } = params;
  if (!authToken || !signature) return false;

  const sortedKeys = Object.keys(body || {}).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + (body[key] ?? '');
  }

  const expected = crypto
    .createHmac('sha1', authToken)
    .update(data, 'utf8')
    .digest('base64');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;

  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}
