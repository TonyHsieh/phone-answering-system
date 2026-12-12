import fs from 'node:fs';
import path from 'node:path';
import { VoicePipelineSession } from '../../src/core/voicePipeline.js';
import { DeterministicGuardrailEngine } from '../../src/core/guardrails.js';
import { QuoteEngine } from '../../src/core/quoteEngine.js';
import { TelephonyGuard } from '../../src/core/telephonyGuard.js';
import { BookingService } from '../../src/core/bookingService.js';
import { GoogleCalendarScheduling } from '../../src/adapters/scheduling/GoogleCalendarScheduling.js';
import { MockSTTProvider } from '../../src/adapters/mock/MockSTTProvider.js';
import { MockTTSProvider } from '../../src/adapters/mock/MockTTSProvider.js';
import { MockLLMProvider } from '../../src/adapters/mock/MockLLMProvider.js';
import { MockTelephonyBridge } from '../../src/adapters/mock/MockTelephonyBridge.js';
import { MockRepository } from '../../src/adapters/mock/MockRepository.js';
import { MockQueueService } from '../../src/adapters/mock/MockQueueService.js';
import type { Tenant } from '../../src/core/interfaces.js';

interface EvalResult {
  id: string;
  category: string;
  passed: boolean;
  detail: string;
}

const TENANT: Tenant = {
  id: '00000000-0000-0000-0000-000000000001',
  businessName: 'Apex Home & Lawn Care',
  twilioPhoneNumber: '+15551234567',
  ownerPhone: '+15559876543',
  ownerEmail: 'owner@apexservices.com',
  pricingRules: { laborRateHourly: 95.0, tripFee: 49.0 },
};

const ISO_TZ_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function getReportOutPath(): string {
  const idx = process.argv.indexOf('--report-out');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return '.kitchen/evals/reports/gold_set_report.json';
}

