import { ITelephonyBridge } from '../../core/interfaces.js';

export class MockTelephonyBridge implements ITelephonyBridge {
  private mediaCallbacks: Array<(payload: Buffer) => void> = [];
  private startCallbacks: Array<(streamSid: string, callSid: string) => void> = [];
  private stopCallbacks: Array<() => void> = [];
  
  public streamSid = 'MZ_mock_stream_123';
  public callSid = 'CA_mock_call_456';
  public sentAudioChunks: Buffer[] = [];
  public clearBufferCount = 0;

  onMedia(callback: (payload: Buffer) => void): void {
    this.mediaCallbacks.push(callback);
  }

  onStart(callback: (streamSid: string, callSid: string) => void): void {
    this.startCallbacks.push(callback);
  }

  onStop(callback: () => void): void {
    this.stopCallbacks.push(callback);
  }

  sendAudio(payload: Buffer): void {
    this.sentAudioChunks.push(payload);
  }

  sendClearBuffer(): void {
    this.clearBufferCount++;
  }

  public isClosed = false;
  close(): void {
    this.isClosed = true;
    this.simulateCallStop();
  }

  // Simulation triggers for testing
  simulateCallStart(streamSid?: string, callSid?: string): void {
    if (streamSid) this.streamSid = streamSid;
    if (callSid) this.callSid = callSid;
    for (const cb of this.startCallbacks) {
      cb(this.streamSid, this.callSid);
    }
  }

  simulateIncomingAudio(chunk: Buffer): void {
    for (const cb of this.mediaCallbacks) {
      cb(chunk);
    }
  }

  simulateCallStop(): void {
    for (const cb of this.stopCallbacks) {
      cb();
    }
  }
}
