import { CallAudit, Quote, Customer, Tenant, NotificationDeliveryLog } from '../core/interfaces.js';
import { escapeHtml } from './htmlEscape.js';

const OFFICE_TIMEZONE = 'America/Los_Angeles';

export function formatOfficeTimestamp(value?: Date | string): string {
  if (!value) return '&mdash;';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '&mdash;';
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: OFFICE_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
  return escapeHtml(formatted);
}

function renderDeliveryBadge(receipt?: NotificationDeliveryLog): string {
  if (!receipt) return '<span style="color:var(--muted); font-size:0.78rem;">&mdash; Pending</span>';
  if (receipt.status === 'delivered') {
    return `<span class="badge badge-approved" title="Carrier confirmed (${escapeHtml(receipt.channel.toUpperCase())})">&#9679; Delivered</span>`;
  }
  if (receipt.status === 'failed' || receipt.status === 'bounced') {
    const detail = [receipt.errorCode ? `Code ${receipt.errorCode}` : '', receipt.errorMessage || '']
      .filter(Boolean)
      .join(': ');
    return `<span class="badge badge-failed" title="${escapeHtml(detail || 'Carrier delivery failed')}">&#9679; Delivery Failed</span>`;
  }
  return `<span class="badge badge-pending" title="Status: ${escapeHtml(receipt.status)}">&#9679; In-Flight</span>`;
}

