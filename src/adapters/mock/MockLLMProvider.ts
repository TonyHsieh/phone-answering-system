import { z } from 'zod';
import {
  ILLMProvider,
  ILLMMessage,
  ToolDefinition
} from '../../core/interfaces.js';

export interface MockLLMResponseConfig {
  streamTokens?: string[];
  structuredToolResult?: any;
  delayPerTokenMs?: number;
}

export class MockLLMProvider implements ILLMProvider {
  private cannedStreamTokens: string[] = [
    "Hello! ", "Thank you for calling. ", "How can I help you ", "with your home service needs today?"
  ];
  private cannedToolResult: any = null;
  public delayPerTokenMs = 5;
  public executedTools: Array<{ name: string; schema: any }> = [];
  public receivedPrompts: ILLMMessage[][] = [];

  constructor(config?: MockLLMResponseConfig) {
    if (config?.streamTokens) this.cannedStreamTokens = config.streamTokens;
    if (config?.structuredToolResult) this.cannedToolResult = config.structuredToolResult;
    if (config?.delayPerTokenMs !== undefined) this.delayPerTokenMs = config.delayPerTokenMs;
  }

  setStreamTokens(tokens: string[]): void {
    this.cannedStreamTokens = tokens;
  }

  setStructuredToolResult(result: any): void {
    this.cannedToolResult = result;
  }

  async *generateStream(params: {
    messages: ILLMMessage[];
    systemPrompt?: string;
    temperature?: number;
    signal?: AbortSignal;
    tools?: ToolDefinition[];
  }): AsyncIterable<string> {
    this.receivedPrompts.push(params.messages);

    for (const token of this.cannedStreamTokens) {
      if (params.signal?.aborted) {
        throw new Error('LLM stream aborted by client');
      }

      if (this.delayPerTokenMs > 0) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, this.delayPerTokenMs);
          params.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('LLM stream aborted by client'));
          }, { once: true });
        });
      }

      if (params.signal?.aborted) {
        throw new Error('LLM stream aborted by client');
      }

      yield token;
    }
  }

  async executeStructuredTool<T>(params: {
    messages: ILLMMessage[];
    schema: z.ZodSchema<T>;
    toolName: string;
    signal?: AbortSignal;
  }): Promise<T> {
    this.executedTools.push({ name: params.toolName, schema: params.schema });

    if (params.signal?.aborted) {
      throw new Error('LLM tool execution aborted');
    }

    if (this.cannedToolResult) {
      return params.schema.parse(this.cannedToolResult);
    }

    throw new Error(`MockLLMProvider: No canned result provided for tool ${params.toolName}`);
  }
}
