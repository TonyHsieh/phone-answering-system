import { describe, it, expect, vi } from 'vitest';
import { ProductionNotificationService } from '../../src/adapters/notifications/ProductionNotificationService.js';
import { INotificationService } from '../../src/core/interfaces.js';

describe('ProductionNotificationService Protocol & Contract', () => {
  it('implements INotificationService and falls back gracefully when keys are unconfigured', async () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const service: INotificationService = new ProductionNotificationService({
      twilioAccountSid: '',
      twilioAuthToken: '',
      resendApiKey: ''
    });

    await expect(service.sendSMS('+15551112222', 'Test alert')).resolves.not.toThrow();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('[SMS Fallback]'));

    await expect(service.sendEmail('owner@test.com', 'Quote Alert', '<p>Test</p>')).resolves.not.toThrow();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('[Email Fallback]'));

    consoleSpy.mockRestore();
  });
});
