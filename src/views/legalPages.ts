import { escapeHtml } from './htmlEscape.js';

export interface LegalPageParams {
  businessName: string;
  supportEmail: string;
  supportPhone: string;
  publicDomain: string;
}

function renderLegalLayout(title: string, heading: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #1f2937; background: #f9fafb; margin: 0; padding: 2rem 1rem; }
    main { max-width: 720px; margin: 0 auto; background: #fff; padding: 2rem; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
    h1 { margin-top: 0; color: #111827; }
    h2 { margin-top: 1.5rem; font-size: 1.15rem; color: #111827; }
    a { color: #1d4ed8; }
    footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid #e5e7eb; font-size: 0.9rem; color: #4b5563; }
  </style>
</head>
<body>
  <main>
    <h1>${heading}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export function renderPrivacyPolicyHtml(params: LegalPageParams): string {
  const businessName = escapeHtml(params.businessName);
  const supportEmail = escapeHtml(params.supportEmail);
  const supportPhone = escapeHtml(params.supportPhone);
  const publicDomain = escapeHtml(params.publicDomain);

  const body = `
    <p>This Privacy Policy explains how <strong>${businessName}</strong> (${publicDomain}) collects, uses, and protects your personal information when you request service estimates, schedule appointments, or opt in to SMS notifications.</p>
    <h2>Information We Collect</h2>
    <p>When you contact us by phone, web, or SMS, we may collect your name, phone number, email address, service address, and requested service details.</p>
    <h2>How We Use Your Information</h2>
    <p>We use your information solely to prepare and deliver service estimates, coordinate appointment scheduling, and provide customer support related to your requested services.</p>
    <h2>SMS Opt-In &amp; Third-Party Data Sharing</h2>
    <p>We do not sell or share your SMS opt-in data or personal information with third parties or affiliates for marketing or promotional purposes.</p>
    <h2>Contact Us</h2>
    <p>If you have questions about this Privacy Policy, contact us at <a href="mailto:${supportEmail}">${supportEmail}</a> or ${supportPhone}.</p>
    <footer>
      <a href="/terms">Terms &amp; Conditions</a>
    </footer>`;

  return renderLegalLayout(`Privacy Policy — ${businessName}`, 'Privacy Policy', body);
}

export function renderTermsAndConditionsHtml(params: LegalPageParams): string {
  const businessName = escapeHtml(params.businessName);
  const supportEmail = escapeHtml(params.supportEmail);
  const supportPhone = escapeHtml(params.supportPhone);
  const publicDomain = escapeHtml(params.publicDomain);

  const body = `
    <p>These Terms &amp; Conditions govern SMS communications for the <strong>${businessName} Service Alerts</strong> program operated by ${businessName} (${publicDomain}).</p>
    <h2>Program Description</h2>
    <p>By opting in to ${businessName} Service Alerts, you agree to receive transactional SMS messages regarding service estimates, scheduling openings, and appointment confirmations.</p>
    <h2>Message Frequency &amp; Rates</h2>
    <p>Message frequency varies per service request, typically 1 to 4 messages per job. Message and data rates may apply.</p>
    <h2>Opt-Out &amp; Help Instructions</h2>
    <p><strong>Reply STOP to opt out</strong> at any time to stop receiving SMS messages from us. <strong>Reply HELP for help</strong> with the messaging program.</p>
    <h2>Customer Support</h2>
    <p>For assistance, email <a href="mailto:${supportEmail}">${supportEmail}</a> or call ${supportPhone}.</p>
    <h2>Carrier Disclaimer</h2>
    <p>Carriers are not liable for any delayed or undelivered messages.</p>
    <footer>
      <a href="/privacy">Privacy Policy</a>
    </footer>`;

  return renderLegalLayout(`Terms &amp; Conditions — ${businessName}`, 'Terms &amp; Conditions', body);
}
