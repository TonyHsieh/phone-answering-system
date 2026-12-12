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

  it('normalizes To and From phone numbers to strict E.164 before dispatching Twilio SMS', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const service = new ProductionNotificationService({
        twilioAccountSid: 'AC_TEST',
        twilioAuthToken: 'auth_test',
        twilioFromPhone: '(510) 397-8886'
      });

      await service.sendSMS('415-867-5309', 'Your quote is ready');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const params = new URLSearchParams(String(init.body));
      expect(params.get('To')).toBe('+14158675309');
      expect(params.get('From')).toBe('+15103978886');
      expect(params.get('Body')).toBe('Your quote is ready');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
