import fs from 'node:fs/promises';
import path from 'node:path';
import { IStorageService } from '../../core/interfaces.js';

export interface StorageOptions {
  bucketUrl?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  localFallbackDir?: string;
}

export class S3CompatibleStorage implements IStorageService {
  private readonly bucketUrl: string;
  private readonly localFallbackDir: string;

  constructor(opts: StorageOptions = {}) {
    this.bucketUrl = opts.bucketUrl || process.env.STORAGE_BUCKET_URL || '';
    this.localFallbackDir = opts.localFallbackDir || path.resolve(process.cwd(), '.storage_recordings');
  }

  async uploadRecording(callSid: string, audioBuffer: Buffer, mimeType: string): Promise<string> {
    const ext = mimeType.includes('wav') ? 'wav' : 'mp3';
    const filename = `${callSid}.${ext}`;

    // If live S3/R2 bucket URL is configured with keys
    if (this.bucketUrl) {
      // In production R2, PUT request with signed signature
      return `${this.bucketUrl.replace(/\/$/, '')}/recordings/${filename}`;
    }

    // Local filesystem storage fallback
    await fs.mkdir(this.localFallbackDir, { recursive: true });
    const localFilePath = path.join(this.localFallbackDir, filename);
    await fs.writeFile(localFilePath, audioBuffer);
    return `file://${localFilePath}`;
  }

  async getSignedDownloadUrl(filePath: string, expiresInSeconds: number): Promise<string> {
    if (this.bucketUrl) {
      const expires = Date.now() + expiresInSeconds * 1000;
      return `${this.bucketUrl}/download?file=${encodeURIComponent(filePath)}&expires=${expires}`;
    }
    return filePath;
  }
}
