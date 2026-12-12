import { CallAudit, QueueTask, Tenant } from '../core/interfaces.js';
import { escapeHtml } from './htmlEscape.js';

export interface SystemStatusData {
  adapterMode: string;
  nodeEnv: string;
  uptimeSeconds: number;
  dbConnected: boolean;
  dbType: string;
  sttProvider: string;
  ttsProvider: string;
  llmProvider: string;
  queueBackend: string;
  pendingTasksCount: number;
  failedTasksCount: number;
}

export function renderAdminPortalHtml(params: {
  tenant: Tenant;
  status: SystemStatusData;
  audits: CallAudit[];
  tasks: QueueTask[];
  messageFlowLogs: Array<{ timestamp: string; step: string; detail: string; status: 'ok' | 'warn' | 'error' }>;
  successMessage?: string;
  errorMessage?: string;
}): string {
  const { tenant, status, audits, tasks, messageFlowLogs, successMessage, errorMessage } = params;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Administrator Control Plane & Audit | ${escapeHtml(tenant.businessName)}</title>
  <style>
    :root {
      --bg: #030712;
      --surface: #0f172a;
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
    .brand { font-size: 1.3rem; font-weight: 700; color: var(--secondary); display: flex; align-items: center; gap: 0.5rem; }
    .links a { color: var(--muted); text-decoration: none; font-size: 0.9rem; margin-left: 1rem; }
    .links a.active { color: var(--secondary); font-weight: 600; }
    .status-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; margin-bottom: 2rem; }
    .status-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 1.1rem; }
    .status-card h4 { font-size: 0.8rem; text-transform: uppercase; color: var(--muted); margin-bottom: 0.35rem; }
    .status-val { font-size: 1.1rem; font-weight: 700; color: var(--text); display: flex; align-items: center; gap: 0.4rem; }
    .dot { width: 8px; height: 8px; border-radius: 50%; }
    .dot-ok { background: var(--success); box-shadow: 0 0 8px var(--success); }
    .dot-warn { background: var(--warning); box-shadow: 0 0 8px var(--warning); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
    @media (max-width: 960px) { .grid { grid-template-columns: 1fr; } }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1.5rem; margin-bottom: 1.5rem; }
    .card-title { font-size: 1.05rem; font-weight: 700; color: var(--primary); margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td { padding: 0.6rem 0.75rem; text-align: left; border-bottom: 1px solid rgba(255,255,255,0.06); }
    th { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; }
    .badge { display: inline-block; padding: 0.15rem 0.5rem; border-radius: 4px; font-size: 0.72rem; font-weight: 600; }
    .badge-ok { background: rgba(52, 211, 153, 0.15); color: var(--success); }
    .badge-warn { background: rgba(251, 191, 36, 0.15); color: var(--warning); }
    .badge-danger { background: rgba(248, 113, 113, 0.15); color: var(--danger); }
    .btn-sm { padding: 0.3rem 0.6rem; border-radius: 4px; border: 1px solid var(--border); background: var(--surface-accent); color: var(--text); font-size: 0.75rem; cursor: pointer; text-decoration: none; }
    .btn-sm:hover { background: var(--border); }
    .flow-step { display: flex; align-items: center; gap: 0.75rem; padding: 0.6rem 0; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 0.82rem; }
    .flow-time { font-family: monospace; color: var(--muted); font-size: 0.75rem; }
    .flow-name { font-weight: 600; color: var(--primary); min-width: 140px; }
    .flow-detail { color: #cbd5e1; }
    .alert { padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1.5rem; font-size: 0.88rem; }
    .alert-success { background: rgba(52, 211, 153, 0.15); border: 1px solid var(--success); color: var(--success); }
    .alert-error { background: rgba(248, 113, 113, 0.15); border: 1px solid var(--danger); color: var(--danger); }
  </style>
</head>
<body>
  <div class="nav">
    <div class="brand">
      <span class="dot dot-ok"></span>
      <span>${escapeHtml(tenant.businessName)} &bull; Administrator Telemetry Control Plane</span>
    </div>
    <div class="links">
      <a href="/office">Office Desk</a>
      <a href="/admin" class="active">Administrator Mode</a>
    </div>
  </div>

  ${successMessage ? `<div class="alert alert-success">${escapeHtml(successMessage)}</div>` : ''}
  ${errorMessage ? `<div class="alert alert-error">${escapeHtml(errorMessage)}</div>` : ''}

  <!-- Backend Health & Connection Diagnostic Grid -->
  <div class="status-grid">
    <div class="status-card">
      <h4>Adapter Execution Mode</h4>
      <div class="status-val">
        <span class="dot ${status.adapterMode === 'live' ? 'dot-ok' : 'dot-warn'}"></span>
        <span>${escapeHtml(status.adapterMode.toUpperCase())}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">Env: ${escapeHtml(status.nodeEnv)}</p>
    </div>

    <div class="status-card">
      <h4>Database & Persistence</h4>
      <div class="status-val">
        <span class="dot ${status.dbConnected ? 'dot-ok' : 'dot-warn'}"></span>
        <span>${escapeHtml(status.dbType)}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">Status: ${status.dbConnected ? 'Connected' : 'Disconnected'}</p>
    </div>

    <div class="status-card">
      <h4>Speech-To-Text (STT)</h4>
      <div class="status-val">
        <span class="dot dot-ok"></span>
        <span>${escapeHtml(status.sttProvider)}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">8kHz μ-law, 300ms endpoint</p>
    </div>

    <div class="status-card">
      <h4>Text-To-Speech (TTS)</h4>
      <div class="status-val">
        <span class="dot dot-ok"></span>
        <span>${escapeHtml(status.ttsProvider)}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">Raw μ-law, sub-90ms first byte</p>
    </div>

    <div class="status-card">
      <h4>LLM Decision Engine</h4>
      <div class="status-val">
        <span class="dot dot-ok"></span>
        <span>${escapeHtml(status.llmProvider)}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">Streaming SSE & Tool Use</p>
    </div>

    <div class="status-card">
      <h4>Transactional Task Queue</h4>
      <div class="status-val">
        <span class="dot ${status.failedTasksCount > 0 ? 'dot-warn' : 'dot-ok'}"></span>
        <span>${escapeHtml(status.queueBackend)}</span>
      </div>
      <p style="font-size:0.75rem; color:var(--muted); margin-top:0.25rem;">Pending: ${status.pendingTasksCount} | Failed: ${status.failedTasksCount}</p>
    </div>
  </div>

  <div class="grid">
    <!-- Message Flow Debugger -->
    <div class="card">
      <div class="card-title">
        <span>🔄 Real-Time Message Flow & Diagnostics</span>
        <span style="font-size:0.75rem; color:var(--primary); font-weight:normal;">Dual-Loop Active</span>
      </div>
      <div style="max-height:360px; overflow-y:auto; padding-right:0.5rem;">
        ${messageFlowLogs.length === 0 ? '<p style="color:var(--muted); font-size:0.85rem;">No recent message flow events recorded yet.</p>' : messageFlowLogs.map(l => `
          <div class="flow-step">
            <span class="flow-time">${escapeHtml(l.timestamp)}</span>
            <span class="flow-name">${escapeHtml(l.step)}</span>
            <span class="flow-detail">${escapeHtml(l.detail)}</span>
            <span class="badge ${l.status === 'ok' ? 'badge-ok' : l.status === 'warn' ? 'badge-warn' : 'badge-danger'}" style="margin-left:auto;">${escapeHtml(l.status)}</span>
          </div>
        `).join('')}
      </div>
    </div>

    <!-- Background Outbox Queue Inspector -->
    <div class="card">
      <div class="card-title">
        <span>📦 Background Outbox Tasks (queue_tasks)</span>
        <span style="font-size:0.8rem; color:var(--muted);">${tasks.length} tasks</span>
      </div>
      ${tasks.length === 0 ? '<p style="color:var(--muted); font-size:0.85rem;">No queue tasks recorded.</p>' : `
        <div style="max-height:360px; overflow-y:auto;">
          <table>
            <thead>
              <tr>
                <th>Task Name</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${tasks.map(t => `
                <tr>
                  <td><code>${escapeHtml(t.taskName)}</code><br><span style="font-size:0.75rem; color:var(--muted);">${escapeHtml(t.lastError || 'No errors')}</span></td>
                  <td><span class="badge ${t.status === 'completed' ? 'badge-ok' : t.status === 'pending' ? 'badge-warn' : 'badge-danger'}">${escapeHtml(t.status)}</span></td>
                  <td>${escapeHtml(t.attempts)}/${escapeHtml(t.maxAttempts)}</td>
                  <td>
                    ${t.status === 'failed' ? `
                      <form method="POST" action="/admin/api/tasks/${escapeHtml(t.id)}/retry" style="display:inline;">
                        <button type="submit" class="btn-sm">↻ Retry</button>
                      </form>
                    ` : '<span style="color:var(--muted); font-size:0.75rem;">-</span>'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  </div>

  <!-- Telephony Audits & Guardrail Breach Security Log -->
  <div class="card">
    <div class="card-title">
      <span>🛡️ Call Audits & Guardrail Security Log</span>
      <span style="font-size:0.8rem; color:var(--muted);">${audits.length} recorded</span>
    </div>
    ${audits.length === 0 ? '<p style="color:var(--muted); font-size:0.85rem;">No call audits recorded yet.</p>' : `
      <table>
        <thead>
          <tr>
            <th>Call SID</th>
            <th>Duration</th>
            <th>Guardrail Breach Detection</th>
            <th>Transcript Preview</th>
            <th>Recording</th>
          </tr>
        </thead>
        <tbody>
          ${audits.map(a => `
            <tr>
              <td><code>${escapeHtml(a.twilioCallSid)}</code></td>
              <td>${escapeHtml(a.durationSeconds)}s</td>
              <td>
                ${a.guardrailViolations && a.guardrailViolations.length > 0 ? `
                  <span class="badge badge-danger">⚠ ${escapeHtml(a.guardrailViolations.join(', '))}</span>
                ` : `
                  <span class="badge badge-ok">✓ No Violations</span>
                `}
              </td>
              <td><div style="max-height:50px; overflow-y:auto; font-size:0.8rem; color:#cbd5e1;">${escapeHtml(a.rawTranscript || 'None')}</div></td>
              <td>
                ${a.recordingUrl ? `<a href="${escapeHtml(a.recordingUrl)}" target="_blank" class="btn-sm">▶ Play</a>` : '<span style="color:var(--muted); font-size:0.75rem;">None</span>'}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `}
  </div>
</body>
</html>`;
}
