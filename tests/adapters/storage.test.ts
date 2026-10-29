import { describe, it, expect } from 'vitest';
import { S3CompatibleStorage } from '../../src/adapters/storage/S3CompatibleStorage.js';
import { IStorageService } from '../../src/core/interfaces.js';

describe('S3CompatibleStorage Protocol & Contract', () => {
  it('implements IStorageService and saves recording buffer to storage', async () => {
    const storage: IStorageService = new S3CompatibleStorage();
    const fakeAudio = Buffer.alloc(320, 0xff);

    const url = await storage.uploadRecording('CA_test_call_999', fakeAudio, 'audio/wav');
    expect(url).toContain('CA_test_call_999.wav');

    const downloadUrl = await storage.getSignedDownloadUrl(url, 3600);
    expect(downloadUrl).toBeDefined();
  });
});
