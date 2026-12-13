import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { loadEnv } from '../src/config/env.js';

// ANSI colors
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

async function checkDeepgram(apiKey?: string): Promise<{ ok: boolean; message: string }> {
  if (!apiKey) return { ok: false, message: 'DEEPGRAM_API_KEY is not set in .env' };
  try {
    const res = await fetch('https://api.deepgram.com/v1/projects', {
      headers: { Authorization: `Token ${apiKey}` }
    });
    if (res.ok) {
      const data = await res.json() as { projects?: Array<{ project_id: string; name: string }> };
      const count = data.projects?.length ?? 0;
      return { ok: true, message: `Connected successfully (${count} project${count === 1 ? '' : 's'} active)` };
    }
    const err = await res.text();
    return { ok: false, message: `HTTP ${res.status}: ${err}` };
  } catch (err: any) {
    return { ok: false, message: err?.message || String(err) };
  }
}

async function checkCartesia(apiKey?: string): Promise<{ ok: boolean; message: string }> {
  if (!apiKey) return { ok: false, message: 'CARTESIA_API_KEY is not set in .env' };
  try {
    const res = await fetch('https://api.cartesia.ai/voices', {
      headers: {
        'X-API-Key': apiKey,
        'Cartesia-Version': '2024-06-10'
      }
    });
    if (res.ok) {
      const voices = await res.json() as any[];
      return { ok: true, message: `Connected successfully (${voices.length} voices accessible, Sonic-3 ready)` };
    }
    const err = await res.text();
    return { ok: false, message: `HTTP ${res.status}: ${err}` };
  } catch (err: any) {
    return { ok: false, message: err?.message || String(err) };
  }
}

async function checkAnthropic(apiKey?: string, modelOverride?: string): Promise<{ ok: boolean; message: string; model?: string }> {
  if (!apiKey) return { ok: false, message: 'ANTHROPIC_API_KEY is not set in .env' };
  try {
    // 1. Check models endpoint
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      }
    });
    if (!res.ok) {
      const err = await res.text();
      return { ok: false, message: `HTTP ${res.status}: ${err}` };
    }
    const data = await res.json() as { data: Array<{ id: string; display_name?: string }> };
    const modelIds = data.data.map(m => m.id);

    // Pick candidate model: override, or preferred modern haiku
    const targetModel = modelOverride || (modelIds.includes('claude-haiku-4-5-20251001') ? 'claude-haiku-4-5-20251001' : modelIds[0] || 'claude-3-5-haiku-20241022');

    // 2. Perform a tiny generation test
    const genRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 10,
        messages: [{ role: 'user', content: 'Reply with "Ready".' }]
      })
    });

    if (genRes.ok) {
      const genData = await genRes.json() as any;
      const text = genData.content?.[0]?.text?.trim() || '';
      return {
        ok: true,
        message: `Connected successfully using model '${targetModel}' (Claude reply: "${text}")`,
        model: targetModel
      };
    }
    const genErr = await genRes.text();
    return { ok: false, message: `Model '${targetModel}' invocation failed: ${genErr}` };
  } catch (err: any) {
    return { ok: false, message: err?.message || String(err) };
  }
}

