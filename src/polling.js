'use strict';
// Long polling, local dev only. Never run polling and a webhook at the
// same time — Telegram delivers each update to only one of them.
const telegram = require('./telegram');
const { handleConversation } = require('./handlers/conversation');
const { lastProcessedUpdateId } = require('./db');

let offset = 0;
let running = false;
async function pollOnce() {
  const updates = await telegram.getUpdates(offset, 100, 5);
  for (const update of updates) {
    offset = Math.max(offset, update.update_id + 1);
    try { await handleConversation(update); } catch (e) { console.error('[polling] handleConversation failed:', e.message); }
  }
}
async function startPolling() {
  if (running) return;
  running = true;
  // The cursor covers every processed update, including commands and
  // unauthorized senders whose message content is never stored.
  offset = lastProcessedUpdateId() + 1;
  console.log('[polling] long polling started, offset', offset);
  for (;;) {
    try { await pollOnce(); } catch (e) { console.error('[polling] getUpdates failed:', e.message); await new Promise((r) => setTimeout(r, 5000)); }
  }
}
module.exports = { startPolling };