export function renderOfficePortalHtml(params: {
  tenant: Tenant;
  calls: CallAudit[];
  quotes: Quote[];
  customers: Customer[];
  deliveryReceipts?: NotificationDeliveryLog[];
  successMessage?: string;
  errorMessage?: string;
}): string {
  const { tenant, calls, quotes, customers, deliveryReceipts = [], successMessage, errorMessage } = params;
  const receiptByQuote = new Map<string, NotificationDeliveryLog>();
  for (const r of deliveryReceipts) {
    if (r.quoteId && !receiptByQuote.has(r.quoteId)) {
      receiptByQuote.set(r.quoteId, r);
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Office Operations Portal | ${escapeHtml(tenant.businessName)}</title>
  <style>
    :root {
      --bg: #090d16;
      --surface: #111827;
      --surface-accent: #1e293b;
      --border: #334155;
      --primary: #38bdf8;
      --secondary: #818cf8;
      --success: #34d399;
      --warning: #fbbf24;
      --danger: #f87171;
      --text: #f1f5f9;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); padding: 1.5rem 3%; line-height: 1.5; }
    .nav { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 1rem; margin-bottom: 2rem; }
    .brand { font-size: 1.3rem; font-weight: 700; color: var(--primary); }
    .links a { color: var(--muted); text-decoration: none; font-size: 0.9rem; margin-left: 1rem; }
    .links a.active { color: var(--primary); font-weight: 600; }
    .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 2rem; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1.5rem; margin-bottom: 1.5rem; }
    .card-title { font-size: 1.1rem; font-weight: 700; color: var(--primary); margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; font-size: 0.88rem; }
    th, td { padding: 0.65rem 0.75rem; text-align: left; border-bottom: 1px solid rgba(255,255,255,0.06); }
    th { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; }
    .badge { display: inline-block; padding: 0.2rem 0.5rem; border-radius: 9999px; font-size: 0.72rem; font-weight: 700; text-transform: uppercase; }
    .badge-approved { background: rgba(52, 211, 153, 0.15); color: var(--success); }
    .badge-pending { background: rgba(251, 191, 36, 0.15); color: var(--warning); }
    .badge-failed { background: rgba(248, 113, 113, 0.15); color: var(--danger); }
    .form-group { margin-bottom: 1rem; }
    .form-group label { display: block; font-size: 0.82rem; color: var(--muted); margin-bottom: 0.35rem; }
    .form-group input, .form-group textarea { width: 100%; padding: 0.65rem; background: #030712; border: 1px solid var(--border); border-radius: 6px; color: #fff; font-size: 0.9rem; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .btn { display: inline-block; width: 100%; padding: 0.75rem; background: var(--primary); color: #030712; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 0.92rem; text-align: center; }
    .btn:hover { filter: brightness(1.1); }
    .alert { padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1.5rem; font-size: 0.88rem; }
    .alert-success { background: rgba(52, 211, 153, 0.15); border: 1px solid var(--success); color: var(--success); }
    .alert-error { background: rgba(248, 113, 113, 0.15); border: 1px solid var(--danger); color: var(--danger); }
  </style>
</head>
<body>
  <div class="nav">
    <div class="brand">📞 ${escapeHtml(tenant.businessName)} &bull; Office Operations Portal</div>
    <div class="links">
      <a href="/office" class="active">Office Desk</a>
      <a href="/office/simulator">Voice Playground (Zero-Call Tuning)</a>
      <a href="/admin">Administrator Mode</a>
    </div>
  </div>

  ${successMessage ? `<div class="alert alert-success">${escapeHtml(successMessage)}</div>` : ''}
  ${errorMessage ? `<div class="alert alert-error">${escapeHtml(errorMessage)}</div>` : ''}

  <div class="grid">
    <!-- Left Column: Live Call Logs & Recent Quotes -->
    <div>
      <div class="card">
        <div class="card-title">
          <span>🎧 Recent Telephony Calls & Transcripts</span>
          <span style="font-size:0.8rem; color:var(--muted);">${calls.length} calls</span>
        </div>
        ${calls.length === 0 ? '<p style="color:var(--muted); font-size:0.88rem;">No call recordings yet. Incoming calls will appear here automatically.</p>' : `
          <table>
            <thead>
              <tr>
                <th>Date / Time</th>
                <th>Call SID</th>
                <th>Duration</th>
                <th>Transcript Summary</th>
                <th>Guardrails</th>
              </tr>
            </thead>
            <tbody>
              ${calls.map(c => `
                <tr>
                  <td style="white-space:nowrap; color:var(--muted); font-size:0.8rem;">${formatOfficeTimestamp(c.createdAt)}</td>
                  <td><code>${escapeHtml(c.twilioCallSid.slice(0, 14))}...</code></td>
                  <td>${escapeHtml(c.durationSeconds)}s</td>
                  <td><div style="max-height:60px; overflow-y:auto; color:#cbd5e1; font-size:0.82rem;">${escapeHtml(c.rawTranscript || 'No speech recorded')}</div></td>
                  <td>${c.guardrailViolations && c.guardrailViolations.length > 0 ? `<span style="color:var(--danger); font-size:0.75rem;">⚠ ${c.guardrailViolations.length}</span>` : '<span style="color:var(--success); font-size:0.75rem;">✓ Clean</span>'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `}
      </div>

      <div class="card">
        <div class="card-title">
          <span>📋 Two-Tier Quotes Pipeline</span>
          <span style="font-size:0.8rem; color:var(--muted);">${quotes.length} total</span>
        </div>
        ${quotes.length === 0 ? '<p style="color:var(--muted); font-size:0.88rem;">No quotes generated yet.</p>' : `
          <table>
            <thead>
              <tr>
                <th>Date / Time</th>
                <th>Service Scope</th>
                <th>Internal Est.</th>
                <th>Quoted Total</th>
                <th>Status</th>
                <th>Delivery Receipt</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${quotes.map(q => `
                <tr>
                  <td style="white-space:nowrap; color:var(--muted); font-size:0.8rem;">${formatOfficeTimestamp(q.createdAt)}</td>
                  <td><strong>${escapeHtml(q.serviceScope)}</strong></td>
                  <td style="color:var(--warning);">$${Number(q.internalCostEstimate).toFixed(2)}</td>
                  <td style="color:var(--primary); font-weight:700;">$${Number(q.totalQuotedPrice).toFixed(2)}</td>
                  <td><span class="badge ${q.status === 'approved' ? 'badge-approved' : 'badge-pending'}">${escapeHtml(q.status.replace(/_/g, ' '))}</span></td>
                  <td>${renderDeliveryBadge(receiptByQuote.get(q.id))}</td>
                  <td><a href="/quotes/review?token=${escapeHtml(q.magicToken)}" target="_blank" style="color:var(--primary); text-decoration:none; font-size:0.8rem;">Review Link &rarr;</a></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `}
      </div>
    </div>

    <!-- Right Column: Manual Query & Job Intake Form -->
    <div>
      <div class="card">
        <div class="card-title">
          <span>✍️ Manual Query / Job Intake</span>
        </div>
        <p style="color:var(--muted); font-size:0.82rem; margin-bottom:1rem;">
          In-office staff can manually input walk-in customers or direct phone requests to generate a quote immediately.
        </p>

        <form method="POST" action="/office/queries">
          <div class="form-group">
            <label for="customerName">Customer Full Name</label>
            <input type="text" id="customerName" name="customerName" required placeholder="Jane Doe">
          </div>

          <div class="form-group">
            <label for="phoneNumber">Customer Phone Number</label>
            <input type="tel" id="phoneNumber" name="phoneNumber" required placeholder="+15551234567">
          </div>

          <div class="form-group">
            <label for="serviceType">Service Type</label>
            <input type="text" id="serviceType" name="serviceType" required placeholder="Lawn Aeration / Tree Trimming">
          </div>

          <div class="form-group">
            <label for="scopeDescription">Scope Description</label>
            <textarea id="scopeDescription" name="scopeDescription" rows="3" required placeholder="Detailed job scope requirements..."></textarea>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label for="laborHours">Est. Labor Hours</label>
              <input type="number" step="0.5" id="laborHours" name="laborHours" value="2.0" required>
            </div>
            <div class="form-group">
              <label for="materialsEstimate">Est. Materials ($)</label>
              <input type="number" step="1.0" id="materialsEstimate" name="materialsEstimate" value="40.0" required>
            </div>
          </div>

          <button type="submit" class="btn">+ Create Customer & Two-Tier Quote</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title">
          <span>👥 CRM Customer Directory</span>
        </div>
        ${customers.length === 0 ? '<p style="color:var(--muted); font-size:0.85rem;">No customers registered yet.</p>' : `
          <ul style="list-style:none;">
            ${customers.slice(0, 8).map(c => `
              <li style="padding:0.4rem 0; border-bottom:1px solid rgba(255,255,255,0.06); font-size:0.85rem;">
                <div style="display:flex; justify-content:space-between; align-items:baseline; gap:0.5rem;">
                  <strong>${escapeHtml(c.fullName || 'Valued Customer')}</strong>
                  <span style="color:var(--muted); font-size:0.74rem; white-space:nowrap;">${formatOfficeTimestamp(c.createdAt)}</span>
                </div>
                <span style="color:var(--muted); font-size:0.78rem;">${escapeHtml(c.phoneNumber || 'No phone')}</span>
              </li>
            `).join('')}
          </ul>
        `}
      </div>
    </div>
  </div>
</body>
</html>`;
}
