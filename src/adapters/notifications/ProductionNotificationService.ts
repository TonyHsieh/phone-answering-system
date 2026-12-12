import { INotificationService } from '../../core/interfaces.js';

export interface ProductionNotificationOptions {
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioFromPhone?: string;
  statusCallbackUrl?: string;
  resendApiKey?: string;
  fromEmail?: string;
}

function formatE164(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (phone.startsWith('+')) return phone;
  return `+${digits}`;
}

export class ProductionNotificationService implements INotificationService {
  private readonly twilioAccountSid: string;
  private readonly twilioAuthToken: string;
  private readonly twilioFromPhone: string;
  private readonly statusCallbackUrl?: string;
  private readonly resendApiKey: string;
  private readonly fromEmail: string;

  constructor(opts: ProductionNotificationOptions = {}) {
    this.twilioAccountSid = opts.twilioAccountSid ?? process.env.TWILIO_ACCOUNT_SID ?? '';
    this.twilioAuthToken = opts.twilioAuthToken ?? process.env.TWILIO_AUTH_TOKEN ?? '';
    this.twilioFromPhone = formatE164(opts.twilioFromPhone ?? process.env.TWILIO_PHONE_NUMBER ?? '+15551234567');
    this.statusCallbackUrl = opts.statusCallbackUrl;
    this.resendApiKey = opts.resendApiKey ?? process.env.RESEND_API_KEY ?? '';
    this.fromEmail = opts.fromEmail ?? 'quotes@notifications.local';
  }

  async sendSMS(to: string, message: string): Promise<void> {
    if (!this.twilioAccountSid || !this.twilioAuthToken) {
      console.warn(`[SMS Fallback] (No Twilio keys set) -> To: ${to} | Message: ${message}`);
      return;
    }

    const formattedTo = formatE164(to);
    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.twilioAccountSid}/Messages.json`;
    const authHeader = Buffer.from(`${this.twilioAccountSid}:${this.twilioAuthToken}`).toString('base64');

    const formParams = new URLSearchParams({
      To: formattedTo,
      From: this.twilioFromPhone,
      Body: message
    });
    if (this.statusCallbackUrl) {
      formParams.set('StatusCallback', this.statusCallbackUrl);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: formParams.toString()
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Twilio SMS API error (${res.status}): ${err}`);
    }
  }

  async sendEmail(to: string, subject: string, htmlContent: string): Promise<void> {
    if (!this.resendApiKey) {
      console.warn(`[Email Fallback] (No Resend key set) -> To: ${to} | Subject: ${subject}`);
      return;
    }

    const url = 'https://api.resend.com/emails';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: this.fromEmail,
        to: [to],
        subject,
        html: htmlContent
      })
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Resend Email API error (${res.status}): ${err}`);
    }
  }
}
