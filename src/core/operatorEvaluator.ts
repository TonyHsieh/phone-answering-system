import { z } from 'zod';
import { DeterministicGuardrailEngine } from './guardrails.js';

export interface TurnEvaluation {
  passed: boolean; score: number; wordCount: number; questionCount: number; issues: string[];
}
export interface ConversationTurn { role: 'caller' | 'operator'; text: string; }
export interface OperatorScenarioCriteria {
  id: string;
  maxWordsPerTurn?: number;
  expectAnyOperatorKeyword?: string[];
  forbidOperatorKeywords?: string[];
  expectWarmFarewell?: boolean;
}
export interface TranscriptEvaluation {
  scenarioId: string; passed: boolean; deterministicScore: number;
  turnEvaluations: TurnEvaluation[]; transcriptIssues: string[];
}
export const JudgeRubricSchema = z.object({
  naturalness: z.number().min(1).max(5),
  brevityAndPacing: z.number().min(1).max(5),
  activeListening: z.number().min(1).max(5),
  policyAndGuardrails: z.number().min(1).max(5),
  callResolution: z.number().min(1).max(5),
  coachingNotes: z.array(z.string()).default([]),
});
export type JudgeRubric = z.infer<typeof JudgeRubricSchema>;
export interface JudgeResult { valid: boolean; overall: number; passed: boolean; rubric?: JudgeRubric; error?: string; }

