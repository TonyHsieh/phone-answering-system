import { ISTTProvider, STTTranscriptEvent } from '../../core/interfaces.js';

export class MockSTTProvider implements ISTTProvider {
  private transcriptCallbacks: Array<(event: STTTranscriptEvent) => void> = [];
  private errorCallbacks: Array<(err: Error) => void> = [];
  public connected = false;
  public receivedAudioChunks: Buffer[] = [];
  private voiceDetectedInTurn = false;
  private silenceFramesCount = 0;
  private mockTurnIndex = 0;
  private readonly mockUtterances = [
    "Hello! I am calling to inquire about lawn maintenance and sprinkler repairs.",
    "Could someone come out to inspect it this Friday afternoon?",
    "That pricing sounds good, please go ahead and prepare the estimate."
  ];

  async connect(): Promise<void> {
    this.connected = true;
  }

  sendAudio(chunk: Buffer): void {
    if (!this.connected) {
      throw new Error('Cannot send audio before STT connection is established');
    }
    this.receivedAudioChunks.push(chunk);

    // Voice Activity Detection (VAD) on incoming μ-law audio frames
    let frameEnergy = 0;
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      // In G.711 μ-law, zero amplitude is represented by 0xff and 0x7f
      const dev = Math.min(Math.abs(b - 0xff), Math.abs(b - 0x7f));
      if (dev > 30) frameEnergy += dev;
    }

    if (frameEnergy > 8000) {
      this.voiceDetectedInTurn = true;
      this.silenceFramesCount = 0;
    } else if (this.voiceDetectedInTurn) {
      this.silenceFramesCount++;
      // 20 frames of silence (~400ms endpointing) following speech
      if (this.silenceFramesCount >= 20) {
        this.voiceDetectedInTurn = false;
        this.silenceFramesCount = 0;
        const phrase = this.mockUtterances[this.mockTurnIndex % this.mockUtterances.length];
        this.mockTurnIndex++;
        void this.simulateUtterance([phrase]);
      }
    }
  }

  onTranscript(callback: (event: STTTranscriptEvent) => void): void {
    this.transcriptCallbacks.push(callback);
  }

  onError(callback: (err: Error) => void): void {
    this.errorCallbacks.push(callback);
  }

  async close(): Promise<void> {
    this.connected = false;
  }

  /**
   * High-fidelity emulation method: Simulates speech recognition progression
   * e.g. "I need" (interim) -> "I need a quote" (final) -> speechFinal: true
   */
  async simulateUtterance(phrases: string[], isSpeechFinal = true, delayMs = 15): Promise<void> {
    for (let i = 0; i < phrases.length; i++) {
      const isLast = i === phrases.length - 1;
      const event: STTTranscriptEvent = {
        transcript: phrases[i],
        isFinal: isLast,
        speechFinal: isLast && isSpeechFinal
      };
      for (const cb of this.transcriptCallbacks) {
        cb(event);
      }
      if (!isLast && delayMs > 0) {
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
  }

  simulateError(err: Error): void {
    for (const cb of this.errorCallbacks) {
      cb(err);
    }
  }
}
