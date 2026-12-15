import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { loadEnv } from '../src/config/env.js';

const TUNNEL_URL_REGEX = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/i;

export function buildCloudflaredEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized = { ...baseEnv };
  delete sanitized.CLOUDFLARED_TUNNEL_TOKEN;
  return sanitized;
}

export function isLocalPostgresUrl(databaseUrl?: string): boolean {
  if (!databaseUrl) return false;
  try {
    const parsed = new URL(databaseUrl);
    const port = parsed.port || '5432';
    return (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') && port === '5432';
  } catch {
    return false;
  }
}

function isTcpPortOpen(host: string, port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function ensureLocalPostgres(databaseUrl?: string): Promise<void> {
  if (!isLocalPostgresUrl(databaseUrl)) return;
  const pgDataDir = path.resolve('.devenv/state/postgres');
  if (!fs.existsSync(pgDataDir)) return;
  if (await isTcpPortOpen('127.0.0.1', 5432)) return;

  process.stdout.write('[Live] Local PostgreSQL (127.0.0.1:5432) is stopped; starting via pg_ctl...\n');
  const confPath = path.join(pgDataDir, 'postgresql.conf');
  if (fs.existsSync(confPath)) {
    const match = fs.readFileSync(confPath, 'utf8').match(/unix_socket_directories\s*=\s*'([^']+)'/);
    if (match?.[1]) {
      fs.mkdirSync(match[1], { recursive: true });
    }
  }
  fs.rmSync(path.join(pgDataDir, 'postmaster.pid'), { force: true });

  const logPath = path.join(pgDataDir, 'postgres.log');
  const res = spawnSync('pg_ctl', ['-D', pgDataDir, '-l', logPath, 'start'], { encoding: 'utf8' });
  if (res.status === 0) {
    process.stdout.write('[Live] PostgreSQL 16 started on 127.0.0.1:5432.\n');
  } else {
    process.stderr.write(
      `[Live] Warning: Could not auto-start PostgreSQL (${res.error?.message ?? (res.stderr || res.stdout).trim()}). Continuing with memory fallback.\n`
    );
  }
}

export function resolveTunnelMode(
  env: { CLOUDFLARED_TUNNEL_TOKEN?: string; PUBLIC_DOMAIN?: string },
  port: number
):
  | { mode: 'named'; token: string; domain: string; args: string[] }
  | { mode: 'quick'; args: string[] } {
  const token = env.CLOUDFLARED_TUNNEL_TOKEN?.trim();
  const domain = env.PUBLIC_DOMAIN?.trim();
  if (token) {
    if (!domain || domain.startsWith('localhost') || domain.endsWith('.trycloudflare.com')) {
      throw new Error(
        'CLOUDFLARED_TUNNEL_TOKEN is set, but PUBLIC_DOMAIN must be set to your custom hostname (e.g., voice.apexservice.cc).'
      );
    }
    return { mode: 'named', token, domain, args: ['tunnel', 'run', '--token', token] };
  }
  return { mode: 'quick', args: ['tunnel', '--url', `http://localhost:${port}`] };
}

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

  const startTunnelAttempt = () =>
    new Promise<{ tunnel: ChildProcess; domain: string }>((resolve, reject) => {
      const tunnel = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${port}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const logs: string[] = [];
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          if (!tunnel.killed) tunnel.kill('SIGTERM');
          reject(new Error(`Timed out waiting for trycloudflare.com URL (30s)\n${logs.slice(-8).join('\n')}`));
        }
      }, 30_000);

      const onData = (buf: Buffer) => {
        const text = buf.toString('utf8');
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) logs.push(line.trim());
        }
        const found = extractTryCloudflareDomain(text);
        if (found && !settled) {
          settled = true;
          clearTimeout(timeout);
          resolve({ tunnel, domain: found });
        }
      };
      tunnel.stdout?.on('data', onData);
      tunnel.stderr?.on('data', onData);
      tunnel.on('error', (err) => {
        if (!settled) { settled = true; clearTimeout(timeout); reject(err); }
      });
      tunnel.on('exit', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          const tail = logs.slice(-8).join('\n');
          reject(new Error(`cloudflared exited (${code})${tail ? `:\n${tail}` : ''}`));
        }
      });
    });

  await ensureLocalPostgres(env.DATABASE_URL);

  const tunnelConfig = resolveTunnelMode(env, port);
  let tunnel: ChildProcess;
  let domain: string;

  if (tunnelConfig.mode === 'named') {
    domain = tunnelConfig.domain;
    process.stdout.write(`[Live] Starting Named Cloudflare Tunnel -> https://${domain} (http://localhost:${port})...\n`);
    tunnel = spawn('cloudflared', tunnelConfig.args, {
      stdio: 'inherit',
      env: buildCloudflaredEnv(process.env),
    });
    tunnel.on('error', (err) => {
      process.stderr.write(`[Live] Named tunnel error: ${err.message}\n`);
    });
    children.push(tunnel);
  } else {
    process.stdout.write(`[Live] Starting Cloudflare Quick Tunnel -> http://localhost:${port}...\n`);
    let result: { tunnel: ChildProcess; domain: string };
    try {
      result = await startTunnelAttempt();
    } catch (firstErr: any) {
      process.stderr.write(`[Live] Initial tunnel attempt failed (${firstErr?.message?.split('\n')[0]}). Retrying once...\n`);
      result = await startTunnelAttempt();
    }
    tunnel = result.tunnel;
    domain = result.domain;
    children.push(tunnel);

    process.stdout.write(`[Live] Tunnel ready: https://${domain}\n`);

    if (fs.existsSync(envPath)) {
      const updated = upsertEnvKey(fs.readFileSync(envPath, 'utf8'), 'PUBLIC_DOMAIN', domain);
      fs.writeFileSync(envPath, updated, 'utf8');
      process.stdout.write(`[Live] Updated .env PUBLIC_DOMAIN=${domain}\n`);
    }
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
