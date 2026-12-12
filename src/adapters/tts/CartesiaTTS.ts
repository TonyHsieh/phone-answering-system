import WebSocket from 'ws';
import crypto from 'node:crypto';
import { ITTSProvider } from '../../core/interfaces.js';

export interface CartesiaTTSOptions {
  apiKey?: string;
  voiceId?: string;
  modelId?: string;
  sampleRate?: number;
  urlOverride?: string;
}

export class CartesiaTTSProvider implements ITTSProvider {
  private ws: WebSocket | null = null;
  private audioCallbacks: Array<(chunk: Buffer) => void> = [];
  private readonly apiKey: string;
  private readonly voiceId: string;
  private readonly modelId: string;
  private readonly sampleRate: number;
  private readonly url: string;
  private contextId: string;
  private hasActiveContext = false;
  public isConnected = false;

  constructor(opts: CartesiaTTSOptions = {}) {
    this.apiKey = opts.apiKey || process.env.CARTESIA_API_KEY || '';
    this.voiceId = opts.voiceId || 'a0e99841-438c-4a64-b679-ae501e7d6091';
    this.modelId = opts.modelId || process.env.CARTESIA_MODEL || 'sonic-3';
    this.sampleRate = opts.sampleRate ?? 8000;
    this.contextId = crypto.randomUUID();

    this.url = opts.urlOverride || 
      `wss://api.cartesia.ai/tts/websocket?api_key=${this.apiKey}&cartesia_version=2024-06-10`;
  }

  async connect(): Promise<void> {
    if (!this.apiKey && !this.url.includes('localhost') && !this.url.includes('127.0.0.1')) {
      throw new Error('CARTESIA_API_KEY is required to connect to Cartesia Live TTS');
    }

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);

      this.ws.on('open', () => {
        this.isConnected = true;
        resolve();
      });

      this.ws.on('error', (err) => {
        this.isConnected = false;
        reject(err);
      });

      this.ws.on('close', () => {
        this.isConnected = false;
      });

      this.ws.on('message', (raw: WebSocket.Data) => {
        try {
          const payload = JSON.parse(raw.toString());
          if (payload.error) {
            console.error(`[CartesiaTTS] API Error (${payload.status_code}): ${payload.error}`);
          }
          if (payload.done && payload.context_id === this.contextId) {
            this.hasActiveContext = false;
          }
          const base64Data = payload.data || payload.audio;
          if (base64Data) {
            const audioBuffer = Buffer.from(base64Data, 'base64');
            for (const cb of this.audioCallbacks) {
              cb(audioBuffer);
            }
          }
        } catch {
          // Ignore non-JSON or metadata
        }
      });
    });
  }

  sendTextChunk(text: string): void {
    if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Cannot send text: Cartesia TTS WebSocket is not connected');
    }

    const payload = {
      context_id: this.contextId,
      model_id: this.modelId,
      transcript: text,
      continue: true,
      voice: {
        mode: 'id',
        id: this.voiceId
      },
      output_format: {
        container: 'raw',
        encoding: 'pcm_mulaw',
        sample_rate: this.sampleRate
      }
    };

    this.hasActiveContext = true;
    this.ws.send(JSON.stringify(payload));
  }

  onAudio(callback: (audioChunk: Buffer) => void): void {
    this.audioCallbacks.push(callback);
  }

  flushAndCancel(): void {
    if (this.hasActiveContext && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        context_id: this.contextId,
        cancel: true
      }));
    }
    this.hasActiveContext = false;
    // Generate a fresh context ID for subsequent turns
    this.contextId = crypto.randomUUID();
  }

  async close(): Promise<void> {
    this.isConnected = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.ws.close();
    }
    this.ws = null;
  }
}
