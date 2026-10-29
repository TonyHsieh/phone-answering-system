import { z } from 'zod';
import {
  ILLMProvider,
  ILLMMessage,
  ToolDefinition
} from '../../core/interfaces.js';

export interface AnthropicLLMOptions {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export class AnthropicLLMProvider implements ILLMProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(opts: AnthropicLLMOptions = {}) {
    this.apiKey = opts.apiKey || process.env.ANTHROPIC_API_KEY || '';
    this.model = opts.model || process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';
    this.baseUrl = opts.baseUrl || 'https://api.anthropic.com/v1/messages';
  }

  async *generateStream(params: {
    messages: ILLMMessage[];
    systemPrompt?: string;
    temperature?: number;
    signal?: AbortSignal;
    tools?: ToolDefinition[];
  }): AsyncIterable<string> {
    if (!this.apiKey && !this.baseUrl.includes('localhost') && !this.baseUrl.includes('127.0.0.1')) {
      throw new Error('ANTHROPIC_API_KEY is required to query Claude LLM');
    }

    const formattedMessages = params.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role,
        content: m.content
      }));

    // If no messages provided, insert empty prompt
    if (formattedMessages.length === 0) {
      formattedMessages.push({ role: 'user', content: 'Hello' });
    }

    const payload: Record<string, any> = {
      model: this.model,
      max_tokens: 1024,
      system: params.systemPrompt,
      temperature: params.temperature ?? 0.2,
      messages: formattedMessages,
      stream: true
    };

    if (params.tools && params.tools.length > 0) {
      payload.tools = params.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters
      }));
    }

    const response = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: params.signal
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errorText}`);
    }

    if (!response.body) {
      throw new Error('Anthropic API returned null response body');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        if (params.signal?.aborted) {
          await reader.cancel();
          break;
        }

        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          const jsonStr = trimmed.slice(6);
          if (jsonStr === '[DONE]') break;

          try {
            const parsed = JSON.parse(jsonStr);
            if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
              yield parsed.delta.text;
            }
          } catch {
            // Ignore incomplete SSE json
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  async executeStructuredTool<T>(params: {
    messages: ILLMMessage[];
    schema: z.ZodSchema<T>;
    toolName: string;
    signal?: AbortSignal;
  }): Promise<T> {
    if (!this.apiKey && !this.baseUrl.includes('localhost') && !this.baseUrl.includes('127.0.0.1')) {
      throw new Error('ANTHROPIC_API_KEY is required to query Claude LLM');
    }

    const formattedMessages = params.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role,
        content: m.content
      }));

    const toolInstruction = `You must invoke the tool '${params.toolName}' with valid JSON strictly adhering to schema. Return valid JSON only.`;

    const payload = {
      model: this.model,
      max_tokens: 1024,
      system: toolInstruction,
      messages: formattedMessages
    };

    const response = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: params.signal
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errorText}`);
    }

    const data: any = await response.json();
    const textContent = data.content?.[0]?.text || '';
    
    // Extract JSON from response and validate with Zod
    const match = textContent.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error(`No JSON found in LLM response for tool ${params.toolName}`);
    }

    const parsedJson = JSON.parse(match[0]);
    return params.schema.parse(parsedJson);
  }
}
