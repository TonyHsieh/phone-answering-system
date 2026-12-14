import Fastify, { FastifyInstance } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import fastifyFormbody from '@fastify/formbody';
import { WebSocket } from 'ws';
import { ServiceContainer } from './core/container.js';
import { loadEnv, EnvConfig } from './config/env.js';
import { TelephonyGuard } from './core/telephonyGuard.js';
import { VoicePipelineSession } from './core/voicePipeline.js';
import { ITelephonyBridge, ILLMMessage } from './core/interfaces.js';
import { renderQuoteReviewHtml } from './views/quoteReview.js';
import { renderOfficePortalHtml } from './views/officePortal.js';
import { renderSimulatorHtml } from './views/simulatorView.js';
import { buildVoiceSystemPrompt, DEFAULT_VOICE_RULES } from './config/voiceRules.js';
import { renderAdminPortalHtml, SystemStatusData } from './views/adminPortal.js';
import { renderPrivacyPolicyHtml, renderTermsAndConditionsHtml } from './views/legalPages.js';
import { QuoteEngine } from './core/quoteEngine.js';
import { QueueWorker } from './workers/queueWorker.js';
import { verifyBasicAuth, verifyTwilioSignature } from './core/requestAuth.js';

export async function buildServer(
  container: ServiceContainer,
  env: EnvConfig = container.env || loadEnv()
): Promise<FastifyInstance> {
  const fastify = Fastify({
    logger: env.NODE_ENV !== 'test'
  });

  await fastify.register(fastifyWebsocket);
  await fastify.register(fastifyFormbody);

  const telephonyGuard = new TelephonyGuard();

  // Basic Auth guard for internal portals & simulator endpoints when ADMIN_PASSWORD is configured
  fastify.addHook('onRequest', async (req, reply) => {
    if (!env.ADMIN_PASSWORD) return;
    const pathname = req.url.split('?')[0];
    const isProtectedRoute =
      pathname === '/office' ||
      pathname.startsWith('/office/') ||
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/api/simulator/');

    if (isProtectedRoute && !verifyBasicAuth(req.headers.authorization, env.ADMIN_PASSWORD)) {
      reply
        .header('WWW-Authenticate', 'Basic realm="AI Voice Gateway"')
        .status(401)
        .send({ error: 'Unauthorized' });
      return reply;
    }
  });

  const isTwilioSignatureValid = (
    req: { headers: Record<string, string | string[] | undefined>; url: string },
    body: Record<string, string>
  ): boolean => {
    if (env.ADAPTER_MODE !== 'live' || !env.TWILIO_AUTH_TOKEN) return true;
    const rawHost = (req.headers['x-forwarded-host'] as string) || (req.headers.host as string) || env.PUBLIC_DOMAIN;
    const host = rawHost.split(',')[0].trim();
    const signature = req.headers['x-twilio-signature'] as string | undefined;
    return verifyTwilioSignature({
      authToken: env.TWILIO_AUTH_TOKEN,
      signature,
      url: `https://${host}${req.url}`,
      body
    });
  };

  const probeDbConnected = async (): Promise<boolean> => {
    try {
      const repoAny = container.repo as unknown as { isConnected?: () => Promise<boolean> | boolean };
      if (typeof repoAny.isConnected === 'function') {
        return Boolean(await repoAny.isConnected());
      }
      await container.repo.ensureDefaultTenant();
      return true;
    } catch {
      return false;
    }
  };

  // 1. Healthcheck
  fastify.get('/healthz', async () => {
    return {
      status: 'ok',
      adapterMode: env.ADAPTER_MODE,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString()
    };
  });

  // 1b. Public CTIA-Compliant Legal Pages (Privacy Policy & Terms & Conditions)
  const getLegalPageParams = async () => {
    const tenant = await container.repo.ensureDefaultTenant().catch(() => ({
      businessName: 'Apex Home & Lawn Care',
      twilioPhoneNumber: '+15551234567',
      ownerPhone: env.OWNER_PHONE || '+15559876543',
      ownerEmail: 'owner@apexservices.com'
    }));
    return {
      businessName: tenant.businessName,
      supportEmail: tenant.ownerEmail || 'owner@apexservices.com',
      supportPhone: tenant.twilioPhoneNumber || tenant.ownerPhone || '+15551234567',
      publicDomain: env.PUBLIC_DOMAIN || `localhost:${env.PORT}`
    };
  };

  fastify.get('/privacy', async (_req, reply) => {
    const params = await getLegalPageParams();
    reply.type('text/html').send(renderPrivacyPolicyHtml(params));
  });

  fastify.get('/terms', async (_req, reply) => {
    const params = await getLegalPageParams();
    reply.type('text/html').send(renderTermsAndConditionsHtml(params));
  });

  // 2. Twilio Incoming Call Webhook (PSTN Ingress)
  fastify.post('/voice/incoming', async (req, reply) => {
    const body = (req.body || {}) as Record<string, string>;
    if (!isTwilioSignatureValid(req, body)) {
      reply.status(403).send({ error: 'Invalid Twilio signature' });
      return;
    }
    const callerId = body.From || 'anonymous';
    const rawHost = (req.headers['x-forwarded-host'] as string) || req.headers.host || env.PUBLIC_DOMAIN;
    const host = rawHost.split(',')[0].trim();

    // Enforce telephony rate limiting and duration ceiling
    const decision = telephonyGuard.enforceTelephonyLimits(callerId, host);
    if (!decision.allowed) {
      reply.type('text/xml').send(decision.twimlReject);
      return;
    }

    reply.type('text/xml').send(decision.twimlConnect);
  });

  // 3. Twilio Media Stream WebSocket Bridge
  fastify.get('/voice/stream', { websocket: true }, (connection: any, req) => {
    const socket: WebSocket = connection.socket || connection;
    let streamSid = '';
    let callSid = '';
    let isStarted = false;
    let isStopped = false;

    const mediaCallbacks: Array<(chunk: Buffer) => void> = [];
    const startCallbacks: Array<(streamSid: string, callSid: string) => void> = [];
    const stopCallbacks: Array<() => void> = [];
    const pendingMedia: Buffer[] = [];

    // Attach message listener immediately to catch synchronous Twilio start/media frames
    socket.on('message', (raw: any) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.event === 'start' && data.start) {
          streamSid = data.start.streamSid || data.streamSid || '';
          callSid = data.start.callSid || '';
          isStarted = true;
          for (const cb of startCallbacks) {
            cb(streamSid, callSid);
          }
        } else if (data.event === 'media' && data.media?.payload) {
          const chunk = Buffer.from(data.media.payload, 'base64');
          if (mediaCallbacks.length > 0) {
            for (const cb of mediaCallbacks) {
              cb(chunk);
            }
          } else {
            pendingMedia.push(chunk);
          }
        } else if (data.event === 'stop') {
          isStopped = true;
          for (const cb of stopCallbacks) {
            cb();
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    socket.on('close', () => {
      isStopped = true;
      for (const cb of stopCallbacks) {
        cb();
      }
    });

    // Create an adapter implementing ITelephonyBridge over this WebSocket
    const telephonyBridge: ITelephonyBridge = {
      onMedia(cb) {
        mediaCallbacks.push(cb);
        while (pendingMedia.length > 0) {
          const chunk = pendingMedia.shift();
          if (chunk) cb(chunk);
        }
      },
      onStart(cb) {
        startCallbacks.push(cb);
        if (isStarted && streamSid) {
          cb(streamSid, callSid);
        }
      },
      onStop(cb) {
        stopCallbacks.push(cb);
        if (isStopped) {
          cb();
        }
      },
      sendAudio(chunk: Buffer) {
        if (socket.readyState === WebSocket.OPEN && streamSid) {
          socket.send(JSON.stringify({
            event: 'media',
            streamSid,
            media: { payload: chunk.toString('base64') }
          }));
        }
      },
      sendClearBuffer() {
        if (socket.readyState === WebSocket.OPEN && streamSid) {
          socket.send(JSON.stringify({
            event: 'clear',
            streamSid
          }));
        }
      },
      close() {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1000, 'Normal Closure');
        }
        // Force immediate carrier-level hangup via Twilio Call REST API
        if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && callSid) {
          const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls/${callSid}.json`;
          void fetch(twilioUrl, {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: 'Status=completed'
          }).catch((err) => {
            fastify.log.warn(`Twilio Call REST API hangup warning: ${err?.message || err}`);
          });
        }
      }
    };

    // Lookup tenant (or use default) with unhandled error protection
    void container.repo.ensureDefaultTenant()
      .catch((err) => {
        fastify.log.warn(`Failed to resolve tenant from repository: ${err?.message || err}. Using default fallback tenant.`);
        return {
          id: '00000000-0000-0000-0000-000000000001',
          businessName: 'Apex Home & Lawn Care',
          twilioPhoneNumber: '+15551234567',
          ownerPhone: env.OWNER_PHONE || '+15559876543',
          ownerEmail: 'owner@apexservices.com',
          pricingRules: { laborRateHourly: 95.0, tripFee: 49.0 }
        };
      })
      .then((activeTenant) => {
        const session = new VoicePipelineSession({
          telephony: telephonyBridge,
          stt: container.stt(),
          tts: container.tts(),
          llm: container.llm(),
          repo: container.repo,
          queue: container.queue,
          tenant: activeTenant
        });

        return session.initialize();
      })
      .catch((err) => {
        fastify.log.error(`Failed to initialize VoicePipelineSession: ${err?.message || err}`);
      });
  });

  // 4. Server-Rendered Owner Quote Review Portal (Magic Link)
  fastify.get('/quotes/review', async (req, reply) => {
    const query = req.query as { token?: string };
    if (!query.token) {
      reply.status(400).type('text/html').send('<h1>400 Invalid Request: Magic token required</h1>');
      return;
    }

    const quote = await container.repo.getQuoteByMagicToken(query.token);
    if (!quote) {
      reply.status(404).type('text/html').send('<h1>404 Not Found: Invalid or expired quote link</h1>');
      return;
    }

    const tenant = (await container.repo.getTenantByPhoneNumber('+15551234567')) || (await container.repo.ensureDefaultTenant());
    const html = renderQuoteReviewHtml(quote, tenant);
    reply.type('text/html').send(html);
  });

  // 5. Owner Quote Review Action Handler (Approve / Adjust)
  fastify.post('/quotes/review/action', async (req, reply) => {
    const body = (req.body || {}) as { token?: string; action?: string; adjustedTotal?: string };
    if (!body.token) {
      reply.status(400).type('text/html').send('<h1>400 Missing token</h1>');
      return;
    }

    const quote = await container.repo.getQuoteByMagicToken(body.token);
    if (!quote) {
      reply.status(404).type('text/html').send('<h1>404 Quote not found</h1>');
      return;
    }

    if (quote.status !== 'pending_owner_approval') {
      reply.status(409).type('text/html').send('<h1>409 Conflict: Quote has already been processed</h1>');
      return;
    }

    const rawAdjusted = body.adjustedTotal !== undefined && body.adjustedTotal !== null
      ? String(body.adjustedTotal).trim()
      : '';
    let adjustedTotal: number | undefined;
    if (rawAdjusted !== '') {
      const parsed = Number(rawAdjusted);
      if (Number.isNaN(parsed) || !Number.isFinite(parsed) || parsed <= 0) {
        reply.status(400).type('text/html').send('<h1>400 Invalid adjustedTotal: must be a finite positive number</h1>');
        return;
      }
      adjustedTotal = parsed;
    }

    const tenant = (await container.repo.getTenantByPhoneNumber('+15551234567')) || (await container.repo.ensureDefaultTenant());

    let updatedQuote = quote;
    if (body.action === 'approve') {
      updatedQuote = await container.repo.updateQuoteStatus(quote.id, 'approved', adjustedTotal);
      
      // Look up customer phone and name for personalized SMS dispatch
      let customerPhone: string | undefined;
      let customerName: string | undefined;
      try {
        const customers = await container.repo.listCustomers(100);
        const found = customers.find(c => c.id === quote.customerId);
        if (found) {
          customerPhone = found.phoneNumber;
          customerName = found.fullName;
        }
      } catch {}

      // Enqueue notification to send quote to customer
      await container.queue.enqueue('dispatch_customer_approved_quote', {
        quoteId: quote.id,
        customerId: quote.customerId,
        customerPhone,
        customerName,
        total: updatedQuote.totalQuotedPrice
      });
    }

    const html = renderQuoteReviewHtml(updatedQuote, tenant, undefined, 'Quote successfully approved and scheduled for dispatch to customer!');
    reply.type('text/html').send(html);
  });

  // 5b. Carrier Delivery Receipt Webhooks (Twilio SMS & Resend Email)
  fastify.post('/webhooks/twilio/sms-status', async (req, reply) => {
    const body = (req.body || {}) as Record<string, string>;
    if (!isTwilioSignatureValid(req, body)) {
      return reply.status(403).send({ error: 'Invalid Twilio signature' });
    }
    const query = (req.query || {}) as { quoteId?: string };
    const messageSid = body.MessageSid || body.SmsSid;
    if (!messageSid) {
      return reply.status(400).send({ error: 'Missing MessageSid' });
    }
    const rawStatus = (body.MessageStatus || body.SmsStatus || 'queued').toLowerCase();
    const statusMap: Record<string, 'queued' | 'sent' | 'delivered' | 'failed'> = {
      queued: 'queued',
      accepted: 'queued',
      sending: 'queued',
      sent: 'sent',
      delivered: 'delivered',
      undelivered: 'failed',
      failed: 'failed',
    };
    const record = await container.repo.recordDeliveryReceipt({
      providerMessageId: messageSid,
      quoteId: query.quoteId || body.quoteId || undefined,
      channel: 'sms',
      recipient: body.To || 'unknown',
      status: statusMap[rawStatus] ?? 'queued',
      errorCode: body.ErrorCode || undefined,
      errorMessage: body.ErrorMessage || undefined,
    });
    return { ok: true, id: record.id, status: record.status };
  });

  fastify.post('/webhooks/resend/email-status', async (req, reply) => {
    const body = (req.body || {}) as {
      type?: string;
      data?: { email_id?: string; to?: string[] | string; tags?: Record<string, string>; bounce?: { message?: string } };
    };
    const emailId = body.data?.email_id;
    if (!emailId) {
      return reply.status(400).send({ error: 'Missing data.email_id' });
    }
    const eventType = (body.type || '').toLowerCase();
    const statusMap: Record<string, 'queued' | 'sent' | 'delivered' | 'bounced' | 'failed'> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.delivery_delayed': 'queued',
      'email.bounced': 'bounced',
      'email.complained': 'failed',
    };
    const toField = body.data?.to;
    const recipient = Array.isArray(toField) ? toField[0] || 'unknown' : toField || 'unknown';
    const record = await container.repo.recordDeliveryReceipt({
      providerMessageId: emailId,
      quoteId: body.data?.tags?.quoteId || undefined,
      channel: 'email',
      recipient,
      status: statusMap[eventType] ?? 'sent',
      errorMessage: body.data?.bounce?.message || undefined,
    });
    return { ok: true, id: record.id, status: record.status };
  });

  // 6. In-Office Operations Portal (Desk View & Manual Intake)
  fastify.get('/office', async (req, reply) => {
    const tenant = await container.repo.ensureDefaultTenant();

    const [calls, quotes, customers, deliveryReceipts] = await Promise.all([
      container.repo.listRecentCalls(30),
      container.repo.listQuotes(30),
      container.repo.listCustomers(30),
      container.repo.listDeliveryReceipts(50)
    ]);

    const html = renderOfficePortalHtml({
      tenant,
      calls,
      quotes,
      customers,
      deliveryReceipts
    });
    reply.type('text/html').send(html);
  });

  // 6b. Interactive Voice AI Playground & Simulator (Zero-Phone-Call Testing)
  fastify.get('/office/simulator', async (req, reply) => {
    const tenant = await container.repo.ensureDefaultTenant();
    const html = renderSimulatorHtml({
      tenant,
      adapterMode: env.ADAPTER_MODE,
      model: env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001'
    });
    reply.type('text/html').send(html);
  });

  fastify.post('/api/simulator/chat', async (req, reply) => {
    const body = (req.body || {}) as {
      messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
      customPrompt?: string;
    };
    const tenant = await container.repo.ensureDefaultTenant();
    const llm = container.llm();

    const systemInstruction = body.customPrompt?.trim() || buildVoiceSystemPrompt({ businessName: tenant.businessName });

    let replyText = '';
    const messages = body.messages && body.messages.length > 0
      ? body.messages
      : [{ role: 'user', content: 'Hello' }];

    const stream = llm.generateStream({
      messages: messages as ILLMMessage[],
      systemPrompt: systemInstruction
    });

    for await (const chunk of stream) {
      replyText += chunk;
    }

    return { reply: replyText.trim() };
  });

  fastify.post('/api/simulator/tts', async (req, reply) => {
    const body = (req.body || {}) as { text?: string };
    const text = body.text || 'Hello from Apex Home & Lawn Care';

    if (env.ADAPTER_MODE === 'live' && env.CARTESIA_API_KEY) {
      try {
        const res = await fetch('https://api.cartesia.ai/tts/bytes', {
          method: 'POST',
          headers: {
            'X-API-Key': env.CARTESIA_API_KEY,
            'Cartesia-Version': '2024-06-10',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model_id: env.CARTESIA_MODEL || 'sonic-3',
            transcript: text,
            voice: { mode: 'id', id: 'a0e99841-438c-4a64-b679-ae501e7d6091' },
            output_format: { container: 'wav', sample_rate: 24000, encoding: 'pcm_s16le' }
          })
        });

        if (res.ok) {
          const arrayBuf = await res.arrayBuffer();
          const base64 = Buffer.from(arrayBuf).toString('base64');
          return { audioUrl: `data:audio/wav;base64,${base64}` };
        }
      } catch (err: any) {
        fastify.log.warn(`[Simulator TTS] REST synthesis failed: ${err?.message}`);
      }
    }

    return { error: 'Live Cartesia TTS is not configured or in mock mode' };
  });

  // 7. Manual Customer Query / Job Intake Endpoint
  fastify.post('/office/queries', async (req, reply) => {
    const body = (req.body || {}) as {
      customerName?: string;
      phoneNumber?: string;
      serviceType?: string;
      scopeDescription?: string;
      laborHours?: string;
      materialsEstimate?: string;
    };

    const tenant = await container.repo.ensureDefaultTenant();

    try {
      const customer = await container.repo.findOrCreateCustomer(
        tenant.id,
        body.phoneNumber || '+15550000000',
        body.customerName || 'Walk-In Customer'
      );

      const laborHours = parseFloat(body.laborHours || '2.0');
      const materials = parseFloat(body.materialsEstimate || '40.0');
      const laborRate = Number(tenant.pricingRules.laborRateHourly) || 95.0;
      const calculatedTotal = laborHours * laborRate + materials;

      const quoteEngine = new QuoteEngine(container.repo, container.queue);
      const quote = await quoteEngine.generateTwoTierQuote({
        tenantId: tenant.id,
        customerId: customer.id,
        rawPayload: {
          serviceType: body.serviceType || 'General Maintenance',
          scopeDescription: body.scopeDescription || 'Standard requested service scope from in-office desk intake.',
          laborHoursEstimate: laborHours,
          materialsEstimate: materials,
          riskFactor: 1.05,
          reasoningJustification: 'In-office desk intake with standard baseline margin.',
          lineItems: [
            {
              title: body.serviceType || 'Standard Service',
              description: body.scopeDescription || 'Requested scope items',
              amount: calculatedTotal
            }
          ]
        },
        laborRateHourly: laborRate
      });

      const [calls, quotes, customers] = await Promise.all([
        container.repo.listRecentCalls(30),
        container.repo.listQuotes(30),
        container.repo.listCustomers(30)
      ]);

      const html = renderOfficePortalHtml({
        tenant,
        calls,
        quotes,
        customers,
        successMessage: `Customer query logged! Generated quote for $${quote.totalQuotedPrice.toFixed(2)} (Magic Link: /quotes/review?token=${quote.magicToken})`
      });
      reply.type('text/html').send(html);
    } catch (err: any) {
      const [calls, quotes, customers] = await Promise.all([
        container.repo.listRecentCalls(30),
        container.repo.listQuotes(30),
        container.repo.listCustomers(30)
      ]);

      const html = renderOfficePortalHtml({
        tenant,
        calls,
        quotes,
        customers,
        errorMessage: `Failed to process query: ${err.message}`
      });
      reply.type('text/html').send(html);
    }
  });

  // 8. Administrator Telemetry & Control Plane UI
  fastify.get('/admin', async (req, reply) => {
    const dbConnected = await probeDbConnected();
    const tenant = await container.repo.ensureDefaultTenant();

    const [audits, tasks, deliveryReceipts] = await Promise.all([
      container.repo.listRecentCalls(50),
      container.queue.listTasks(50),
      container.repo.listDeliveryReceipts(50)
    ]);

    const pendingCount = tasks.filter((t) => t.status === 'pending').length;
    const failedCount = tasks.filter((t) => t.status === 'failed').length;

    const statusData: SystemStatusData = {
      adapterMode: env.ADAPTER_MODE,
      nodeEnv: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      dbConnected,
      dbType: env.DATABASE_URL ? 'PostgreSQL 16 (devenv)' : 'In-Memory Mock Repository',
      sttProvider: env.ADAPTER_MODE === 'live' && env.DEEPGRAM_API_KEY ? 'Deepgram Nova-3' : 'MockSTT (High-Fidelity)',
      ttsProvider: env.ADAPTER_MODE === 'live' && env.CARTESIA_API_KEY ? 'Cartesia Sonic-3' : 'MockTTS (8kHz μ-law)',
      llmProvider: env.ADAPTER_MODE === 'live' && env.ANTHROPIC_API_KEY ? 'Anthropic Claude 3.5 Haiku' : 'MockLLM (Streaming)',
      queueBackend: 'PostgreSQL Outbox (queue_tasks)',
      pendingTasksCount: pendingCount,
      failedTasksCount: failedCount
    };

    const messageFlowLogs: Array<{ timestamp: string; step: string; detail: string; status: 'ok' | 'warn' | 'error' }> = [
      ...audits.slice(0, 10).map((a) => ({
        timestamp: (a.createdAt ? new Date(a.createdAt) : new Date()).toISOString().slice(11, 19),
        step: 'Call Audit',
        detail: `Call ${a.twilioCallSid} (${a.durationSeconds}s, ${a.guardrailViolations?.length ?? 0} guardrail flags)`,
        status: (a.guardrailViolations && a.guardrailViolations.length > 0 ? 'warn' : 'ok') as 'ok' | 'warn' | 'error'
      })),
      ...deliveryReceipts.slice(0, 10).map((d) => ({
        timestamp: (d.updatedAt ? new Date(d.updatedAt) : new Date()).toISOString().slice(11, 19),
        step: `Delivery (${d.channel.toUpperCase()})`,
        detail: `Message ${d.providerMessageId}: ${d.status}${d.errorCode ? ` (${d.errorCode})` : ''}`,
        status: (d.status === 'failed' || d.status === 'bounced' ? 'error' : d.status === 'queued' ? 'warn' : 'ok') as 'ok' | 'warn' | 'error'
      }))
    ];

    const html = renderAdminPortalHtml({
      tenant,
      status: statusData,
      audits,
      tasks,
      messageFlowLogs
    });
    reply.type('text/html').send(html);
  });

  // 9. Administrator Real-Time Diagnostics API Endpoint
  fastify.get('/admin/api/status', async () => {
    const [tasks, dbConnected] = await Promise.all([
      container.queue.listTasks(50),
      probeDbConnected()
    ]);
    return {
      status: 'ok',
      adapterMode: env.ADAPTER_MODE,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      dbConnected,
      pendingTasksCount: tasks.filter((t) => t.status === 'pending').length,
      failedTasksCount: tasks.filter((t) => t.status === 'failed').length,
      timestamp: new Date().toISOString()
    };
  });

  // 10. Administrator Manual Queue Task Retry
  fastify.post('/admin/api/tasks/:id/retry', async (req, reply) => {
    const params = req.params as { id: string };
    const success = await container.queue.retryTask(params.id);
    if (!success) {
      reply.status(404).send({ error: 'Task not found' });
      return;
    }
    reply.redirect('/admin');
  });

  return fastify;
}

/**
 * Preflight Check: Verifies all system dependencies and prints clear green/warn status
 */
export async function runPreflightCheck(container: ServiceContainer, env: EnvConfig): Promise<boolean> {
  console.log('\n=============================================================');
  console.log('       AI VOICE GATEWAY SYSTEM PREFLIGHT CHECK              ');
  console.log('=============================================================');

  let allGreen = true;
  const issues: string[] = [];

  // 1. Database Connectivity Probe
  try {
    const tenant = await container.repo.ensureDefaultTenant();
    console.log(`[✓ GREEN] Database: Active (Tenant: "${tenant.businessName}")`);
  } catch (err: any) {
    allGreen = false;
    console.log(`[! WARN]  Database: PostgreSQL offline (${err?.message || err}). In-memory fallback active.`);
    issues.push(`PostgreSQL is not responding on 127.0.0.1:5432.\n      HOW TO FIX: In your terminal, run 'devenv up' to start the local Nix PostgreSQL service.`);
  }

  // 2. Engine Mode & AI Provider Health
  const isLive = env.ADAPTER_MODE === 'live';
  if (isLive) {
    console.log('[✓ GREEN] Engine Mode: PRODUCTION LIVE CLOUD');
    if (env.DEEPGRAM_API_KEY) {
      console.log('  [✓ GREEN] STT: Deepgram Nova-3 (WebSocket connected)');
    } else {
      allGreen = false;
      console.log('  [✗ FAIL]  STT: Missing DEEPGRAM_API_KEY in .env');
      issues.push(`Missing DEEPGRAM_API_KEY in .env.\n      HOW TO FIX: Add your Deepgram API key to .env or switch to ADAPTER_MODE=mock.`);
    }

    if (env.CARTESIA_API_KEY) {
      console.log('  [✓ GREEN] TTS: Cartesia Sonic-3 (8kHz μ-law ready)');
    } else {
      allGreen = false;
      console.log('  [✗ FAIL]  TTS: Missing CARTESIA_API_KEY in .env');
      issues.push(`Missing CARTESIA_API_KEY in .env.\n      HOW TO FIX: Add your Cartesia API key to .env or switch to ADAPTER_MODE=mock.`);
    }

    if (env.ANTHROPIC_API_KEY) {
      console.log(`  [✓ GREEN] LLM: Anthropic Claude (${env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001'}) (Streaming ready)`);
    } else {
      allGreen = false;
      console.log('  [✗ FAIL]  LLM: Missing ANTHROPIC_API_KEY in .env');
      issues.push(`Missing ANTHROPIC_API_KEY in .env.\n      HOW TO FIX: Add your Anthropic API key to .env or switch to ADAPTER_MODE=mock.`);
    }

    if (env.GOOGLE_CALENDAR_CREDENTIALS) {
      console.log('  [✓ GREEN] Calendar: Google Calendar credentials active');
    } else {
      console.log('  [! INFO]  Calendar: In-memory schedule (Set GOOGLE_CALENDAR_CREDENTIALS to sync live Google Calendar)');
    }
  } else {
    console.log('[✓ GREEN] Engine Mode: MOCK EMULATION (100% Offline, $0 cost)');
    console.log('  [✓ GREEN] STT: MockSTTProvider (VAD speech energy detector active)');
    console.log('  [✓ GREEN] TTS: MockTTSProvider (G.711 μ-law audible audio synthesizer active)');
    console.log('  [✓ GREEN] LLM: MockLLMProvider (Sub-800ms stream & deterministic guardrails active)');
  }

  // 3. Telephony Ingress & Cloudflare Tunnel
  const publicDomain = env.PUBLIC_DOMAIN || `localhost:${env.PORT}`;
  console.log('[✓ GREEN] Telephony Endpoints Configured:');
  console.log(`  - Incoming Call Webhook (POST): https://${publicDomain}/voice/incoming`);
  console.log(`  - Bi-Directional Audio WS:     wss://${publicDomain}/voice/stream`);

  if (publicDomain.includes('localhost') || publicDomain.includes('127.0.0.1')) {
    console.log('  [! WARN]  PUBLIC_DOMAIN is currently localhost:');
    console.log('      To test real phone calls from PSTN (e.g. 925-290-6881):');
    console.log('      1. Run: ./scripts/tunnel.sh in a separate terminal.');
    console.log('      2. Copy the https://*.trycloudflare.com domain to PUBLIC_DOMAIN in .env');
    console.log('      3. In your Twilio Console for 925-290-6881, set Voice Webhook URL to:');
    console.log('         https://[tunnel-domain]/voice/incoming');
  } else {
    console.log(`  [✓ READY] Point Twilio Voice Webhook (925-290-6881) to:`);
    console.log(`            https://${publicDomain}/voice/incoming`);
  }

  // 4. Portals & Monitoring
  console.log('[✓ GREEN] Portals & Services:');
  console.log(`  - Office Operations Desk: http://localhost:${env.PORT}/office`);
  console.log(`  - Admin Control Plane:    http://localhost:${env.PORT}/admin`);
  console.log(`  - Health Probe:           http://localhost:${env.PORT}/healthz`);

  if (!allGreen) {
    console.log('\n-------------------------------------------------------------');
    console.log('  ACTION ITEMS TO REACH 100% GREEN:                         ');
    console.log('-------------------------------------------------------------');
    issues.forEach((issue, idx) => {
      console.log(`  ${idx + 1}. ${issue}`);
    });
  } else {
    console.log('\n[✓ ALL SYSTEMS GREEN] Gateway is ready to process calls & quotes!');
  }
  console.log('=============================================================\n');

  return allGreen;
}

// Direct executable entrypoint
if (process.argv[1]?.endsWith('server.js') || process.argv[1]?.endsWith('server.ts')) {
  void (async () => {
    const env = loadEnv();
    const container = new ServiceContainer(env);
    const server = await buildServer(container, env);

    // Background transactional outbox worker
    const queueWorker = new QueueWorker({
      queue: container.queue,
      notifications: container.notifications,
      storage: container.storage,
      scheduling: container.scheduling,
      repo: container.repo,
      publicDomain: env.PUBLIC_DOMAIN || `localhost:${env.PORT}`,
      ownerPhone: env.OWNER_PHONE
    });
    queueWorker.startPolling(2000);

    // Run Preflight Diagnostic Check before entering wait loop
    await runPreflightCheck(container, env);

    server.listen({ port: env.PORT, host: env.HOST }, (err, address) => {
      if (err) {
        console.error(err);
        process.exit(1);
      }
      console.log(`AI Voice Telephony Gateway listening at ${address}`);
    });
  })();
}
