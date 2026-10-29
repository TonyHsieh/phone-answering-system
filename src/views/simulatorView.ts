import { Tenant } from '../core/interfaces.js';
import { buildVoiceSystemPrompt, DEFAULT_VOICE_RULES } from '../config/voiceRules.js';

export function renderSimulatorHtml(params: {
  tenant: Tenant;
  adapterMode: string;
  model: string;
}): string {
  const { tenant, adapterMode, model } = params;
  const initialPrompt = buildVoiceSystemPrompt({ businessName: tenant.businessName });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Voice AI Playground & Conversational Tuner | ${tenant.businessName}</title>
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
    .nav { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 1rem; margin-bottom: 1.5rem; }
    .brand { font-size: 1.25rem; font-weight: 700; color: var(--primary); }
    .links a { color: var(--muted); text-decoration: none; font-size: 0.9rem; margin-left: 1rem; }
    .links a.active { color: var(--primary); font-weight: 600; }
    
    .grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 1.5rem; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }

    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1.5rem; display: flex; flex-direction: column; }
    .card-title { font-size: 1.05rem; font-weight: 700; color: var(--primary); margin-bottom: 0.8rem; display: flex; justify-content: space-between; align-items: center; }
    
    /* Chat Box */
    .chat-box { flex: 1; min-height: 400px; max-height: 460px; overflow-y: auto; background: #030712; border: 1px solid var(--border); border-radius: 8px; padding: 1rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .msg { max-width: 85%; padding: 0.65rem 0.9rem; border-radius: 8px; font-size: 0.92rem; line-height: 1.4; }
    .msg-ai { align-self: flex-start; background: #1e293b; color: #f8fafc; border-left: 3px solid var(--primary); }
    .msg-user { align-self: flex-end; background: #0284c7; color: #ffffff; }
    .msg-meta { font-size: 0.7rem; color: var(--muted); margin-bottom: 0.2rem; }
    
    .chat-input-bar { display: flex; gap: 0.5rem; margin-top: 1rem; }
    .chat-input { flex: 1; padding: 0.7rem; background: #030712; border: 1px solid var(--border); border-radius: 6px; color: #fff; font-size: 0.92rem; }
    .btn { padding: 0.7rem 1.2rem; background: var(--primary); color: #030712; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; }
    .btn:hover { filter: brightness(1.1); }
    .btn-secondary { background: var(--surface-accent); color: var(--text); border: 1px solid var(--border); }
    
    .audio-play-btn { background: none; border: 1px solid var(--border); color: var(--primary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.75rem; cursor: pointer; margin-top: 0.4rem; display: inline-flex; align-items: center; gap: 0.3rem; }
    .audio-play-btn:hover { background: rgba(56, 189, 248, 0.1); }

    .tag { display: inline-block; padding: 0.15rem 0.45rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; }
    .tag-live { background: rgba(52, 211, 153, 0.15); color: var(--success); }
    
    .rule-item { padding: 0.5rem 0.75rem; background: rgba(255,255,255,0.03); border-radius: 6px; margin-bottom: 0.5rem; font-size: 0.82rem; }
    .rule-item strong { color: var(--primary); }

    textarea.prompt-editor {
      width: 100%;
      height: 280px;
      background: #030712;
      border: 1px solid var(--border);
      border-radius: 6px;
      color: #38bdf8;
      font-family: monospace;
      font-size: 0.8rem;
      padding: 0.75rem;
      line-height: 1.4;
      resize: vertical;
    }
  </style>
</head>
<body>
  <div class="nav">
    <div class="brand">🎙️ Voice AI Simulator & Tuner &bull; ${tenant.businessName}</div>
    <div class="links">
      <a href="/office">Office Operations Desk</a>
      <a href="/office/simulator" class="active">Voice Playground</a>
      <a href="/admin">Administrator Mode</a>
    </div>
  </div>

  <div class="grid">
    <!-- Chat Simulation Window -->
    <div class="card">
      <div class="card-title">
        <span>🗣️ Live Phone Call Simulator (Zero Phone Calls)</span>
        <button class="btn btn-secondary" style="padding:0.3rem 0.7rem; font-size:0.8rem;" onclick="resetChat()">Reset Call</button>
      </div>
      <p style="color:var(--muted); font-size:0.82rem; margin-bottom:0.75rem;">
        Test conversational turn pacing, tone, and quote data gathering directly in your browser without dialing.
      </p>

      <div class="chat-box" id="chatBox">
        <div class="msg msg-ai">
          <div class="msg-meta">AI Voice Assistant &bull; Greeting</div>
          <div id="greetingText">${DEFAULT_VOICE_RULES.greeting.replace('Apex Home & Lawn Care', tenant.businessName)}</div>
          <button class="audio-play-btn" onclick="playTts(this, document.getElementById('greetingText').innerText)">🔊 Hear Voice</button>
        </div>
      </div>

      <div class="chat-input-bar">
        <input type="text" id="userInput" class="chat-input" placeholder="Type what a caller would say (e.g. 'I need sod installation for my front lawn')..." onkeydown="if(event.key==='Enter') sendMessage()">
        <button class="btn" id="sendBtn" onclick="sendMessage()">Send</button>
      </div>
    </div>

    <!-- Active Voice Rules & Live Prompt Editor -->
    <div class="card">
      <div class="card-title">
        <span>⚙️ Live System Prompt & Rules Tuner</span>
        <span class="tag tag-live">${adapterMode.toUpperCase()} &bull; ${model}</span>
      </div>

      <p style="color:var(--muted); font-size:0.8rem; margin-bottom:0.5rem;">
        You can edit the active system prompt below. Changes apply instantly to your simulation turns:
      </p>

      <textarea id="promptEditor" class="prompt-editor">${initialPrompt}</textarea>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.6rem;">
        <span id="promptStatus" style="font-size:0.75rem; color:var(--success);">✓ Loaded active rules</span>
        <button class="btn btn-secondary" style="padding:0.35rem 0.8rem; font-size:0.8rem;" onclick="resetPrompt()">Reset to Default Rules</button>
      </div>

      <div style="margin-top:1.2rem; border-top:1px solid var(--border); padding-top:1rem;">
        <div style="font-size:0.82rem; font-weight:700; color:var(--primary); margin-bottom:0.4rem;">Where to persist changes permanently in code:</div>
        <ul style="font-size:0.8rem; color:var(--muted); padding-left:1.2rem; line-height:1.5;">
          <li><strong>Voice Persona & Rules:</strong> <code>src/config/voiceRules.ts</code></li>
          <li><strong>Deterministic Guardrails (Discounts):</strong> <code>src/core/guardrails.ts</code></li>
          <li><strong>Pricing & Labor Rates:</strong> <code>db/schema.sql</code> or <code>src/core/quoteEngine.ts</code></li>
          <li><strong>Terminal Simulator:</strong> Run <code>npm run sim</code></li>
        </ul>
      </div>
    </div>
  </div>

  <script>
    const defaultGreeting = "${DEFAULT_VOICE_RULES.greeting.replace('Apex Home & Lawn Care', tenant.businessName)}";
    const defaultPrompt = ${JSON.stringify(initialPrompt)};

    let history = [
      { role: 'assistant', content: defaultGreeting }
    ];

    async function sendMessage() {
      const input = document.getElementById('userInput');
      const text = input.value.trim();
      if (!text) return;

      input.value = '';
      input.disabled = true;
      document.getElementById('sendBtn').disabled = true;

      const chatBox = document.getElementById('chatBox');
      
      // Append user msg
      const userDiv = document.createElement('div');
      userDiv.className = 'msg msg-user';
      userDiv.innerHTML = '<div class="msg-meta" style="color:#e0f2fe;">Caller</div><div>' + escapeHtml(text) + '</div>';
      chatBox.appendChild(userDiv);
      chatBox.scrollTop = chatBox.scrollHeight;

      history.push({ role: 'user', content: text });

      // AI Loading placeholder
      const aiDiv = document.createElement('div');
      aiDiv.className = 'msg msg-ai';
      aiDiv.innerHTML = '<div class="msg-meta">AI Voice Assistant</div><div class="turn-content">Thinking...</div>';
      chatBox.appendChild(aiDiv);
      chatBox.scrollTop = chatBox.scrollHeight;

      const customPrompt = document.getElementById('promptEditor').value;

      try {
        const res = await fetch('/api/simulator/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: history,
            customPrompt: customPrompt
          })
        });
        const data = await res.json();
        
        const aiTextEl = aiDiv.querySelector('.turn-content');
        aiTextEl.textContent = data.reply;
        history.push({ role: 'assistant', content: data.reply });

        // Add TTS audio button
        const btn = document.createElement('button');
        btn.className = 'audio-play-btn';
        btn.innerHTML = '🔊 Hear Voice';
        btn.onclick = () => playTts(btn, data.reply);
        aiDiv.appendChild(btn);

      } catch (err) {
        aiDiv.innerHTML += '<div style="color:var(--danger); font-size:0.8rem;">Error: ' + err.message + '</div>';
      } finally {
        input.disabled = false;
        document.getElementById('sendBtn').disabled = false;
        input.focus();
        chatBox.scrollTop = chatBox.scrollHeight;
      }
    }

    async function playTts(btn, text) {
      const originalText = btn.innerHTML;
      btn.innerHTML = '⏳ Synthesizing...';
      btn.disabled = true;
      try {
        const res = await fetch('/api/simulator/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text })
        });
        const data = await res.json();
        if (data.audioUrl) {
          const audio = new Audio(data.audioUrl);
          await audio.play();
        } else {
          alert('TTS audio synthesis not available: ' + (data.error || 'unknown'));
        }
      } catch (err) {
        alert('Audio synthesis failed: ' + err.message);
      } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
      }
    }

    function resetChat() {
      history = [
        { role: 'assistant', content: defaultGreeting }
      ];
      document.getElementById('chatBox').innerHTML = \`
        <div class="msg msg-ai">
          <div class="msg-meta">AI Voice Assistant &bull; Greeting</div>
          <div id="greetingText">\${defaultGreeting}</div>
          <button class="audio-play-btn" onclick="playTts(this, document.getElementById('greetingText').innerText)">🔊 Hear Voice</button>
        </div>
      \`;
      document.getElementById('userInput').focus();
    }

    function resetPrompt() {
      document.getElementById('promptEditor').value = defaultPrompt;
      const status = document.getElementById('promptStatus');
      status.textContent = '✓ Reset to default rules';
      setTimeout(() => { status.textContent = '✓ Loaded active rules'; }, 2000);
    }

    function escapeHtml(str) {
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
  </script>
</body>
</html>`;
}
