# Farzam Bot v2 — Telegram transport and Muse bridge specification

## Product boundary

- **Farzam Bot v2** is the Telegram transport: authenticated Telegram messages in, agent replies out.
- **Muse** is the reasoning and orchestration layer. It reads event records through the Pip API and calls the tools it is authorized to use.
- **MoneyMap** is the business-network system of record. Muse accesses it through the separate MoneyMap MCP gateway.
- The bot does not contain a MoneyMap service key, does not query MoneyMap directly, and does not make business or financial decisions.

## Security and persistence rules

1. A Telegram sender must be present in the active `employees` allowlist before a business message can be stored.
2. First-login access codes are exchanged only for authorization. The code itself is never written to `events`.
3. Unknown senders, `/start`/`/menu` commands, menu shortcuts and callback queries are control traffic, not business events.
4. The `processed_updates` table stores only Telegram update IDs and processing timestamps. It contains no message text, code, attachment or personal content. `bot_state` stores the numeric high-water mark used by polling recovery.
5. Every event stores the trusted employee name and role snapshot in `authorized_name` and `authorized_role`. Telegram display names are not trusted as the employee identity.
6. Webhook intake fails closed when `TELEGRAM_WEBHOOK_SECRET` is missing or does not match.
7. Pip can send only to an active, authorized employee chat ID. Unknown or inactive recipients receive HTTP 403.
8. The Pip API key, Telegram bot token, webhook secret and MoneyMap MCP key are separate credentials. None belongs in source control or application logs.

## Telegram intake flow

1. Telegram posts an update to `POST /telegram/webhook`.
2. The webhook validates Telegram's secret-token header and acknowledges the request.
3. The handler deduplicates the numeric update ID.
4. Callback queries and control commands are handled before normal message extraction.
5. If the sender is not active, the bot checks the one-time access-code map. A valid code creates/activates an employee record using the configured name and role. No event is created for the code.
6. If the sender is still unknown, the bot asks them to authenticate. No message content is persisted.
7. Only an authenticated employee's business text or attachment is normalized into an event. Grouping, file storage and voice transcription then run as configured.
8. The event carries `authorized_name`, `authorized_role`, Telegram sender ID, chat ID, username, Jalali date and Tehran time.
9. Muse reads the event through the Pip API, processes it and replies through `POST /api/pip/send`.

## Database

### `events`

Stores authenticated business events only. Important fields:

- `telegram_update_id`, `group_id`, `telegram_chat_id`, `telegram_user_id`
- `username`, `sender_name`, `authorized_name`, `authorized_role`
- `kind`, `raw_text`, `caption`, `transcript`, `transcript_status`
- `files`, `message_ids`, `flags`, `status`, `note`
- `received_at_iso`, `date_shamsi`, `time_tehran`

### `employees`

The active allowlist: `telegram_user_id`, configured `name`, `role`, `chat_id`, `active`.

### `processed_updates` and `bot_state`

Deduplication and polling cursor only. These tables intentionally store no Telegram message content.

### `deliveries` and `audit_log`

Record outbound delivery attempts and operational actions.

## Pip API

Base: `<bot>/api/pip`, authenticated with `Authorization: Bearer <PIP_BOT_API_KEY>`.

- `GET /api/pip/health`
- `GET /api/pip/events?status=new&limit=50`
- `GET /api/pip/events/:id`
- `GET /api/pip/events/:id/file/:index`
- `POST /api/pip/events/:id/ack`
- `POST /api/pip/send` — only active employee chat IDs
- `GET /api/pip/employees`, `POST /api/pip/employees`
- `GET /api/pip/audit`

## MoneyMap and Muse contract

- Muse connects to the MoneyMap MCP endpoint directly using a separate bearer key. The Telegram bot never receives that key.
- When Muse creates a task from a Telegram event, it should pass the verified event's `telegram_user_id` as `requester_external_id`, the `authorized_name` as `requester_label`, and `requested_channel: "telegram"`.
- Muse can search the business network, full entity profiles, facts, interactions, sources, market signals and opportunities.
- Muse can create and claim research tasks, record task results, and propose data changes.
- Proposed changes remain pending until an owner/admin approves them in the MoneyMap panel. Only then can Muse execute the approved action.
- In this MVP, all active employees in the bot allowlist share the single `muse.ai` Agent scope. Per-employee MoneyMap permissions and audit attribution are a later hardening step. The bot still preserves the verified employee identity on every event.

See `docs/MONEYMAP_MUSE_BRIDGE.md` for tool names, example flows and setup instructions.

## Deployment and secrets

- Production uses webhook mode and requires `TELEGRAM_WEBHOOK_SECRET`.
- Local development may use `POLLING=true` only when `WEBHOOK_URL` is empty.
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `PIP_BOT_API_KEY` and the MoneyMap MCP key are independently rotated and stored only in their respective service secret stores.
- Never put any of these values in Git, logs, documents or Telegram messages.
