import {
  IStorageService,
  ISchedulingService,
  INotificationService
} from '../../core/interfaces.js';

export class MockStorageService implements IStorageService {
  public storedFiles: Map<string, { buffer: Buffer; mimeType: string }> = new Map();

  async uploadRecording(callSid: string, audioBuffer: Buffer, mimeType: string): Promise<string> {
    const filePath = `recordings/${callSid}.${mimeType.includes('wav') ? 'wav' : 'mp3'}`;
    this.storedFiles.set(filePath, { buffer: audioBuffer, mimeType });
    return `https://storage.mock.local/${filePath}`;
  }

  async getSignedDownloadUrl(filePath: string, expiresInSeconds: number): Promise<string> {
    return `https://storage.mock.local/${filePath}?expires=${Date.now() + expiresInSeconds * 1000}`;
  }
}

export class MockSchedulingService implements ISchedulingService {
  public bookedAppointments: Array<{
    customerName: string;
    email: string;
    start: string;
    end: string;
    summary: string;
  }> = [];

  async checkAvailability(dateStr: string): Promise<Array<{ start: string; end: string }>> {
    return [
      { start: `${dateStr}T09:00:00Z`, end: `${dateStr}T11:00:00Z` },
      { start: `${dateStr}T13:00:00Z`, end: `${dateStr}T15:00:00Z` },
      { start: `${dateStr}T15:30:00Z`, end: `${dateStr}T17:30:00Z` }
    ];
  }

  async bookAppointment(details: {
    customerName: string;
    email: string;
    start: string;
    end: string;
    summary: string;
  }): Promise<boolean> {
    this.bookedAppointments.push(details);
    return true;
  }
}

export class MockNotificationService implements INotificationService {
  public sentSMS: Array<{ to: string; message: string }> = [];
  public sentEmails: Array<{ to: string; subject: string; htmlContent: string }> = [];

  async sendSMS(to: string, message: string): Promise<void> {
    this.sentSMS.push({ to, message });
    console.log(`[MockNotificationService] 📱 SMS dispatched to ${to}: "${message}"`);
  }

  async sendEmail(to: string, subject: string, htmlContent: string): Promise<void> {
    this.sentEmails.push({ to, subject, htmlContent });
    console.log(`[MockNotificationService] ✉️ Email dispatched to ${to}: "${subject}"`);
  }
}
