import crypto from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { ServiceContainer } from '../src/core/container.js';
import { EnvSchema, EnvConfig } from '../src/config/env.js';
import { QuoteEngine } from '../src/core/quoteEngine.js';
import { verifyBasicAuth, verifyTwilioSignature } from '../src/core/requestAuth.js';
import { escapeHtml } from '../src/views/htmlEscape.js';

function makeEnv(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return EnvSchema.parse({
    NODE_ENV: 'test',
    ADAPTER_MODE: 'mock',
    PUBLIC_DOMAIN: 'example.trycloudflare.com',
    ...overrides
  });
}

function signTwilioRequest(authToken: string, url: string, body: Record<string, string>): string {
  const sortedKeys = Object.keys(body).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + (body[key] ?? '');
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

describe('Portal Security, Webhook Signatures, XSS Escaping & DB Health Probe', () => {
  const servers: FastifyInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await s.close();
    }
  });

  describe('requestAuth helpers & escapeHtml', () => {
    it('validates Basic Auth credentials with constant-time comparison', () => {
      const valid = `Basic ${Buffer.from('anyuser:s3cr3t!').toString('base64')}`;
      const wrongPass = `Basic ${Buffer.from('anyuser:wrong').toString('base64')}`;
      const noColon = `Basic ${Buffer.from('nocolon').toString('base64')}`;

      expect(verifyBasicAuth(valid, 's3cr3t!')).toBe(true);
      expect(verifyBasicAuth(wrongPass, 's3cr3t!')).toBe(false);
      expect(verifyBasicAuth(noColon, 's3cr3t!')).toBe(false);
      expect(verifyBasicAuth('Bearer token', 's3cr3t!')).toBe(false);
      expect(verifyBasicAuth(undefined, 's3cr3t!')).toBe(false);
    });

    it('validates Twilio HMAC-SHA1 signatures', () => {
      const token = 'twilio_test_auth_token_123';
      const url = 'https://example.trycloudflare.com/voice/incoming';
      const body = { From: '+15559876543', To: '+15551234567' };
      const sig = signTwilioRequest(token, url, body);

      expect(verifyTwilioSignature({ authToken: token, signature: sig, url, body })).toBe(true);
      expect(verifyTwilioSignature({ authToken: token, signature: 'spoofed', url, body })).toBe(false);
      expect(verifyTwilioSignature({ authToken: token, signature: undefined, url, body })).toBe(false);
    });

    it('escapes all 5 HTML special characters', () => {
      expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
        '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;'
      );
      expect(escapeHtml(null)).toBe('');
      expect(escapeHtml(undefined)).toBe('');
    });
  });

  describe('Must-Fix #1: Portal Basic Auth', () => {
    it('returns 401 with WWW-Authenticate when ADMIN_PASSWORD is set and credentials are missing/wrong, and 200 when valid', async () => {
      const env = makeEnv({ ADMIN_PASSWORD: 'portal-secret-password' });
      const container = ServiceContainer.createMockContainer(env);
      const server = await buildServer(container, env);
      servers.push(server);
      await server.ready();

      const validAuth = `Basic ${Buffer.from('owner:portal-secret-password').toString('base64')}`;
      const badAuth = `Basic ${Buffer.from('owner:wrong-password').toString('base64')}`;

      for (const route of [
        { method: 'GET' as const, url: '/office' },
        { method: 'GET' as const, url: '/admin' },
        { method: 'POST' as const, url: '/api/simulator/chat', payload: { messages: [{ role: 'user', content: 'Hi' }] } }
      ]) {
        const missingRes = await server.inject(route);
        expect(missingRes.statusCode).toBe(401);
        expect(missingRes.headers['www-authenticate']).toBe('Basic realm="AI Voice Gateway"');

        const wrongRes = await server.inject({
          ...route,
          headers: { authorization: badAuth }
        });
        expect(wrongRes.statusCode).toBe(401);

        const okRes = await server.inject({
          ...route,
          headers: { authorization: validAuth }
        });
        expect(okRes.statusCode).toBe(200);
      }

      // Public health endpoint remains accessible without auth
      const healthRes = await server.inject({ method: 'GET', url: '/healthz' });
      expect(healthRes.statusCode).toBe(200);
    });
  });

  describe('Must-Fix #1: Twilio Webhook Signature Verification', () => {
    it('accepts valid HMAC-SHA1 signature and rejects missing/spoofed signatures in live mode', async () => {
      const authToken = 'live_twilio_auth_secret';
      const env = makeEnv({
        ADAPTER_MODE: 'live',
        TWILIO_AUTH_TOKEN: authToken,
        PUBLIC_DOMAIN: 'voice.example.com'
      });
      const container = ServiceContainer.createMockContainer(env);
      const server = await buildServer(container, env);
      servers.push(server);
      await server.ready();

      const incomingBody = { From: '+15551112222', To: '+15559998888' };
      const incomingUrl = 'https://voice.example.com/voice/incoming';
      const validIncomingSig = signTwilioRequest(authToken, incomingUrl, incomingBody);

      // Missing signature -> 403
      const missingIncoming = await server.inject({
        method: 'POST',
        url: '/voice/incoming',
        headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'voice.example.com' },
        payload: 'From=%2B15551112222&To=%2B15559998888'
      });
      expect(missingIncoming.statusCode).toBe(403);

      // Spoofed signature -> 403
      const spoofedIncoming = await server.inject({
        method: 'POST',
        url: '/voice/incoming',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'voice.example.com',
          'x-twilio-signature': 'AAAAAAAAAAAAAAAAAAAAAAAAAAA='
        },
        payload: 'From=%2B15551112222&To=%2B15559998888'
      });
      expect(spoofedIncoming.statusCode).toBe(403);

      // Valid signature -> 200
      const okIncoming = await server.inject({
        method: 'POST',
        url: '/voice/incoming',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'voice.example.com',
          'x-twilio-signature': validIncomingSig
        },
        payload: 'From=%2B15551112222&To=%2B15559998888'
      });
      expect(okIncoming.statusCode).toBe(200);

      // SMS status webhook: spoofed -> 403, valid -> 200
      const smsBody = { MessageSid: 'SM12345', MessageStatus: 'delivered', To: '+15551112222' };
      const smsUrl = 'https://voice.example.com/webhooks/twilio/sms-status';
      const validSmsSig = signTwilioRequest(authToken, smsUrl, smsBody);

      const spoofedSms = await server.inject({
        method: 'POST',
        url: '/webhooks/twilio/sms-status',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'voice.example.com',
          'x-twilio-signature': 'invalid-sig'
        },
        payload: 'MessageSid=SM12345&MessageStatus=delivered&To=%2B15551112222'
      });
      expect(spoofedSms.statusCode).toBe(403);

      const okSms = await server.inject({
        method: 'POST',
        url: '/webhooks/twilio/sms-status',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'voice.example.com',
          'x-twilio-signature': validSmsSig
        },
        payload: 'MessageSid=SM12345&MessageStatus=delivered&To=%2B15551112222'
      });
      expect(okSms.statusCode).toBe(200);
    });
  });

  describe('Must-Fix #2: Stored XSS Escaping', () => {
    it('escapes malicious script tags on /office, /quotes/review, and /admin', async () => {
      const env = makeEnv();
      const container = ServiceContainer.createMockContainer(env);
      const tenant = await container.repo.ensureDefaultTenant();

      const xss = '<script>alert(1)</script>';
      const escapedXss = '&lt;script&gt;alert(1)&lt;/script&gt;';

      const customer = await container.repo.findOrCreateCustomer(
        tenant.id,
        '+15557778888',
        `Evil ${xss}`
      );
      await container.repo.saveCallAudit({
        tenantId: tenant.id,
        twilioCallSid: 'CA_XSS_TEST_12345',
        rawTranscript: `Caller said ${xss}`,
        durationSeconds: 12,
        guardrailViolations: [xss]
      });

      const quoteEngine = new QuoteEngine(container.repo, container.queue);
      const quote = await quoteEngine.generateTwoTierQuote({
        tenantId: tenant.id,
        customerId: customer.id,
        rawPayload: {
          serviceType: `Mowing ${xss}`,
          scopeDescription: `Trim yard ${xss}`,
          laborHoursEstimate: 2,
          materialsEstimate: 20,
          riskFactor: 1.0,
          reasoningJustification: `Notes ${xss}`,
          lineItems: [
            { title: `Item ${xss}`, description: `Desc ${xss}`, amount: 210 }
          ]
        }
      });

      const server = await buildServer(container, env);
      servers.push(server);
      await server.ready();

      const officeRes = await server.inject({ method: 'GET', url: '/office' });
      expect(officeRes.statusCode).toBe(200);
      expect(officeRes.body).toContain(escapedXss);
      expect(officeRes.body).not.toContain(xss);

      const reviewRes = await server.inject({
        method: 'GET',
        url: `/quotes/review?token=${quote.magicToken}`
      });
      expect(reviewRes.statusCode).toBe(200);
      expect(reviewRes.body).toContain(escapedXss);
      expect(reviewRes.body).not.toContain(xss);

      const adminRes = await server.inject({ method: 'GET', url: '/admin' });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.body).toContain(escapedXss);
      expect(adminRes.body).not.toContain(xss);
    });
  });

  describe('Must-Fix #4: Honest DB Health Probe', () => {
    it('reports dbConnected: false on /admin/api/status when repository throws', async () => {
      const env = makeEnv();
      const container = ServiceContainer.createMockContainer(env);
      container.repo.ensureDefaultTenant = async () => {
        throw new Error('PostgreSQL connection refused');
      };

      const server = await buildServer(container, env);
      servers.push(server);
      await server.ready();

      const res = await server.inject({ method: 'GET', url: '/admin/api/status' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.dbConnected).toBe(false);
    });

    it('uses repo.isConnected() when available', async () => {
      const env = makeEnv();
      const container = ServiceContainer.createMockContainer(env);
      (container.repo as unknown as { isConnected: () => Promise<boolean> }).isConnected = async () => false;

      const server = await buildServer(container, env);
      servers.push(server);
      await server.ready();

      const res = await server.inject({ method: 'GET', url: '/admin/api/status' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.dbConnected).toBe(false);
    });
  });
});
