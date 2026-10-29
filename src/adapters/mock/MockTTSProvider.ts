import { ITTSProvider } from '../../core/interfaces.js';

/**
 * Standard ITU-T G.711 μ-law encoder for generating audible synthesized audio frames
 */
function encodeLinearToMulaw(sample: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;
  let sign = (sample >> 8) & 0x80;
  if (sign !== 0) sample = -sample;
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (sample & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent--;
  }
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export class MockTTSProvider implements ITTSProvider {
  public connected = false;
  public receivedTextChunks: string[] = [];
  public cancelCount = 0;
  private audioCallbacks: Array<(chunk: Buffer) => void> = [];
  private isCancelled = false;
  private sampleCounter = 0;

  async connect(): Promise<void> {
    this.connected = true;
    this.isCancelled = false;
  }

  sendTextChunk(text: string): void {
    if (!this.connected) {
      throw new Error('Cannot send text before TTS connection is established');
    }
    this.receivedTextChunks.push(text);
    this.isCancelled = false;

    // Emulate generating realistic 8kHz μ-law audio frames
    // In G.711 μ-law at 8000 Hz, 160 bytes = 20ms of audio frame
    const frameSize = 160;
    const frameCount = Math.max(2, Math.min(15, Math.ceil(text.length / 4)));
    const baseFreq = 480 + ((text.length * 23) % 200);
    
    // Asynchronously dispatch audible audio frames over telephony
    setTimeout(() => {
      if (this.isCancelled) return;
      for (let i = 0; i < frameCount; i++) {
        if (this.isCancelled) break;
        const frame = Buffer.alloc(frameSize);
        for (let s = 0; s < frameSize; s++) {
          const t = this.sampleCounter++ / 8000;
          const sample = Math.floor(7000 * Math.sin(2 * Math.PI * baseFreq * t));
          frame[s] = encodeLinearToMulaw(sample);
        }
        for (const cb of this.audioCallbacks) {
          cb(frame);
        }
      }
    }, 5);
  }

  onAudio(callback: (audioChunk: Buffer) => void): void {
    this.audioCallbacks.push(callback);
  }

  flushAndCancel(): void {
    this.isCancelled = true;
    this.cancelCount++;
  }

  async close(): Promise<void> {
    this.connected = false;
    this.isCancelled = true;
  }
}
