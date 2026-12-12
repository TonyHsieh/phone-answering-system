import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { buildServer } from '../../src/server.js';
import { ServiceContainer } from '../../src/core/container.js';

interface QaCheck {
  name: string;
  passed: boolean;
  detail: string;
}

function getReportOutPath(): string {
  const idx = process.argv.indexOf('--report-out');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return '.kitchen/evals/reports/live_qa_report.json';
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx];
}

async function replayWebSocketCall(port: number, callIdx: number): Promise<{ ttfbMs: number; audioFrames: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/stream`);
    let startSentAt = 0;
    let ttfbMs = -1;
    let audioFrames = 0;
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (err) reject(err);
      else resolve({ ttfbMs, audioFrames });
    };

    const timer = setTimeout(() => {
      finish(new Error(`WebSocket replay #${callIdx} timed out waiting for greeting audio`));
    }, 3000);

    ws.on('error', (err) => finish(err));

    ws.on('open', () => {
      startSentAt = Date.now();
      ws.send(
        JSON.stringify({
          event: 'start',
          start: { streamSid: `qa_stream_${callIdx}`, callSid: `qa_call_${callIdx}` },
        })
      );
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.event === 'media' && msg.media?.payload) {
          audioFrames += 1;
          if (ttfbMs === -1) {
            ttfbMs = Date.now() - startSentAt;
          }
          if (audioFrames >= 2) {
            ws.send(JSON.stringify({ event: 'stop', streamSid: `qa_stream_${callIdx}` }));
            finish();
          }
        }
      } catch (err: any) {
        finish(err);
      }
    });
  });
}

async function main() {
  const reportOut = getReportOutPath();
  const checks: QaCheck[] = [];
  const ttfbSamples: number[] = [];
  let uncaughtExceptions = 0;

  const onUncaught = () => {
    uncaughtExceptions += 1;
  };
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUncaught);

  const container = ServiceContainer.createMockContainer();
  const server = await buildServer(container);

  try {
    await server.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.server.address() as AddressInfo;
    const port = addr.port;

    // 1. Health endpoint
    const healthRes = await server.inject({ method: 'GET', url: '/healthz' });
    const healthOk = healthRes.statusCode === 200 && JSON.parse(healthRes.body).status === 'ok';
    checks.push({ name: 'healthz', passed: healthOk, detail: `HTTP ${healthRes.statusCode}` });

    // 2. Twilio incoming webhook TwiML + 10-min ceiling
    const twimlRes = await server.inject({
      method: 'POST',
      url: '/voice/incoming',
      headers: { 'content-type': 'application/x-www-form-urlencoded', host: `127.0.0.1:${port}` },
      payload: 'From=%2B15550001234&To=%2B15551234567',
    });
    const twimlOk =
      twimlRes.statusCode === 200 &&
      twimlRes.body.includes('<Stream url="wss://') &&
      twimlRes.body.includes('<Pause length="600"/>');
    checks.push({ name: 'twiml_webhook', passed: twimlOk, detail: `HTTP ${twimlRes.statusCode}` });

    // 3. Replay 3 WebSocket voice sessions & measure p95 TTFB
    for (let i = 1; i <= 3; i++) {
      const { ttfbMs, audioFrames } = await replayWebSocketCall(port, i);
      ttfbSamples.push(ttfbMs);
      checks.push({
        name: `ws_replay_call_${i}`,
        passed: ttfbMs >= 0 && ttfbMs < 1000 && audioFrames >= 2,
        detail: `ttfb=${ttfbMs}ms, frames=${audioFrames}`,
      });
    }

    const p95TtfbMs = percentile95(ttfbSamples);
    checks.push({
      name: 'p95_ttfb_budget',
      passed: p95TtfbMs < 1000,
      detail: `p95=${p95TtfbMs}ms (budget < 1000ms)`,
    });

    checks.push({
      name: 'zero_uncaught_exceptions',
      passed: uncaughtExceptions === 0,
      detail: `uncaught=${uncaughtExceptions}`,
    });

    const passedCount = checks.filter((c) => c.passed).length;
    const allPassed = passedCount === checks.length;
    const report = {
      passed: allPassed,
      score_ratio: Number((passedCount / checks.length).toFixed(4)),
      summary: `${passedCount}/${checks.length} live QA checks passed, p95 TTFB ${p95TtfbMs}ms`,
      details: { p95_ttfb_ms: p95TtfbMs, ttfb_samples_ms: ttfbSamples, checks },
    };

    fs.mkdirSync(path.dirname(reportOut), { recursive: true });
    fs.writeFileSync(reportOut, JSON.stringify(report, null, 2), 'utf8');
    process.stdout.write(`[Voice QA] ${report.summary}\n`);
    await server.close();
    process.exit(allPassed ? 0 : 1);
  } catch (err: any) {
    const report = {
      passed: false,
      score_ratio: 0.0,
      summary: `Voice QA crashed: ${err?.message ?? String(err)}`,
      details: { checks },
    };
    fs.mkdirSync(path.dirname(reportOut), { recursive: true });
    fs.writeFileSync(reportOut, JSON.stringify(report, null, 2), 'utf8');
    await server.close().catch(() => {});
    process.exit(1);
  }
}

main();