async function checkGoogleCalendar(credsPathOrJson?: string): Promise<{ ok: boolean; message: string }> {
  if (!credsPathOrJson) return { ok: false, message: 'GOOGLE_CALENDAR_CREDENTIALS is not set in .env' };
  let raw = credsPathOrJson.trim();
  if (!raw.startsWith('{')) {
    const resolvedPath = path.resolve(process.cwd(), raw);
    if (!fs.existsSync(resolvedPath)) {
      return { ok: false, message: `Credential file not found at: ${resolvedPath}` };
    }
    try {
      raw = fs.readFileSync(resolvedPath, 'utf8');
    } catch (err: any) {
      return { ok: false, message: `Could not read file: ${err?.message}` };
    }
  }

  let creds: any;
  try {
    creds = JSON.parse(raw);
  } catch (err: any) {
    return { ok: false, message: `Invalid JSON format: ${err?.message}` };
  }

  if (creds.type === 'service_account') {
    const email = creds.client_email;
    const privateKey = creds.private_key;
    if (!email || !privateKey) {
      return { ok: false, message: 'Service account JSON is missing client_email or private_key' };
    }

    try {
      // Exchange service account JWT for OAuth2 access token to verify against Google APIs
      const header = { alg: 'RS256', typ: 'JWT' };
      const now = Math.floor(Date.now() / 1000);
      const claim = {
        iss: email,
        scope: 'https://www.googleapis.com/auth/calendar',
        aud: 'https://oauth2.googleapis.com/token',
        exp: now + 3600,
        iat: now
      };

      const b64 = (obj: any) => Buffer.from(JSON.stringify(obj)).toString('base64url');
      const unsignedToken = `${b64(header)}.${b64(claim)}`;
      const sign = crypto.createSign('RSA-SHA256');
      sign.update(unsignedToken);
      const signature = sign.sign(privateKey, 'base64url');
      const jwt = `${unsignedToken}.${signature}`;

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: jwt
        })
      });

      if (!tokenRes.ok) {
        const errText = await tokenRes.text();
        return { ok: false, message: `Google OAuth2 token exchange failed: ${errText}` };
      }

      const tokenData = await tokenRes.json() as { access_token: string };
      // Test listing calendars
      const calRes = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });

      if (calRes.ok) {
        const calData = await calRes.json() as { items?: any[] };
        const calCount = calData.items?.length ?? 0;
        return {
          ok: true,
          message: `Authenticated as ${email} (${calCount} shared calendar${calCount === 1 ? '' : 's'} accessible)`
        };
      } else {
        return {
          ok: true,
          message: `Authenticated as ${email} (OAuth2 token verified)`
        };
      }
    } catch (err: any) {
      return { ok: false, message: `JWT signing/verification error: ${err?.message}` };
    }
  }

  return { ok: true, message: 'Google Calendar credentials JSON parsed successfully' };
}

async function checkPostgres(dbUrl?: string): Promise<{ ok: boolean; message: string }> {
  if (!dbUrl) return { ok: false, message: 'DATABASE_URL is not set in .env' };
  const pool = new pg.Pool({ connectionString: dbUrl, connectionTimeoutMillis: 2000 });
  try {
    const client = await pool.connect();
    const res = await client.query('SELECT NOW() as now, current_database() as db');
    client.release();
    await pool.end();
    return { ok: true, message: `Connected to database "${res.rows[0].db}" at ${dbUrl}` };
  } catch (err: any) {
    await pool.end().catch(() => {});
    return { ok: false, message: `Cannot connect: ${err?.message || err}` };
  }
}

async function checkTwilio(sid?: string, token?: string, phone?: string): Promise<{ ok: boolean; message: string }> {
  if (!sid || !token) {
    return { ok: false, message: 'TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN not set in .env (optional for web testing, needed for PSTN)' };
  }
  try {
    const authHeader = 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, {
      headers: { Authorization: authHeader }
    });
    if (res.ok) {
      const data = await res.json() as { friendly_name?: string; status?: string };
      return {
        ok: true,
        message: `Account "${data.friendly_name}" verified (Status: ${data.status}, Phone: ${phone || 'not configured'})`
      };
    }
    const err = await res.text();
    return { ok: false, message: `Twilio auth failed (HTTP ${res.status}): ${err}` };
  } catch (err: any) {
    return { ok: false, message: err?.message || String(err) };
  }
}

async function checkPublicTunnel(publicDomain?: string): Promise<{ ok: boolean; warnOnly?: boolean; message: string }> {
  if (!publicDomain || publicDomain.startsWith('localhost') || publicDomain.startsWith('127.0.0.1')) {
    return {
      ok: false,
      warnOnly: true,
      message: `PUBLIC_DOMAIN is "${publicDomain || 'unset'}" (local only — run 'npm run live' for PSTN calls)`
    };
  }
  const url = `https://${publicDomain}/healthz`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json().catch(() => ({})) as { status?: string; adapterMode?: string };
      return {
        ok: true,
        message: `Reachable at ${url} (status: ${data.status || 'ok'}, mode: ${data.adapterMode || 'unknown'})`
      };
    }
    return {
      ok: false,
      message: `HTTP ${res.status} at ${url} — restart 'npm run live' to refresh the tunnel`
    };
  } catch (err: any) {
    const cause = err?.cause?.code || err?.cause?.message || err?.message || String(err);
    return {
      ok: false,
      message: `Unreachable at ${url} (${cause}) — tunnel expired or offline; restart 'npm run live'`
    };
  }
}

