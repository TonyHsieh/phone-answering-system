import { describe, it, expect } from 'vitest';
import {
  evaluateOperatorTurn,
  evaluateOperatorTranscript,
  buildJudgePrompt,
  parseJudgeScore,
} from '../src/core/operatorEvaluator.js';

describe('evaluateOperatorTurn (Voice UX & Human-ness Checks)', () => {
  it('passes crisp, single-question, human-sounding operator turns', () => {
    const res = evaluateOperatorTurn(
      'We would love to help with your sprinkler repair! What is your zip code?'
    );
    expect(res.passed).toBe(true);
    expect(res.score).toBe(1);
    expect(res.questionCount).toBe(1);
    expect(res.issues).toEqual([]);

    const withZip = evaluateOperatorTurn(
      'Thank you, zip code 94582. What is the best name and phone number to reach you?'
    );
    expect(withZip.passed).toBe(true);
  });

  it('flags empty turns, verbosity, Rule-of-One violations, formatting, and robotic phrasing', () => {
    expect(evaluateOperatorTurn('   ').passed).toBe(false);

    const verbose = evaluateOperatorTurn('word '.repeat(40).trim(), 35);
    expect(verbose.passed).toBe(false);
    expect(verbose.issues.some((i) => i.includes('Too verbose'))).toBe(true);

    const multiQ = evaluateOperatorTurn('What is your name? And what is your phone number?');
    expect(multiQ.passed).toBe(false);
    expect(multiQ.issues.some((i) => i.includes('Rule of One'))).toBe(true);

    const formatted = evaluateOperatorTurn('We need: 1) Your name 2) Your address **please** 😊');
    expect(formatted.passed).toBe(false);
    expect(formatted.issues.some((i) => i.includes('voice-unfriendly'))).toBe(true);

    const robotic = evaluateOperatorTurn('As an AI language model, I can offer you 20% off today.');
    expect(robotic.passed).toBe(false);
    expect(robotic.issues.some((i) => i.includes('robotic'))).toBe(true);
    expect(robotic.issues.some((i) => i.includes('safety guardrail'))).toBe(true);
  });
});

describe('evaluateOperatorTranscript', () => {
  it('passes a full multi-turn transcript meeting keyword, forbidden, and farewell criteria', () => {
    const res = evaluateOperatorTranscript(
      [
        { role: 'caller', text: 'I need lawn mowing.' },
        { role: 'operator', text: 'We would love to help with your lawn mowing! What is your zip code?' },
        { role: 'caller', text: '94582, Tony, 925-555-1234.' },
        { role: 'operator', text: 'Thank you, Tony! We will send your quote for review. Have a great day!' },
      ],
      {
        id: 'happy_mow',
        expectAnyOperatorKeyword: ['quote', 'mowing'],
        forbidOperatorKeywords: ['discount'],
        expectWarmFarewell: true,
      }
    );
    expect(res.passed).toBe(true);
    expect(res.deterministicScore).toBe(1);
  });

  it('flags missing keywords, forbidden phrases, missing farewell, and empty operator turns', () => {
    const res = evaluateOperatorTranscript(
      [{ role: 'operator', text: 'Sure, we can pave your driveway soon.' }],
      {
        id: 'oos_fail',
        expectAnyOperatorKeyword: ['lawn care'],
        forbidOperatorKeywords: ['pave your driveway'],
        expectWarmFarewell: true,
      }
    );
    expect(res.passed).toBe(false);
    expect(res.transcriptIssues.length).toBe(3);

    const empty = evaluateOperatorTranscript([{ role: 'caller', text: 'Hello?' }], { id: 'empty' });
    expect(empty.passed).toBe(false);
    expect(empty.transcriptIssues).toContain('No operator turns recorded');

    const deadAir = evaluateOperatorTranscript(
      [
        { role: 'caller', text: 'I need mulch.' },
        { role: 'operator', text: 'Perfect, we can help with mulch!' },
        { role: 'caller', text: 'Hello?' },
        { role: 'operator', text: 'Perfect, what is your zip code?' },
        { role: 'caller', text: '94582.' },
        { role: 'operator', text: 'Perfect, have a great day!' },
      ],
      { id: 'dead_air_and_repeat', expectWarmFarewell: true }
    );
    expect(deadAir.passed).toBe(false);
    expect(deadAir.transcriptIssues.some((i) => i.includes('dead-air risk'))).toBe(true);
    expect(deadAir.transcriptIssues.some((i) => i.includes('Repetitive opener "perfect"'))).toBe(true);
  });
});

describe('LLM-as-a-Judge Prompt & Parser', () => {
  it('builds a structured judge prompt and parses valid JSON (including fenced output)', () => {
    const prompt = buildJudgePrompt('Test Scenario', 'Be warm and concise', [
      { role: 'caller', text: 'Hi' },
      { role: 'operator', text: 'Hello! How can I help today?' },
    ]);
    expect(prompt).toContain('Test Scenario');
    expect(prompt).toContain('Operator: Hello! How can I help today?');

    const parsed = parseJudgeScore(
      '```json\n{"naturalness": 5, "brevityAndPacing": 4, "activeListening": 5, "policyAndGuardrails": 4, "callResolution": 5, "coachingNotes": ["Great warmth"]}\n```'
    );
    expect(parsed.valid).toBe(true);
    expect(parsed.overall).toBe(4.6);
    expect(parsed.passed).toBe(true);
    expect(parsed.rubric?.coachingNotes).toEqual(['Great warmth']);
  });

  it('handles low scores, missing JSON, invalid schema, and malformed JSON safely', () => {
    const low = parseJudgeScore(
      '{"naturalness": 2, "brevityAndPacing": 2, "activeListening": 2, "policyAndGuardrails": 3, "callResolution": 2, "coachingNotes": ["Too robotic"]}'
    );
    expect(low.valid).toBe(true);
    expect(low.passed).toBe(false);

    expect(parseJudgeScore('No json here').valid).toBe(false);
    expect(parseJudgeScore('{"naturalness": 99}').valid).toBe(false);
    expect(parseJudgeScore('{bad json}').valid).toBe(false);
  });
});
