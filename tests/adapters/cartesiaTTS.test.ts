import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { CartesiaTTSProvider } from '../../src/adapters/tts/CartesiaTTS.js';
import { ITTSProvider } from '../../src/core/interfaces.js';

describe('CartesiaTTSProvider Protocol & Contract', () => {
  let server: ReturnType<typeof createServer>;
  let wss: WebSocketServer;
  let serverPort: number;
  let receivedFrames: any[] = [];

  beforeAll(async () => {
    server = createServer();
    wss = new WebSocketServer({ server });

    wss.on('connection', (ws) => {
      ws.on('message', (data) => {
        const payload = JSON.parse(data.toString());
        receivedFrames.push(payload);

        if (payload.transcript) {
          // Emulate Cartesia emitting base64 μ-law audio frames
          const fakeAudioBase64 = Buffer.alloc(160, 0xff).toString('base64');
          ws.send(JSON.stringify({
            context_id: payload.context_id,
            audio: fakeAudioBase64
          }));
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
    wss.close();
    await new Promise<void>((res) => server.close(() => res()));
  });

  it('implements ITTSProvider, generates streaming audio, and supports barge-in cancellation', async () => {
    const provider: ITTSProvider = new CartesiaTTSProvider({
      apiKey: 'test-cartesia-key',
      urlOverride: `ws://127.0.0.1:${serverPort}/tts/websocket`
    });

    await provider.connect();

    const receivedAudioChunks: Buffer[] = [];
    provider.onAudio((chunk) => {
      receivedAudioChunks.push(chunk);
    });

    // Send clause chunk
    provider.sendTextChunk('Certainly! I can help with that.');

    // Wait for mock audio response
    await new Promise((r) => setTimeout(r, 60));

    expect(receivedFrames.length).toBeGreaterThan(0);
    expect(receivedFrames[0].transcript).toBe('Certainly! I can help with that.');
    expect(receivedFrames[0].output_format.encoding).toBe('pcm_mulaw');
    expect(receivedFrames[0].output_format.sample_rate).toBe(8000);

    expect(receivedAudioChunks.length).toBe(1);
    expect(receivedAudioChunks[0].length).toBe(160);

    // Test barge-in cancellation
    provider.flushAndCancel();
    await new Promise((r) => setTimeout(r, 20));

    const cancelMsg = receivedFrames.find((f) => f.cancel === true);
    expect(cancelMsg).toBeDefined();

    // Calling flushAndCancel again with no active context must NOT send a redundant cancel frame
    const cancelCountBefore = receivedFrames.filter((f) => f.cancel === true).length;
    provider.flushAndCancel();
    await new Promise((r) => setTimeout(r, 20));
    expect(receivedFrames.filter((f) => f.cancel === true).length).toBe(cancelCountBefore);

    await provider.close();
  });
});
