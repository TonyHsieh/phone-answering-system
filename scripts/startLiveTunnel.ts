import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { loadEnv } from '../src/config/env.js';

const TUNNEL_URL_REGEX = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/i;

export function extractTryCloudflareDomain(chunk: string): string | null {
  const match = chunk.match(TUNNEL_URL_REGEX);
  return match ? match[1] : null;
}

export function upsertEnvKey(content: string, key: string, value: string): string {
  const lineRegex = new RegExp(`^${key}=.*$`, 'm');
  if (lineRegex.test(content)) {
    return content.replace(lineRegex, `${key}=${value}`);
  }
  const suffix = content.endsWith('\n') || content.length === 0 ? '' : '\n';
  return `${content}${suffix}${key}=${value}\n`;
}

async function updateTwilioVoiceWebhook(
  accountSid: string,
  authToken: string,
  phoneNumber: string,
  domain: string
): Promise<boolean> {
  const authHeader = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const lookupUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(phoneNumber)}`;
  const lookupRes = await fetch(lookupUrl, { headers: { Authorization: `Basic ${authHeader}` } });
  if (!lookupRes.ok) {
    throw new Error(`Twilio number lookup failed (HTTP ${lookupRes.status})`);
  }

  const data = (await lookupRes.json()) as { incoming_phone_numbers?: Array<{ sid: string }> };
  const phoneSid = data.incoming_phone_numbers?.[0]?.sid;
  if (!phoneSid) {
    throw new Error('Configured Twilio phone number not found in account');
  }

  const voiceUrl = `https://${domain}/voice/incoming`;
  const updateUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/${phoneSid}.json`;
  const body = new URLSearchParams({ VoiceUrl: voiceUrl, VoiceMethod: 'POST' });
  const updateRes = await fetch(updateUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  if (!updateRes.ok) {
    throw new Error(`Twilio VoiceUrl update failed (HTTP ${updateRes.status})`);
  }
  return true;
}

async function main() {
  const env = loadEnv();
  const port = env.PORT || 3000;
  const envPath = path.resolve('.env');
  const children: ChildProcess[] = [];

  const shutdown = () => {
    for (const child of children) {
      if (!child.killed) child.kill('SIGTERM');
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  process.stdout.write(`[Live] Starting Cloudflare Quick Tunnel -> http://localhost:${port}...\n`);
  const tunnel = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(tunnel);

  const domain = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out waiting for trycloudflare.com URL (30s)'));
      }
    }, 30_000);

    const onData = (buf: Buffer) => {
      const found = extractTryCloudflareDomain(buf.toString('utf8'));
      if (found && !settled) {
        settled = true;
        clearTimeout(timeout);
        resolve(found);
      }
    };
    tunnel.stdout?.on('data', onData);
    tunnel.stderr?.on('data', onData);
    tunnel.on('error', (err) => {
      if (!settled) { settled = true; clearTimeout(timeout); reject(err); }
    });
    tunnel.on('exit', (code) => {
      if (!settled) { settled = true; clearTimeout(timeout); reject(new Error(`cloudflared exited (${code})`)); }
    });
  });

  process.stdout.write(`[Live] Tunnel ready: https://${domain}\n`);

  if (fs.existsSync(envPath)) {
    const updated = upsertEnvKey(fs.readFileSync(envPath, 'utf8'), 'PUBLIC_DOMAIN', domain);
    fs.writeFileSync(envPath, updated, 'utf8');
    process.stdout.write(`[Live] Updated .env PUBLIC_DOMAIN=${domain}\n`);
  }

  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER) {
    await updateTwilioVoiceWebhook(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_PHONE_NUMBER, domain);
    process.stdout.write(`[Live] Updated Twilio VoiceUrl -> https://${domain}/voice/incoming (POST)\n`);
  } else {
    process.stdout.write('[Live] Twilio credentials not set in .env; skipped automatic VoiceUrl update.\n');
  }

  process.stdout.write('[Live] Launching Voice Gateway (npm run dev)...\n');
  const gateway = spawn('npm', ['run', 'dev'], { stdio: 'inherit', env: { ...process.env, PUBLIC_DOMAIN: domain } });
  children.push(gateway);
  gateway.on('exit', (code) => {
    if (!tunnel.killed) tunnel.kill('SIGTERM');
    process.exit(code ?? 0);
  });
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((err: any) => {
    process.stderr.write(`[Live] Error: ${err?.message ?? String(err)}\n`);
    process.exit(1);
  });
}
