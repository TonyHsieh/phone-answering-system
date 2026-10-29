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
});