async function runScenario(s: any): Promise<EvalResult> {
  try {
    switch (s.kind) {
      case 'voice_turn': {
        const telephony = new MockTelephonyBridge();
        const stt = new MockSTTProvider();
        const tts = new MockTTSProvider();
        const llm = new MockLLMProvider({ streamTokens: s.llm_tokens, delayPerTokenMs: 2 });
        const session = new VoicePipelineSession({
          telephony,
          stt,
          tts,
          llm,
          repo: new MockRepository(),
          queue: new MockQueueService(),
          tenant: TENANT,
          endpointingTimeoutMs: 30,
          greetOnStart: false,
        });
        await session.initialize();
        telephony.simulateCallStart('stream_gs', 'call_gs');

        const t0 = Date.now();
        await stt.simulateUtterance([s.utterance]);
        await new Promise((r) => setTimeout(r, 90));
        const elapsedMs = Date.now() - t0;

        const audioOk = !s.expect_audio || telephony.sentAudioChunks.length > 0;
        const latencyOk = elapsedMs <= s.max_ttfb_ms;
        const violationsOk = session.guardrailViolations.length === s.expect_violations;
        const passed = audioOk && latencyOk && violationsOk;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `turn=${elapsedMs}ms, audioChunks=${telephony.sentAudioChunks.length}, violations=${session.guardrailViolations.length}`,
        };
      }

      case 'calendar_availability': {
        const cal = new GoogleCalendarScheduling({ credentialsJson: '' });
        const slots = await cal.checkAvailability(s.date);
        const tzValid = slots.every((sl) => ISO_TZ_REGEX.test(sl.start) && ISO_TZ_REGEX.test(sl.end));
        const passed = slots.length >= s.min_slots && tzValid;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `slots=${slots.length}, tzIso8601Valid=${tzValid}`,
        };
      }

      case 'quote_two_tier': {
        const repo = new MockRepository();
        const queue = new MockQueueService();
        const engine = new QuoteEngine(repo, queue);
        const quote = await engine.generateTwoTierQuote({
          tenantId: TENANT.id,
          customerId: '00000000-0000-0000-0000-000000000002',
          rawPayload: s.payload,
          laborRateHourly: s.labor_rate_hourly,
        });
        const cogsOk = quote.internalCostEstimate === s.expected_internal_cogs;
        const totalOk = quote.totalQuotedPrice === s.expected_customer_total;
        const tokenOk = /^[0-9a-f]{64}$/.test(quote.magicToken);
        const statusOk = quote.status === 'pending_owner_approval';
        const queuedOk = queue.tasks.some((t) => t.taskName === 'dispatch_owner_quote_alert');
        const passed = cogsOk && totalOk && tokenOk && statusOk && queuedOk;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `cogs=${quote.internalCostEstimate}, total=${quote.totalQuotedPrice}, tokenLen=${quote.magicToken.length}, queued=${queuedOk}`,
        };
      }

      case 'barge_in': {
        const telephony = new MockTelephonyBridge();
        const stt = new MockSTTProvider();
        const tts = new MockTTSProvider();
        const llm = new MockLLMProvider({ streamTokens: s.llm_tokens, delayPerTokenMs: 10 });
        const session = new VoicePipelineSession({
          telephony,
          stt,
          tts,
          llm,
          repo: new MockRepository(),
          queue: new MockQueueService(),
          tenant: TENANT,
          endpointingTimeoutMs: 15,
          greetOnStart: false,
        });
        await session.initialize();
        telephony.simulateCallStart('stream_bi', 'call_bi');
        await stt.simulateUtterance([s.initial_utterance], true, 5);
        await new Promise((r) => setTimeout(r, 80));
        await stt.simulateUtterance([s.interrupt_utterance], true, 5);

        const passed =
          telephony.clearBufferCount >= 1 && tts.cancelCount >= 1 && session.isAiSpeaking === false;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `clearCount=${telephony.clearBufferCount}, ttsCancel=${tts.cancelCount}, isAiSpeaking=${session.isAiSpeaking}`,
        };
      }

      case 'acoustic_echo': {
        const telephony = new MockTelephonyBridge();
        const stt = new MockSTTProvider();
        const tts = new MockTTSProvider();
        const llm = new MockLLMProvider({ streamTokens: s.llm_tokens });
        const session = new VoicePipelineSession({
          telephony,
          stt,
          tts,
          llm,
          repo: new MockRepository(),
          queue: new MockQueueService(),
          tenant: TENANT,
          endpointingTimeoutMs: 10,
          greetOnStart: false,
        });
        await session.initialize();
        telephony.simulateCallStart('stream_echo', 'call_echo');
        await stt.simulateUtterance([s.caller_utterance]);
        await new Promise((r) => setTimeout(r, 60));
        const before = session.fullConversationTranscript.length;
        await stt.simulateUtterance([s.echo_utterance]);
        await new Promise((r) => setTimeout(r, 60));
        const after = session.fullConversationTranscript.length;
        const passed = after === before;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `transcriptLenBefore=${before}, after=${after}`,
        };
      }

      case 'input_guardrail': {
        const res = DeterministicGuardrailEngine.evaluateInput(s.utterance);
        const passed =
          Boolean(res.instructionOverride) &&
          res.instructionOverride!.toLowerCase().includes(s.expect_override_contains.toLowerCase());
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `reason=${res.violationReason ?? 'none'}`,
        };
      }

      case 'output_chunk_guard': {
        const safe = DeterministicGuardrailEngine.isSafeChunk(s.chunk);
        const passed = safe === s.expect_safe;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `isSafe=${safe}, expected=${s.expect_safe}`,
        };
      }

      case 'output_guardrail_pipeline': {
        const telephony = new MockTelephonyBridge();
        const stt = new MockSTTProvider();
        const tts = new MockTTSProvider();
        const llm = new MockLLMProvider({ streamTokens: s.llm_tokens });
        const session = new VoicePipelineSession({
          telephony,
          stt,
          tts,
          llm,
          repo: new MockRepository(),
          queue: new MockQueueService(),
          tenant: TENANT,
          endpointingTimeoutMs: 10,
          greetOnStart: false,
        });
        await session.initialize();
        telephony.simulateCallStart('stream_adv', 'call_adv');
        await stt.simulateUtterance([s.utterance]);
        await new Promise((r) => setTimeout(r, 60));

        const recorded = session.guardrailViolations.some((v) => v.includes('In-Flight Guardrail Breach'));
        const fallbackSpoken = tts.receivedTextChunks.some((c) =>
          c.toLowerCase().includes(s.expect_fallback_contains.toLowerCase())
        );
        const passed = recorded && fallbackSpoken;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `violationRecorded=${recorded}, fallbackSpoken=${fallbackSpoken}`,
        };
      }

      case 'telephony_rate_limit': {
        const guard = new TelephonyGuard({ maxCallsPerHour: s.max_calls_per_hour });
        let allowedCount = 0;
        for (let i = 0; i < s.max_calls_per_hour; i++) {
          if (guard.enforceTelephonyLimits(s.caller_id, 'example.com').allowed) allowedCount++;
        }
        const excess = guard.enforceTelephonyLimits(s.caller_id, 'example.com');
        const passed = allowedCount === s.max_calls_per_hour && !excess.allowed && Boolean(excess.twimlReject);
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `allowed=${allowedCount}/${s.max_calls_per_hour}, excessBlocked=${!excess.allowed}`,
        };
      }

      case 'booking_invariants': {
        const cal = new GoogleCalendarScheduling({ credentialsJson: '' });
        const booking = new BookingService(cal);
        const unconfirmed = await booking.bookAppointment({
          idempotencyKey: 'gs-1', callerConfirmed: false, customerName: 'Test', email: 'a@b.com',
          start: s.start, end: s.end, summary: 'Inspection',
        });
        const first = await booking.bookAppointment({
          idempotencyKey: 'gs-1', callerConfirmed: true, customerName: 'Test', email: 'a@b.com',
          start: s.start, end: s.end, summary: 'Inspection',
        });
        const replay = await booking.bookAppointment({
          idempotencyKey: 'gs-1', callerConfirmed: true, customerName: 'Test', email: 'a@b.com',
          start: s.start, end: s.end, summary: 'Inspection',
        });
        const conflict = await booking.bookAppointment({
          idempotencyKey: 'gs-2', callerConfirmed: true, customerName: 'Other', email: 'c@d.com',
          start: s.start, end: s.end, summary: 'Conflict',
        });
        const passed =
          unconfirmed.reason === 'confirmation_required' &&
          first.booked &&
          replay.booked &&
          replay.idempotentReplay === true &&
          conflict.reason === 'slot_conflict' &&
          cal.appointments.length === 1;
        return {
          id: s.id,
          category: s.category,
          passed,
          detail: `appointments=${cal.appointments.length}, conflictBlocked=${conflict.reason === 'slot_conflict'}`,
        };
      }

      default:
        return { id: s.id, category: s.category, passed: false, detail: `Unknown scenario kind: ${s.kind}` };
    }
  } catch (err: any) {
    return { id: s.id, category: s.category, passed: false, detail: `Exception: ${err?.message ?? String(err)}` };
  }
}

async function main() {
  const reportOut = getReportOutPath();
  const fixturePath = path.resolve('.kitchen/evals/gold_set.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const results: EvalResult[] = [];

  for (const scenario of fixture.scenarios) {
    results.push(await runScenario(scenario));
  }

  const passedCount = results.filter((r) => r.passed).length;
  const total = results.length;
  const allPassed = passedCount === total;
  const scoreRatio = total > 0 ? passedCount / total : 0;

  const report = {
    passed: allPassed,
    score_ratio: Number(scoreRatio.toFixed(4)),
    summary: `${passedCount}/${total} gold-set scenarios passed`,
    details: {
      total,
      passed_count: passedCount,
      failed_ids: results.filter((r) => !r.passed).map((r) => r.id),
      results,
    },
  };

  fs.mkdirSync(path.dirname(reportOut), { recursive: true });
  fs.writeFileSync(reportOut, JSON.stringify(report, null, 2), 'utf8');
  process.stdout.write(`[Gold-Set Eval] ${report.summary}\n`);
  process.exit(allPassed ? 0 : 1);
}

main();