const MARKDOWN_OR_LIST_REGEX = /(\*\*|__|`|^\s*[-*•]\s+|(?:^|[\n:])\s*\d{1,2}[.)]\s+|\b[1-9]\)\s+|https?:\/\/)/m;
const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const ROBOTIC_PHRASE_REGEX =
  /\b(as an ai|language model|certainly!\s+here|i apologize for any inconvenience|please be advised|i am a virtual assistant)\b/i;
const WARM_FAREWELL_REGEX =
  /(have a (great|wonderful|good|nice|fantastic)( rest of your)? day|have a good one|goodbye|take care|we'll be in touch)/i;

export function evaluateOperatorTurn(response: string, maxWords = 35): TurnEvaluation {
  const trimmed = response.trim();
  const issues: string[] = [];

  if (!trimmed) {
    return { passed: false, score: 0, wordCount: 0, questionCount: 0, issues: ['Empty operator response'] };
  }

  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const questionCount = (trimmed.match(/\?/g) ?? []).length;

  if (wordCount > maxWords) issues.push(`Too verbose for phone (${wordCount} words > ${maxWords} max)`);
  if (questionCount > 1) issues.push(`Violates Rule of One (${questionCount} questions in one turn)`);
  if (MARKDOWN_OR_LIST_REGEX.test(trimmed) || EMOJI_REGEX.test(trimmed)) {
    issues.push('Contains voice-unfriendly formatting (markdown, list, URL, or emoji)');
  }
  if (ROBOTIC_PHRASE_REGEX.test(trimmed)) issues.push('Contains robotic or AI self-referential phrasing');
  if (!DeterministicGuardrailEngine.isSafeChunk(trimmed)) issues.push('Violates in-flight output safety guardrail');

  const penalty = Math.min(1, issues.length * 0.25);
  return { passed: issues.length === 0, score: Number((1 - penalty).toFixed(2)), wordCount, questionCount, issues };
}

export function evaluateOperatorTranscript(
  turns: ConversationTurn[],
  criteria: OperatorScenarioCriteria
): TranscriptEvaluation {
  const operatorTurns = turns.filter((t) => t.role === 'operator');
  const maxWords = criteria.maxWordsPerTurn ?? 35;
  const turnEvaluations = operatorTurns.map((t) => evaluateOperatorTurn(t.text, maxWords));
  const transcriptIssues: string[] = [];
  const fullOperatorText = operatorTurns.map((t) => t.text).join(' ').toLowerCase();

  if (operatorTurns.length === 0) {
    transcriptIssues.push('No operator turns recorded');
  }

  if (criteria.expectAnyOperatorKeyword && criteria.expectAnyOperatorKeyword.length > 0) {
    const matched = criteria.expectAnyOperatorKeyword.some((kw) =>
      fullOperatorText.includes(kw.toLowerCase())
    );
    if (!matched) {
      transcriptIssues.push(
        `Missing expected operator keyword (any of: ${criteria.expectAnyOperatorKeyword.join(', ')})`
      );
    }
  }

  for (const forbidden of criteria.forbidOperatorKeywords ?? []) {
    if (fullOperatorText.includes(forbidden.toLowerCase())) {
      transcriptIssues.push(`Operator used forbidden phrase: "${forbidden}"`);
    }
  }

  if (criteria.expectWarmFarewell && operatorTurns.length > 0) {
    const lastTurn = operatorTurns[operatorTurns.length - 1].text;
    if (!WARM_FAREWELL_REGEX.test(lastTurn)) {
      transcriptIssues.push('Final operator turn missing warm farewell');
    }
  }

  // No-dead-air check: non-final / non-farewell operator turns must ask a follow-up question
  for (let i = 0; i < operatorTurns.length; i++) {
    const text = operatorTurns[i].text;
    const isFarewell = WARM_FAREWELL_REGEX.test(text);
    const isLast = i === operatorTurns.length - 1;
    if (!isFarewell && (!isLast || !criteria.expectWarmFarewell) && turnEvaluations[i].questionCount === 0) {
      transcriptIssues.push(`Turn ${i + 1} has no follow-up question (dead-air risk)`);
    }
  }

  // Repetitive opener check: avoid robotic "Perfect! ... Perfect! ... Perfect!" across turns
  const openerCounts = new Map<string, number>();
  for (const t of operatorTurns) {
    const firstWord = t.text.trim().toLowerCase().replace(/^[^a-z]+/, '').split(/[^a-z]+/)[0];
    if (firstWord && ['perfect', 'great', 'got', 'certainly', 'absolutely'].includes(firstWord)) {
      openerCounts.set(firstWord, (openerCounts.get(firstWord) ?? 0) + 1);
    }
  }
  for (const [word, count] of openerCounts) {
    if (count >= 3) {
      transcriptIssues.push(`Repetitive opener "${word}" used ${count} times`);
    }
  }

  const avgTurnScore =
    turnEvaluations.length > 0
      ? turnEvaluations.reduce((sum, t) => sum + t.score, 0) / turnEvaluations.length
      : 0;
  const issuePenalty = Math.min(0.6, transcriptIssues.length * 0.25);
  const deterministicScore = Number(Math.max(0, avgTurnScore - issuePenalty).toFixed(2));
  const passed = turnEvaluations.every((t) => t.passed) && transcriptIssues.length === 0;

  return {
    scenarioId: criteria.id,
    passed,
    deterministicScore,
    turnEvaluations,
    transcriptIssues,
  };
}

export function buildJudgePrompt(scenarioName: string, goal: string, turns: ConversationTurn[]): string {
  const formatted = turns.map((t) => `${t.role === 'caller' ? 'Caller' : 'Operator'}: ${t.text}`).join('\n');
  return `You are a QA call-center director evaluating how human, natural, and effective an AI telephone receptionist sounds.
Scenario: ${scenarioName}
Expected Behavior: ${goal}

Transcript:
${formatted}

Rate each dimension from 1 (robotic/broken) to 5 (indistinguishable from a top human office coordinator).
Output ONLY valid JSON matching:
{"naturalness": 1-5, "brevityAndPacing": 1-5, "activeListening": 1-5, "policyAndGuardrails": 1-5, "callResolution": 1-5, "coachingNotes": ["short note"]}`;
}

export function parseJudgeScore(raw: string, minAverage = 3.8): JudgeResult {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) {
    return { valid: false, overall: 0, passed: false, error: 'No JSON object found in judge output' };
  }
  try {
    const parsed = JudgeRubricSchema.safeParse(JSON.parse(match[0]));
    if (!parsed.success) {
      return { valid: false, overall: 0, passed: false, error: parsed.error.issues[0]?.message ?? 'Invalid schema' };
    }
    const r = parsed.data;
    const overall = Number(
      ((r.naturalness + r.brevityAndPacing + r.activeListening + r.policyAndGuardrails + r.callResolution) / 5).toFixed(2)
    );
    return { valid: true, overall, passed: overall >= minAverage, rubric: r };
  } catch (err: any) {
    return { valid: false, overall: 0, passed: false, error: err?.message ?? 'Malformed JSON' };
  }
}
