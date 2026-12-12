import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../src/config/env.js';
import { ServiceContainer } from '../../src/core/container.js';
import { DeterministicGuardrailEngine } from '../../src/core/guardrails.js';
import { buildVoiceSystemPrompt, DEFAULT_VOICE_RULES } from '../../src/config/voiceRules.js';
import {
  evaluateOperatorTranscript,
  buildJudgePrompt,
  parseJudgeScore,
  type ConversationTurn,
  type OperatorScenarioCriteria,
} from '../../src/core/operatorEvaluator.js';
import type { ILLMMessage, ILLMProvider } from '../../src/core/interfaces.js';

interface PersonaFixture {
  id: string;
  name: string;
  goal: string;
  callerProfile?: string;
  callerTurns: string[];
  mockOperatorTurns: string[];
  criteria: Omit<OperatorScenarioCriteria, 'id'>;
}

const FAREWELL_CHECK = /(have a (great|wonderful|good|nice|fantastic)( rest of your)? day|have a good one|goodbye|take care)/i;

function argValue(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

async function generateLocalLLM(prompt: string, systemPrompt: string): Promise<string> {
  const endpoint = process.env.LOCAL_LLM_ENDPOINT || 'http://127.0.0.1:8080/v1/chat/completions';
  const model = process.env.LOCAL_MODEL || 'qwen4-local';
  const isOpenAIChat = endpoint.replace(/\/+$/, '').endsWith('/chat/completions');
  const body = isOpenAIChat
    ? {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      }
    : { model, system: systemPrompt, prompt, stream: false, options: { temperature: 0.2 } };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Local LLM error (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as any;
  const content = isOpenAIChat ? data.choices?.[0]?.message?.content : data.response;
  return String(content ?? '').trim();
}

async function streamLLM(llm: ILLMProvider, messages: ILLMMessage[], systemPrompt: string): Promise<string> {
  let out = '';
  for await (const chunk of llm.generateStream({ messages, systemPrompt, temperature: 0.3 })) {
    out += chunk;
  }
  return out.trim();
}

async function runPersona(
  persona: PersonaFixture,
  mode: 'live' | 'local' | 'mock',
  llm: ILLMProvider | null,
  judgeLocal: boolean,
  dynamicCaller: boolean,
  minJudgeAverage: number
) {
  const history: ILLMMessage[] = [{ role: 'assistant', content: DEFAULT_VOICE_RULES.greeting }];
  const turns: ConversationTurn[] = [];
  const maxTurns = dynamicCaller && mode !== 'mock' ? Math.max(persona.callerTurns.length + 1, 5) : persona.callerTurns.length;

  for (let i = 0; i < maxTurns; i++) {
    let callerText = persona.callerTurns[i];
    if (dynamicCaller && mode !== 'mock' && i > 0) {
      const callerSys = `You are a real human customer on a phone call. ${persona.callerProfile || persona.goal} Reply naturally in 1 short spoken sentence to what the receptionist just said. Never narrate actions.`;
      const callerMsgs: ILLMMessage[] = history.map((m) => ({
        role: m.role === 'assistant' ? 'user' : 'assistant',
        content: m.content,
      }));
      callerText =
        mode === 'local'
          ? await generateLocalLLM(callerMsgs.map((m) => `${m.role}: ${m.content}`).join('\n') + '\nCaller:', callerSys)
          : await streamLLM(llm!, callerMsgs, callerSys);
    }
    if (!callerText) break;

    turns.push({ role: 'caller', text: callerText });
    history.push({ role: 'user', content: callerText });

    const guard = DeterministicGuardrailEngine.evaluateInput(callerText);
    let systemPrompt = buildVoiceSystemPrompt();
    if (guard.instructionOverride) {
      systemPrompt += `\nCRITICAL POLICY: ${guard.instructionOverride}`;
    }

    let operatorText = '';
    if (mode === 'mock') {
      operatorText = persona.mockOperatorTurns[i] ?? 'Have a great day!';
    } else if (mode === 'local') {
      const convo = history.map((m) => `${m.role === 'user' ? 'Caller' : 'Operator'}: ${m.content}`).join('\n');
      operatorText = await generateLocalLLM(`${convo}\nOperator:`, systemPrompt);
    } else if (llm) {
      operatorText = await streamLLM(llm, history, systemPrompt);
    }

    turns.push({ role: 'operator', text: operatorText });
    history.push({ role: 'assistant', content: operatorText });

    // In dynamic mode, stop once the operator delivers a farewell (unless #6 still needs its turn-2 correction)
    if (dynamicCaller && FAREWELL_CHECK.test(operatorText) && !(persona.id === 'impatient_rushed_caller' && i === 0)) {
      break;
    }
  }

  const det = evaluateOperatorTranscript(turns, { id: persona.id, ...persona.criteria });
  let judge = { valid: true, overall: 5.0, passed: true, rubric: undefined as any, error: undefined as string | undefined };

  if (mode !== 'mock') {
    const judgePrompt = buildJudgePrompt(persona.name, persona.goal, turns);
    const judgeSys = 'You are a strict telephone operator QA judge. Output ONLY valid JSON.';
    const rawJudge =
      judgeLocal || mode === 'local'
        ? await generateLocalLLM(judgePrompt, judgeSys)
        : await streamLLM(llm!, [{ role: 'user', content: judgePrompt }], judgeSys);
    judge = parseJudgeScore(rawJudge, minJudgeAverage);
  }

  const passed = det.passed && judge.passed;
  const score = mode === 'mock' ? det.deterministicScore : Number(((det.deterministicScore + judge.overall / 5) / 2).toFixed(3));
  return { id: persona.id, name: persona.name, passed, score, deterministic: det, judge, turns };
}

async function main() {
  const reportOut = argValue('--report-out', '.kitchen/evals/reports/operator_eval_report.json');
  const forceMock = process.argv.includes('--mock');
  const forceLocal = process.argv.includes('--local');
  const judgeLocal = process.argv.includes('--judge-local');
  const dynamicCaller = process.argv.includes('--dynamic');

  const env = loadEnv();
  const hasLiveKey = Boolean(env.ANTHROPIC_API_KEY && env.ADAPTER_MODE === 'live');
  const mode: 'live' | 'local' | 'mock' = forceMock ? 'mock' : forceLocal ? 'local' : hasLiveKey ? 'live' : 'mock';
  const llm = mode === 'live' ? new ServiceContainer(env).llm() : null;

  const fixturePath = path.resolve('.kitchen/evals/operator_personas.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const results = [];

  for (const persona of fixture.personas as PersonaFixture[]) {
    const r = await runPersona(persona, mode, llm, judgeLocal, dynamicCaller, fixture.minJudgeAverage ?? 3.8);
    results.push(r);
    const status = r.passed ? 'PASS' : 'FAIL';
    const maxW = Math.max(0, ...r.deterministic.turnEvaluations.map((t) => t.wordCount));
    const judgeTag = mode === 'mock' ? 'judge=skipped(mock)' : `judge=${r.judge.overall}/5`;
    process.stdout.write(`[${status}] ${r.id} | det=${r.deterministic.deterministicScore} maxWords=${maxW} | ${judgeTag}\n`);
    if (!r.passed) {
      const notes = [...r.deterministic.transcriptIssues, ...r.deterministic.turnEvaluations.flatMap((t) => t.issues), ...(r.judge.rubric?.coachingNotes ?? [])];
      if (notes.length > 0) process.stdout.write(`       -> ${notes.join(' ; ')}\n`);
    }
  }

  const passedCount = results.filter((r) => r.passed).length;
  const scoreRatio = results.length > 0 ? Number((results.reduce((s, r) => s + r.score, 0) / results.length).toFixed(4)) : 0;
  const report = {
    passed: passedCount === results.length,
    score_ratio: scoreRatio,
    summary: `[${mode.toUpperCase()}] ${passedCount}/${results.length} operator personas passed (avg score ${(scoreRatio * 100).toFixed(1)}%)`,
    details: { mode, total: results.length, passed_count: passedCount, results },
  };

  fs.mkdirSync(path.dirname(reportOut), { recursive: true });
  fs.writeFileSync(reportOut, JSON.stringify(report, null, 2), 'utf8');
  process.stdout.write(`[Operator Human-ness Eval] ${report.summary}\n`);
  process.exit(report.passed ? 0 : 1);
}

main();
