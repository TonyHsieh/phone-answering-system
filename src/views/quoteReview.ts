import { Quote, Tenant } from '../core/interfaces.js';
import { escapeHtml } from './htmlEscape.js';

export function renderQuoteReviewHtml(quote: Quote, tenant: Tenant, error?: string, success?: string): string {
  const isApproved = quote.status === 'approved';
  const isPending = quote.status === 'pending_owner_approval';
  const reasoning = quote.internalReasoning || {};

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Quote Review | ${escapeHtml(tenant.businessName)}</title>
  <style>
    :root {
      --bg: #090d16;
      --surface: #111827;
      --surface-accent: #1e293b;
      --border: #334155;
      --primary: #38bdf8;
      --success: #34d399;
      --warning: #fbbf24;
      --danger: #f87171;
      --text: #f1f5f9;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); padding: 2rem 1rem; line-height: 1.5; }
    .container { max-width: 680px; margin: 0 auto; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 2rem; }
    .header { border-bottom: 1px solid var(--border); padding-bottom: 1.25rem; margin-bottom: 1.5rem; }
    .badge { display: inline-block; padding: 0.25rem 0.6rem; font-size: 0.75rem; font-weight: 700; border-radius: 9999px; text-transform: uppercase; }
    .badge-pending { background: rgba(251, 191, 36, 0.2); color: var(--warning); border: 1px solid var(--warning); }
    .badge-approved { background: rgba(52, 211, 153, 0.2); color: var(--success); border: 1px solid var(--success); }
    .tier-box { background: var(--surface-accent); border: 1px solid var(--border); border-radius: 8px; padding: 1.25rem; margin-bottom: 1.5rem; }
    .tier-title { font-size: 0.9rem; text-transform: uppercase; font-weight: 700; letter-spacing: 0.05em; margin-bottom: 0.75rem; display: flex; justify-content: space-between; align-items: center; }
    .internal-title { color: var(--warning); }
    .customer-title { color: var(--primary); }
    .metric-row { display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 0.9rem; }
    .metric-row:last-child { border-bottom: none; }
    .total-row { font-size: 1.15rem; font-weight: 700; margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px dashed var(--border); }
    .line-items table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; }
    .line-items th, .line-items td { padding: 0.5rem 0; text-align: left; font-size: 0.88rem; }
    .line-items td:last-child { text-align: right; }
    .alert { padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1.25rem; font-size: 0.9rem; }
    .alert-success { background: rgba(52, 211, 153, 0.15); border: 1px solid var(--success); color: var(--success); }
    .alert-error { background: rgba(248, 113, 113, 0.15); border: 1px solid var(--danger); color: var(--danger); }
    .actions { display: flex; gap: 1rem; margin-top: 1.5rem; }
    .btn { flex: 1; padding: 0.85rem 1rem; border: none; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 0.95rem; text-align: center; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; }
    .btn-approve { background: var(--success); color: #022c22; }
    .btn-approve:hover { filter: brightness(1.1); }
    .btn-secondary { background: var(--surface-accent); color: var(--text); border: 1px solid var(--border); }
    .btn-secondary:hover { background: #334155; }
    .nav-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem; padding-bottom: 0.75rem; border-bottom: 1px solid rgba(255,255,255,0.08); font-size: 0.88rem; }
    .nav-link { color: var(--primary); text-decoration: none; font-weight: 600; display: inline-flex; align-items: center; gap: 0.35rem; }
    .nav-link:hover { text-decoration: underline; }
    .nav-link-muted { color: var(--muted); text-decoration: none; }
    .nav-link-muted:hover { color: var(--text); }
    .input-group { margin-top: 1rem; }
    .input-group label { display: block; font-size: 0.85rem; color: var(--muted); margin-bottom: 0.4rem; }
    .input-group input { width: 100%; padding: 0.6rem; background: #030712; border: 1px solid var(--border); border-radius: 6px; color: #fff; font-size: 0.95rem; }
  </style>
</head>
<body>
  <div class="container">
    <div class="nav-bar">
      <a href="/office" class="nav-link">&larr; Back to Office Desk</a>
      <div style="display:flex; gap:1rem;">
        <a href="/office" class="nav-link-muted">Office Desk</a>
        <a href="/admin" class="nav-link-muted">Admin Mode &rarr;</a>
      </div>
    </div>

    <div class="header">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
        <h1 style="font-size:1.4rem; color:var(--text);">${escapeHtml(tenant.businessName)}</h1>
        <span class="badge ${isApproved ? 'badge-approved' : 'badge-pending'}">${escapeHtml(quote.status.replace(/_/g, ' '))}</span>
      </div>
      <p style="color:var(--muted); font-size:0.88rem;">Scope: ${escapeHtml(quote.serviceScope)}</p>
    </div>

    ${success ? `<div class="alert alert-success">${escapeHtml(success)}</div>` : ''}
    ${error ? `<div class="alert alert-error">${escapeHtml(error)}</div>` : ''}

    <!-- TIER 1: Confidential Owner Reasoning -->
    <div class="tier-box">
      <div class="tier-title internal-title">
        <span>🔒 Tier 1: Internal Cost Breakdown (Owner Only)</span>
        <span>Est. COGS: $${Number(quote.internalCostEstimate).toFixed(2)}</span>
      </div>
      <div class="metric-row">
        <span style="color:var(--muted);">Service Type:</span>
        <span>${escapeHtml(reasoning.serviceType || 'Standard Service')}</span>
      </div>
      <div class="metric-row">
        <span style="color:var(--muted);">Estimated Labor:</span>
        <span>${escapeHtml(reasoning.laborHours || 0)} hrs @ $${escapeHtml(reasoning.laborRateHourly || 95)}/hr</span>
      </div>
      <div class="metric-row">
        <span style="color:var(--muted);">Estimated Materials:</span>
        <span>$${Number(reasoning.materials || 0).toFixed(2)}</span>
      </div>
      <div class="metric-row">
        <span style="color:var(--muted);">Risk Multiplier:</span>
        <span>${escapeHtml(reasoning.riskMultiplier || 1.0)}x</span>
      </div>
      <div class="metric-row" style="margin-top:0.4rem; padding-top:0.4rem; border-top:1px dashed var(--border);">
        <span style="color:var(--muted);">Reasoning Justification:</span>
        <span style="text-align:right; max-width:60%; font-size:0.85rem; color:#cbd5e1;">${escapeHtml(reasoning.justification || 'Standard operational pricing')}</span>
      </div>
    </div>

    <!-- TIER 2: Customer-Facing Quote View -->
    <div class="tier-box">
      <div class="tier-title customer-title">
        <span>📄 Tier 2: Customer-Facing Line Items</span>
      </div>
      <div class="line-items">
        <table>
          <tbody>
            ${(quote.customerLineItems || []).map(item => `
              <tr>
                <td><strong>${escapeHtml(item.title)}</strong><br><span style="font-size:0.8rem; color:var(--muted);">${escapeHtml(item.description)}</span></td>
                <td>$${Number(item.amount).toFixed(2)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="metric-row total-row">
        <span>Customer Quoted Total:</span>
        <span style="color:var(--primary);">$${Number(quote.totalQuotedPrice).toFixed(2)}</span>
      </div>
    </div>

    <!-- Actions -->
    ${isPending ? `
      <form method="POST" action="/quotes/review/action">
        <input type="hidden" name="token" value="${escapeHtml(quote.magicToken)}">
        <div class="input-group">
          <label for="adjustedTotal">Override Total Quoted Price (Optional):</label>
          <input type="number" step="0.01" id="adjustedTotal" name="adjustedTotal" value="${Number(quote.totalQuotedPrice).toFixed(2)}">
        </div>
        <div class="actions">
          <button type="submit" name="action" value="approve" class="btn btn-approve">✓ Approve & Dispatch to Customer</button>
          <a href="/office" class="btn btn-secondary">&larr; Return to Office</a>
        </div>
      </form>
    ` : `
      <div style="text-align:center; padding:1.5rem; background:rgba(52, 211, 153, 0.08); border:1px solid rgba(52, 211, 153, 0.25); border-radius:8px; margin-top:1.25rem;">
        <div style="color:var(--success); font-weight:700; font-size:1.1rem; margin-bottom:0.35rem;">
          ✓ Quote ${escapeHtml(quote.status.replace(/_/g, ' '))}
        </div>
        <p style="color:var(--muted); font-size:0.88rem; margin-bottom:1.25rem;">
          The customer notification has been enqueued in the dispatch pipeline.
        </p>
        <div style="display:flex; gap:0.75rem; justify-content:center; flex-wrap:wrap;">
          <a href="/office" class="btn btn-approve" style="max-width:240px;">
            &larr; Return to Office Desk
          </a>
          <a href="/admin" class="btn btn-secondary" style="max-width:200px;">
            Telemetry & Queues &rarr;
          </a>
        </div>
      </div>
    `}
  </div>
</body>
</html>`;
}
