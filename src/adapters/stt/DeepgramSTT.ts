import WebSocket from 'ws';
import { ISTTProvider, STTTranscriptEvent } from '../../core/interfaces.js';

export interface DeepgramSTTOptions {
  apiKey?: string;
  sampleRate?: number;
  encoding?: string;
  channels?: number;
  endpointingMs?: number;
  urlOverride?: string;
}

export class DeepgramSTTProvider implements ISTTProvider {
  private ws: WebSocket | null = null;
  private transcriptCallbacks: Array<(event: STTTranscriptEvent) => void> = [];
  private errorCallbacks: Array<(err: Error) => void> = [];
  private readonly apiKey: string;
  private readonly url: string;
  public isConnected = false;

  constructor(opts: DeepgramSTTOptions = {}) {
    this.apiKey = opts.apiKey || process.env.DEEPGRAM_API_KEY || '';
    const sampleRate = opts.sampleRate ?? 8000;
    const encoding = opts.encoding ?? 'mulaw';
    const channels = opts.channels ?? 1;
    const endpointing = opts.endpointingMs ?? 850;

    this.url = opts.urlOverride || 
      `wss://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&encoding=${encoding}&sample_rate=${sampleRate}&channels=${channels}&endpointing=${endpointing}&interim_results=true`;
  }

  async connect(): Promise<void> {
    if (!this.apiKey && !this.url.includes('localhost') && !this.url.includes('127.0.0.1')) {
      throw new Error('DEEPGRAM_API_KEY is required to connect to Deepgram Live STT');
    }

    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = {};
      if (this.apiKey) {
        headers['Authorization'] = `Token ${this.apiKey}`;
      }

      this.ws = new WebSocket(this.url, { headers });

      this.ws.on('open', () => {
        this.isConnected = true;
        resolve();
      });

      this.ws.on('error', (err) => {
        this.isConnected = false;
        for (const cb of this.errorCallbacks) {
          cb(err);
        }
        reject(err);
      });

      this.ws.on('close', () => {
        this.isConnected = false;
      });

      this.ws.on('message', (data: WebSocket.Data) => {
        try {
          const res = JSON.parse(data.toString());
          const transcript = res.channel?.alternatives?.[0]?.transcript || '';
          const isFinal = Boolean(res.is_final);
          const speechFinal = Boolean(res.speech_final);

          for (const cb of this.transcriptCallbacks) {
            cb({
              transcript,
              isFinal,
              speechFinal
            });
          }
        } catch (err: any) {
          // Non-JSON or metadata ping ignored
        }
      });
    });
  }

  sendAudio(chunk: Buffer): void {
    if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Cannot send audio: Deepgram WebSocket is not connected');
    }
    this.ws.send(chunk);
  }

  onTranscript(callback: (event: STTTranscriptEvent) => void): void {
    this.transcriptCallbacks.push(callback);
  }

  onError(callback: (err: Error) => void): void {
    this.errorCallbacks.push(callback);
  }

  async close(): Promise<void> {
    this.isConnected = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.ws.close();
    }
    this.ws = null;
  }
}