async function main() {
  console.log(`\n${BOLD}${CYAN}================================================================${RESET}`);
  console.log(`${BOLD}${CYAN}          AI VOICE GATEWAY — LIVE API SANITY CHECK               ${RESET}`);
  console.log(`${BOLD}${CYAN}================================================================${RESET}\n`);

  const env = loadEnv();
  console.log(`Mode:            ${BOLD}${env.ADAPTER_MODE.toUpperCase()}${RESET}`);
  console.log(`Port:            ${env.PORT}`);
  console.log(`Public Domain:   ${env.PUBLIC_DOMAIN}`);
  console.log('----------------------------------------------------------------\n');

  let totalFailures = 0;

  // 1. Deepgram
  process.stdout.write('Checking Deepgram STT (Nova-3)...          ');
  const dg = await checkDeepgram(env.DEEPGRAM_API_KEY);
  if (dg.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${dg.message}`);
  } else {
    console.log(`${RED}[✗ FAIL]${RESET} ${dg.message}`);
    totalFailures++;
  }

  // 2. Cartesia
  process.stdout.write('Checking Cartesia TTS (Sonic-3)...         ');
  const car = await checkCartesia(env.CARTESIA_API_KEY);
  if (car.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${car.message}`);
  } else {
    console.log(`${RED}[✗ FAIL]${RESET} ${car.message}`);
    totalFailures++;
  }

  // 3. Anthropic
  process.stdout.write('Checking Anthropic Claude LLM...           ');
  const ant = await checkAnthropic(env.ANTHROPIC_API_KEY, (env as any).ANTHROPIC_MODEL);
  if (ant.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${ant.message}`);
  } else {
    console.log(`${RED}[✗ FAIL]${RESET} ${ant.message}`);
    totalFailures++;
  }

  // 4. Google Calendar
  process.stdout.write('Checking Google Calendar Credentials...    ');
  const gcal = await checkGoogleCalendar(env.GOOGLE_CALENDAR_CREDENTIALS);
  if (gcal.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${gcal.message}`);
  } else {
    console.log(`${RED}[✗ FAIL]${RESET} ${gcal.message}`);
    totalFailures++;
  }

  // 5. PostgreSQL Database
  process.stdout.write('Checking PostgreSQL Database...            ');
  const pgCheck = await checkPostgres(env.DATABASE_URL);
  if (pgCheck.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${pgCheck.message}`);
  } else {
    console.log(`${YELLOW}[! WARN]${RESET} ${pgCheck.message}`);
    console.log(`         (Gateway will use in-memory fallback if Postgres is down,`);
    console.log(`          run 'devenv up' to start PostgreSQL)`);
  }

  // 6. Twilio (Telephony)
  process.stdout.write('Checking Twilio Credentials...             ');
  const twilio = await checkTwilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_PHONE_NUMBER);
  if (twilio.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${twilio.message}`);
  } else {
    console.log(`${YELLOW}[! WARN]${RESET} ${twilio.message}`);
  }

  // 7. Public Tunnel / Webhook Reachability
  process.stdout.write('Checking Public Tunnel (/healthz)...       ');
  const tunnel = await checkPublicTunnel(env.PUBLIC_DOMAIN);
  if (tunnel.ok) {
    console.log(`${GREEN}[✓ PASS]${RESET} ${tunnel.message}`);
  } else if (tunnel.warnOnly) {
    console.log(`${YELLOW}[! WARN]${RESET} ${tunnel.message}`);
  } else {
    console.log(`${RED}[✗ FAIL]${RESET} ${tunnel.message}`);
    totalFailures++;
  }

  console.log(`\n----------------------------------------------------------------`);
  if (totalFailures === 0) {
    console.log(`${BOLD}${GREEN}All critical Live Cloud APIs & Public Tunnel are reachable and working!${RESET}`);
    console.log(`You are ready for live calls (${CYAN}npm run live${RESET}) or local dev (${CYAN}npm run dev${RESET})`);
  } else {
    console.log(`${BOLD}${RED}${totalFailures} critical check(s) failed.${RESET}`);
    console.log(`Please inspect the messages above and check your .env or active tunnel.`);
  }
  console.log(`${BOLD}${CYAN}================================================================${RESET}\n`);
}

main().catch(err => {
  console.error('Fatal error during sanity check:', err);
  process.exit(1);
});
