import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer } from 'node:http';
import { DeepgramSTTProvider } from '../../src/adapters/stt/DeepgramSTT.js';
import { ISTTProvider } from '../../src/core/interfaces.js';

describe('DeepgramSTTProvider Protocol & Contract', () => {
  let server: ReturnType<typeof createServer>;
  let wss: WebSocketServer;
  let serverPort: number;
  let receivedAudioChunks: Buffer[] = [];
  let serverAuthHeader = '';

  beforeAll(async () => {
    server = createServer();
    wss = new WebSocketServer({ server });

    wss.on('connection', (ws, req) => {
      serverAuthHeader = req.headers['authorization'] || '';

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          receivedAudioChunks.push(Buffer.from(data as Buffer));
          // Simulate Deepgram returning speech-to-text response
          ws.send(JSON.stringify({
            is_final: true,
            speech_final: true,
            channel: {
              alternatives: [{ transcript: 'I need a sprinkler inspection' }]
            }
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

  it('implements ISTTProvider and negotiates live streaming protocol', async () => {
    const provider: ISTTProvider = new DeepgramSTTProvider({
      apiKey: 'test-deepgram-key',
      urlOverride: `ws://127.0.0.1:${serverPort}/v1/listen`
    });

    await provider.connect();
    expect(serverAuthHeader).toBe('Token test-deepgram-key');

    let transcriptReceived = '';
    let speechFinal = false;

    provider.onTranscript((event) => {
      transcriptReceived = event.transcript;
      speechFinal = Boolean(event.speechFinal);
    });

    // Send μ-law audio frame (160 bytes)
    const audioChunk = Buffer.alloc(160, 0xff);
    provider.sendAudio(audioChunk);

    // Wait for mock Deepgram turn response
    await new Promise((r) => setTimeout(r, 60));

    expect(receivedAudioChunks.length).toBeGreaterThan(0);
    expect(transcriptReceived).toBe('I need a sprinkler inspection');
    expect(speechFinal).toBe(true);

    await provider.close();
  });

  it('throws error when trying to send audio without an active connection', () => {
    const provider = new DeepgramSTTProvider({ apiKey: 'key' });
    expect(() => provider.sendAudio(Buffer.alloc(160))).toThrow(
      'Cannot send audio: Deepgram WebSocket is not connected'
    );
  });

  it('configures default Deepgram endpointing >= 600ms to prevent mid-sentence cut-ins', () => {
    const provider = new DeepgramSTTProvider({ apiKey: 'key' }) as any;
    const match = String(provider.url).match(/endpointing=(\d+)/);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(600);
  });
});
