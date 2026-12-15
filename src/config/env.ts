import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_DOMAIN: z.string().default('localhost:3000'),
  
  // Execution & Adapter mode
  ADAPTER_MODE: z.enum(['mock', 'live']).default('mock'),
  TEST_MODE: z.enum(['mock', 'live']).default('mock'),
  
  // Database
  DATABASE_URL: z.string().optional(),
  
  // Production Provider Credentials (optional in mock mode)
  DEEPGRAM_API_KEY: z.string().optional(),
  CARTESIA_API_KEY: z.string().optional(),
  CARTESIA_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),
  
  // Storage & Async
  STORAGE_BUCKET_URL: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  GOOGLE_CALENDAR_CREDENTIALS: z.string().optional(),

  // Portal Auth & Owner Alerting
  ADMIN_PASSWORD: z.string().optional(),
  OWNER_PHONE: z.string().optional(),
  OWNER_EMAIL: z.string().optional(),

  // Permanent Named Cloudflare Tunnel (optional; falls back to Quick Tunnel when unset)
  CLOUDFLARED_TUNNEL_TOKEN: z.string().optional(),
});

export type EnvConfig = z.infer<typeof EnvSchema>;

function parseDotenvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return result;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

export function loadEnv(override: Partial<Record<string, string>> = {}): EnvConfig {
  const fileEnv = parseDotenvFile(path.resolve(process.cwd(), '.env'));
  // Values in .env file explicitly override parent process environment defaults
  const merged = { ...process.env, ...fileEnv, ...override };
  return EnvSchema.parse(merged);
}
