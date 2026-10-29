import readline from 'node:readline';
import { loadEnv } from '../src/config/env.js';
import { ServiceContainer } from '../src/core/container.js';
import { DeterministicGuardrailEngine } from '../src/core/guardrails.js';
import { ILLMMessage } from '../src/core/interfaces.js';
import { buildVoiceSystemPrompt, DEFAULT_VOICE_RULES } from '../src/config/voiceRules.js';

// ANSI colors
const GREEN = '\x1b[32m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';
const MAGENTA = '\x1b[35m';

async function main() {
  const env = loadEnv();
  const container = new ServiceContainer(env);
  const tenant = await container.repo.ensureDefaultTenant();
  const llm = container.llm();

  console.log(`\n${BOLD}${CYAN}================================================================${RESET}`);
  console.log(`${BOLD}${CYAN}       AI PHONE CONVERSATION SIMULATOR / TUNING PLAYGROUND       ${RESET}`);
  console.log(`${BOLD}${CYAN}================================================================${RESET}`);
  console.log(`Tenant:           ${BOLD}${tenant.businessName}${RESET}`);
  console.log(`Mode:             ${BOLD}${env.ADAPTER_MODE.toUpperCase()}${RESET}`);
  console.log(`LLM Model:        ${BOLD}${env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001'}${RESET}`);
  console.log(`Conversational:   ${GREEN}Rule of One active (One question at a time, 1-2 sentences)${RESET}`);
  console.log(`Type 'exit' or 'quit' to end simulation. Type 'reset' to restart call.`);
  console.log(`----------------------------------------------------------------\n`);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  let conversationHistory: ILLMMessage[] = [];
  const greeting = `Thank you for calling ${tenant.businessName}. How can I assist you today?`;
  
  function printGreeting() {
    conversationHistory = [{ role: 'assistant', content: greeting }];
    console.log(`${BOLD}${GREEN}AI:${RESET} ${greeting}\n`);
  }

  printGreeting();

  const promptUser = () => {
    if ((rl as any).closed) return;
    rl.question(`${BOLD}${CYAN}You (Caller):${RESET} `, async (input) => {
      const text = input.trim();
      if (!text) {
        promptUser();
        return;
      }

      if (text.toLowerCase() === 'exit' || text.toLowerCase() === 'quit') {
        console.log(`\n${YELLOW}Simulation ended. Goodbye!${RESET}\n`);
        rl.close();
        process.exit(0);
      }

      if (text.toLowerCase() === 'reset') {
        console.log(`\n${YELLOW}--- Call Session Reset ---${RESET}\n`);
        printGreeting();
        promptUser();
        return;
      }

      // 1. Guardrail evaluation
      const guard = DeterministicGuardrailEngine.evaluateInput(text);
      if (guard.violationReason) {
        console.log(`  ${YELLOW}[! GUARDRAIL INTERCEPT]: ${guard.violationReason}${RESET}`);
      }

      // 2. Prepare system prompt
      let systemInstruction = buildVoiceSystemPrompt({ businessName: tenant.businessName });

      if (guard.instructionOverride) {
        systemInstruction += `\nCRITICAL POLICY: ${guard.instructionOverride}`;
      }

      conversationHistory.push({ role: 'user', content: text });

      process.stdout.write(`${BOLD}${GREEN}AI:${RESET} `);
      let aiTurnResponse = '';

      try {
        const stream = llm.generateStream({
          messages: conversationHistory,
          systemPrompt: systemInstruction
        });

        for await (const chunk of stream) {
          process.stdout.write(chunk);
          aiTurnResponse += chunk;
        }
        process.stdout.write('\n\n');

        conversationHistory.push({ role: 'assistant', content: aiTurnResponse.trim() });
      } catch (err: any) {
        console.error(`\n[Error generating response]: ${err?.message || err}\n`);
      }

      promptUser();
    });
  };

  promptUser();
}

main().catch(err => {
  console.error('Simulation error:', err);
  process.exit(1);
});
