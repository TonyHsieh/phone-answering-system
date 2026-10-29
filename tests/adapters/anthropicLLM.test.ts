import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { z } from 'zod';
import { AnthropicLLMProvider } from '../../src/adapters/llm/AnthropicLLM.js';
import { ILLMProvider } from '../../src/core/interfaces.js';

describe('AnthropicLLMProvider Protocol & Contract', () => {
  let server: ReturnType<typeof createServer>;
  let serverPort: number;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const payload = JSON.parse(body || '{}');

        // Check if stream mode requested
        if (payload.stream) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive'
          });

          res.write('event: message_start\ndata: {"type":"message_start"}\n\n');
          res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello! "}}\n\n');
          res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"I can schedule "}}\n\n');
          res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"your service."}}\n\n');
          res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
          res.end();
        } else {
          // Structured tool JSON response
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'msg_123',
              content: [
                {
                  type: 'text',
                  text: 'Here is the data: {"serviceName": "Lawn Care", "rate": 95}'
                }
              ]
            })
          );
        }
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        serverPort = addr.port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((res) => server.close(() => res()));
  });

  it('streams tokens via SSE adhering to ILLMProvider', async () => {
    const provider: ILLMProvider = new AnthropicLLMProvider({
      apiKey: 'test-anthropic-key',
      baseUrl: `http://127.0.0.1:${serverPort}/v1/messages`
    });

    const stream = provider.generateStream({
      messages: [{ role: 'user', content: 'Hi' }]
    });

    const collectedTokens: string[] = [];
    for await (const token of stream) {
      collectedTokens.push(token);
    }

    expect(collectedTokens.join('')).toBe('Hello! I can schedule your service.');
  });

  it('executes structured tool and parses with Zod', async () => {
    const provider: ILLMProvider = new AnthropicLLMProvider({
      apiKey: 'test-anthropic-key',
      baseUrl: `http://127.0.0.1:${serverPort}/v1/messages`
    });

    const TestSchema = z.object({
      serviceName: z.string(),
      rate: z.number()
    });

    const result = await provider.executeStructuredTool({
      messages: [{ role: 'user', content: 'What is the rate?' }],
      schema: TestSchema,
      toolName: 'get_rate'
    });

    expect(result.serviceName).toBe('Lawn Care');
    expect(result.rate).toBe(95);
  });
});
