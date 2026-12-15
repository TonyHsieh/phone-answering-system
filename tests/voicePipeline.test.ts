import { describe, it, expect, vi } from 'vitest';
import { VoicePipelineSession } from '../src/core/voicePipeline.js';
import { MockSTTProvider } from '../src/adapters/mock/MockSTTProvider.js';
import { MockTTSProvider } from '../src/adapters/mock/MockTTSProvider.js';
import { MockLLMProvider } from '../src/adapters/mock/MockLLMProvider.js';
import { MockTelephonyBridge } from '../src/adapters/mock/MockTelephonyBridge.js';
import { MockRepository } from '../src/adapters/mock/MockRepository.js';
import { MockQueueService } from '../src/adapters/mock/MockQueueService.js';
import { Tenant } from '../src/core/interfaces.js';

describe('VoicePipelineSession', () => {
  const dummyTenant: Tenant = {
    id: '00000000-0000-0000-0000-000000000001',
    businessName: 'Apex Home & Lawn Care',
    twilioPhoneNumber: '+15551234567',
    ownerPhone: '+15559876543',
    ownerEmail: 'owner@apexservices.com',
    pricingRules: { laborRateHourly: 95.0, tripFee: 49.0 }
  };

  it('orchestrates end-to-end conversation turn within sub-800ms budget', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ["Certainly! ", "Our team can ", "schedule an inspection ", "this Friday."],
      delayPerTokenMs: 2
    });
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 50, // Fast for test
      greetOnStart: false
    });

    await session.initialize();
    telephony.simulateCallStart('stream_123', 'call_456');

    const startTime = Date.now();

    // Caller speaks: "Can you come inspect my sprinkler system?"
    await stt.simulateUtterance(["Can you come inspect my sprinkler system?"]);

    // Wait for endpointing and TTS emission
    await new Promise(r => setTimeout(r, 120));

    const totalTurnTime = Date.now() - startTime;
    expect(totalTurnTime).toBeLessThan(800); // Sub-800ms target satisfied

    // Verify audio arrived at telephony
    expect(telephony.sentAudioChunks.length).toBeGreaterThan(0);
    expect(tts.receivedTextChunks).toContain("Certainly!");
  });

  it('executes hard barge-in interruption immediately when caller speaks over AI', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ["We offer ", "weekly mowing, ", "fertilization packages, ", "and full aeration."],
      delayPerTokenMs: 10
    });
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 15,
      greetOnStart: false
    });

    await session.initialize();
    telephony.simulateCallStart();

    // 1. Trigger AI speech
    await stt.simulateUtterance(["Tell me about your services"], true, 5);
    await new Promise(r => setTimeout(r, 80));

    // Verify AI is speaking
    expect(session.isAiSpeaking).toBe(true);

    // 2. Caller interrupts! ("Wait, how much is mowing?")
    await stt.simulateUtterance(["Wait, how much is mowing?"], true, 5);

    // 3. Barge-in circuit should immediately fire:
    expect(telephony.clearBufferCount).toBe(1); // Cleared Twilio edge buffer
    expect(tts.cancelCount).toBe(1); // Flushed TTS
    expect(session.isAiSpeaking).toBe(false); // State reset
  });

  it('triggers in-flight guardrail fallback if LLM emits unauthorized discount chunk', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ["Sure thing! ", "I can give you a discount of 50% off right now."]
    });
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false
    });

    await session.initialize();
    telephony.simulateCallStart();

    await stt.simulateUtterance(["Can I get a discount?"]);
    await new Promise(r => setTimeout(r, 60));

    // Guardrail violation must be recorded
    expect(session.guardrailViolations.length).toBeGreaterThan(0);
    expect(session.guardrailViolations.some(v => v.includes("In-Flight Guardrail Breach"))).toBe(true);

    // Safe fallback message sent to TTS
    expect(tts.receivedTextChunks).toContain(
      "I apologize, but I cannot authorize special discounts on this line. I will record your requirements for the business owner to review."
    );
  });

  it('automatically plays initial spoken greeting when call starts', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider();
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant
    });

    await session.initialize();
    telephony.simulateCallStart('stream_greeting', 'call_greeting');

    expect(tts.receivedTextChunks.length).toBeGreaterThan(0);
    expect(tts.receivedTextChunks[0]).toContain('Thank you for calling Apex Home & Lawn Care');
    expect(session.fullConversationTranscript[0]).toContain('AI: Thank you for calling');
  });

  it('discards speakerphone acoustic echo matching digits from preceding assistant utterance', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ["Got it, zip code 94582. And what is your name?"]
    });
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false
    });

    await session.initialize();
    telephony.simulateCallStart('stream_echo', 'call_echo');

    // 1. Caller provides zip code
    await stt.simulateUtterance(["Nine four five eight two"]);
    await new Promise(r => setTimeout(r, 60));

    expect(session.fullConversationTranscript.some(t => t.includes('94582'))).toBe(true);

    // 2. Caller microphone picks up speakerphone bleed of "$945.82"
    const transcriptLenBefore = session.fullConversationTranscript.length;
    await stt.simulateUtterance(["$945.82"]);
    await new Promise(r => setTimeout(r, 60));

    // Acoustic echo must be suppressed (no additional LLM turn triggered)
    expect(session.fullConversationTranscript.length).toBe(transcriptLenBefore);
  });

  it('automatically hangs up telephony connection after delivering farewell', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ["You're welcome, Tony! We will review your quote. Have a great day!"]
    });
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false
    });

    await session.initialize();
    telephony.simulateCallStart('stream_farewell', 'call_farewell');

    // Caller says thank you
    await stt.simulateUtterance(["Great. Thanks."]);
    await new Promise(r => setTimeout(r, 60));

    expect(session.isAiSpeaking).toBe(true);

    // Wait for AI speech timer (400ms) + farewell buffer (1800ms) to fire auto-hangup
    await new Promise(r => setTimeout(r, 2350));

    // Telephony connection should have been closed automatically!
    expect(telephony.isClosed).toBe(true);

    // Call ending must have automatically enqueued owner review alert
    expect(queue.tasks.some(t => t.taskName === 'dispatch_owner_quote_alert')).toBe(true);
    const quotes = await repo.listQuotes();
    expect(quotes.length).toBeGreaterThan(0);
    expect(quotes[0].status).toBe('pending_owner_approval');
  });

  it('aborts in-flight LLM turn before audio starts and merges continued caller speech into one turn', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const receivedUserHistories: string[][] = [];
    let abortedCount = 0;

    const slowLlm = {
      async *generateStream(params: { messages: Array<{ role: string; content: string }>; signal?: AbortSignal }) {
        receivedUserHistories.push(
          params.messages.filter((m) => m.role === 'user').map((m) => m.content)
        );
        // Simulate LLM thinking latency before first token/audio arrives
        await new Promise((r) => setTimeout(r, 45));
        if (params.signal?.aborted) {
          abortedCount += 1;
          return;
        }
        yield 'Got it! ';
        yield 'What is your zip code?';
      },
      async executeStructuredTool() {
        throw new Error('Not used');
      },
    };

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm: slowLlm as any,
      repo: new MockRepository(),
      queue: new MockQueueService(),
      tenant: dummyTenant,
      endpointingTimeoutMs: 15,
      greetOnStart: false,
    });

    await session.initialize();
    telephony.simulateCallStart('stream_sup', 'call_sup');

    // Caller speaks first half; endpointing (15ms) fires and LLM starts thinking (45ms)
    await stt.simulateUtterance(['My yard is about 3000 square feet']);
    await new Promise((r) => setTimeout(r, 25));

    // Caller continues speaking BEFORE AI audio has started
    expect(session.isAiSpeaking).toBe(false);
    await stt.simulateUtterance(['and I also need hedge trimming.']);
    await new Promise((r) => setTimeout(r, 110));

    expect(abortedCount).toBe(1);
    expect(receivedUserHistories).toHaveLength(2);
    // Second LLM call must contain ONE merged user message, never duplicated turns
    expect(receivedUserHistories[1]).toEqual([
      'My yard is about 3000 square feet and I also need hedge trimming.',
    ]);
    expect(tts.receivedTextChunks.filter((c) => c.includes('zip code'))).toHaveLength(1);
  });

  it('formats 10-digit phone numbers digit-by-digit before dispatching to TTS', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider({
      streamTokens: ['Got it, we will text 510-397-8886 about your quote in 94582.'],
      delayPerTokenMs: 1,
    });

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo: new MockRepository(),
      queue: new MockQueueService(),
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false,
    });

    await session.initialize();
    telephony.simulateCallStart('stream_tts_phone', 'call_tts_phone');

    await stt.simulateUtterance(['My number is 510-397-8886']);
    await new Promise((r) => setTimeout(r, 60));

    const spoken = tts.receivedTextChunks.join(' ');
    expect(spoken).toContain('5 1 0, 3 9 7, 8 8 8 6');
    expect(spoken).not.toContain('510-397-8886');
    expect(spoken).toContain('94582');
  });

  it('enforces deterministic estimate intake checklist and blocks premature farewell when street address and city/state are missing', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const seenPrompts: string[] = [];

    const capturingLlm = {
      async *generateStream(params: { systemPrompt: string }) {
        seenPrompts.push(params.systemPrompt);
        yield 'Thanks! We will send your quote shortly. Have a great day!';
      },
      async executeStructuredTool() {
        throw new Error('Not used');
      },
    };

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm: capturingLlm as any,
      repo: new MockRepository(),
      queue: new MockQueueService(),
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false,
    });

    await session.initialize();
    telephony.simulateCallStart('stream_intake', 'call_intake');

    // Caller gives service, zip code ONLY, name, and phone — missing street address & city/state
    await stt.simulateUtterance([
      'I need lawn mowing in zip code 94582. My name is Tony Hsieh and my number is 510-397-8886.'
    ]);
    await new Promise((r) => setTimeout(r, 80));

    expect(seenPrompts[0]).toContain('STILL MISSING: streetAddress, cityState');
    expect(seenPrompts[0]).toContain('DO NOT wrap up or say goodbye');
    expect(session.guardrailViolations.some((v) => v.includes('Premature Farewell Blocked: missing streetAddress, cityState'))).toBe(true);
    expect(telephony.isClosed).toBe(false);
  });

  it('does NOT generate a quote on a quick hangup with only the AI greeting and zero caller speech', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const llm = new MockLLMProvider();
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm,
      repo,
      queue,
      tenant: dummyTenant,
      greetOnStart: true,
    });

    await session.initialize();
    telephony.simulateCallStart('stream_hangup', 'call_hangup');
    await new Promise((r) => setTimeout(r, 30));

    // Caller hangs up immediately without speaking (AI greeting contains "Lawn Care")
    await session.handleCallEnd();
    // Second handleCallEnd (e.g. WebSocket close after Twilio stop) must be idempotent
    await session.handleCallEnd();

    const quotes = await repo.listQuotes();
    const calls = await repo.listRecentCalls();
    expect(quotes).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('aborts quote persistence when LLM extractor returns isQuoteRequest: false and deduplicates repeated handleCallEnd', async () => {
    const telephony = new MockTelephonyBridge();
    const stt = new MockSTTProvider();
    const tts = new MockTTSProvider();
    const repo = new MockRepository();
    const queue = new MockQueueService();

    const nonQuoteLlm = {
      async *generateStream(params: { systemPrompt?: string }) {
        if (params.systemPrompt?.includes('Output only valid JSON')) {
          yield JSON.stringify({ isQuoteRequest: false });
          return;
        }
        yield 'Sorry, you have the wrong number!';
      },
      async executeStructuredTool() {
        throw new Error('Not used');
      },
    };

    const session = new VoicePipelineSession({
      telephony,
      stt,
      tts,
      llm: nonQuoteLlm as any,
      repo,
      queue,
      tenant: dummyTenant,
      endpointingTimeoutMs: 10,
      greetOnStart: false,
    });

    await session.initialize();
    telephony.simulateCallStart('stream_nonquote', 'call_nonquote');
    await stt.simulateUtterance(['Oh sorry, I meant to call a different lawn company, wrong number.']);
    await new Promise((r) => setTimeout(r, 50));

    await session.handleCallEnd();
    await session.handleCallEnd();

    const quotes = await repo.listQuotes();
    const calls = await repo.listRecentCalls();
    expect(quotes).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });
});
