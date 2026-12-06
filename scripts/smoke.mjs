// Smoke test for Farzam Bot v2. Uses a throwaway database and no Telegram
// token. Verifies authorization-before-persistence, access-code privacy,
// trusted sender metadata, webhook secret enforcement and recipient allowlist.
// Usage: npm test
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farzam-bot-v2-'));
const dbPath = path.join(dir, 'bot.db');
const port = 3199;
const key = 'test-pip-key';
const webhookSecret = 'test-webhook-secret';
const base = `http://127.0.0.1:${port}`;
let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures += 1;
}
async function req(p, opts = {}) {
  const res = await fetch(base + p, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
  return { status: res.status, json, text };
}
const server = spawn('node', ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(port),
    DATABASE_URL: dbPath,
    PIP_BOT_API_KEY: key,
    TELEGRAM_WEBHOOK_SECRET: webhookSecret,
    TELEGRAM_ACCESS_CODES_JSON: JSON.stringify({ 'qa-code-2026': { name: 'QA Test', role: 'admin' } }),
    POLLING: 'false',
  },
  stdio: 'pipe',
});
let out = '';
server.stdout.on('data', (d) => { out += d; });
server.stderr.on('data', (d) => { out += d; });
const sleep = (ms = 350) => new Promise((resolve) => setTimeout(resolve, ms));
const auth = { headers: { Authorization: `Bearer ${key}` } };
const webhookHeaders = { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret };
async function postUpdate(update) {
  return req('/telegram/webhook', { method: 'POST', headers: webhookHeaders, body: JSON.stringify(update) });
}
try {
  let up = false;
  for (let i = 0; i < 50; i += 1) {
    try { const r = await req('/health'); if (r.status === 200) { up = true; break; } } catch (_) { /* not up yet */ }
    await sleep(200);
  }
  check('health', up);
  const h = await req('/health');
  check('health reports database ok', h.json && h.json.database === true, JSON.stringify(h.json));
  check('health reports telegram not configured in test', h.json && h.json.telegram_configured === false);

  const noAuth = await req('/api/pip/events');
  check('Pip API without key is 401 or 503', [401, 503].includes(noAuth.status), String(noAuth.status));
  const events0 = await req('/api/pip/events', auth);
  check('Pip events list is empty at start', events0.status === 200 && Array.isArray(events0.json) && events0.json.length === 0);

  const missingWebhookSecret = await req('/telegram/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update_id: 900000, message: { message_id: 1, from: { id: 999 }, chat: { id: 999 }, text: 'must be rejected' } }),
  });
  check('webhook without Telegram secret is rejected', missingWebhookSecret.status === 401, String(missingWebhookSecret.status));

  // Unknown senders are not persisted.
  const unknown = await postUpdate({
    update_id: 900001,
    message: { message_id: 11, from: { id: 999, first_name: 'Unknown' }, chat: { id: 999 }, text: 'سؤال محرمانه ناشناس' },
  });
  check('unknown sender webhook is acknowledged', unknown.status === 200);
  await sleep();
  const afterUnknown = await req('/api/pip/events', auth);
  check('unknown sender message is not persisted', afterUnknown.json.length === 0, JSON.stringify(afterUnknown.json));

  // The first-login access code authorizes the user but is never stored as an event.
  const firstLogin = await postUpdate({
    update_id: 900002,
    message: { message_id: 12, from: { id: 123, first_name: 'Untrusted Telegram Display' }, chat: { id: 123 }, text: 'qa-code-2026' },
  });
  check('first-login access code webhook is acknowledged', firstLogin.status === 200);
  await sleep();
  const employees = await req('/api/pip/employees', auth);
  const qaEmployee = Array.isArray(employees.json) && employees.json.find((x) => x.telegram_user_id === 123);
  check('valid access code creates an active employee', Boolean(qaEmployee && qaEmployee.active === 1), JSON.stringify(qaEmployee));
  const afterCode = await req('/api/pip/events', auth);
  check('first-login access code is not persisted', afterCode.json.length === 0, JSON.stringify(afterCode.json));

  // Authenticated free text is persisted with the verified employee context.
  const message = {
    update_id: 900003,
    message: { message_id: 13, from: { id: 123, first_name: 'Untrusted Telegram Display' }, chat: { id: 123 }, text: 'سؤال آزمایشی درباره شبکه تجاری' },
  };
  const accepted = await postUpdate(message);
  check('authorized message webhook is acknowledged', accepted.status === 200);
  await sleep();
  const events1 = await req('/api/pip/events', auth);
  check('authorized webhook created one event', events1.status === 200 && events1.json.length === 1, JSON.stringify(events1.json));
  const ev = events1.json[0];
  check('event keeps raw text only', ev && ev.raw_text === 'سؤال آزمایشی درباره شبکه تجاری');
  check('event uses configured employee name, not Telegram display name', ev && ev.authorized_name === 'QA Test', ev && ev.authorized_name);
  check('event includes trusted employee role', ev && ev.authorized_role === 'admin', ev && ev.authorized_role);
  check('event has Jalali date', Boolean(ev && ev.date_shamsi));

  await postUpdate(message);
  await sleep();
  const events2 = await req('/api/pip/events', auth);
  check('duplicate Telegram update is ignored', events2.json.length === 1);

  // Commands and callbacks are control traffic, not business events.
  await postUpdate({
    update_id: 900004,
    message: { message_id: 14, from: { id: 123, first_name: 'Untrusted Telegram Display' }, chat: { id: 123 }, text: '/start' },
  });
  await postUpdate({
    update_id: 900005,
    callback_query: { id: 'qa-callback', from: { id: 999 }, message: { message_id: 15, chat: { id: 999 } }, data: '📊 گزارش مالی' },
  });
  await sleep();
  const afterControl = await req('/api/pip/events', auth);
  check('commands and callback queries do not create business events', afterControl.json.length === 1);

  const ack = await req(`/api/pip/events/${ev.id}/ack`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'done', note: 'smoke' }),
  });
  check('ack marks event done', ack.status === 200 && ack.json && ack.json.status === 'done');

  const badSend = await req('/api/pip/send', {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: 'not-a-number', text: 'hi' }),
  });
  check('send with a username-like chat_id is 400', badSend.status === 400);

  const unauthorizedSend = await req('/api/pip/send', {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: 999, text: 'hi' }),
  });
  check('send to a non-employee chat is blocked', unauthorizedSend.status === 403);

  const noTokenSend = await req('/api/pip/send', {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: 123, text: 'hi' }),
  });
  check('send to an active employee fails cleanly without a Telegram token', noTokenSend.status === 502, String(noTokenSend.status));
} finally {
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? 'smoke: all passed' : `smoke: ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
