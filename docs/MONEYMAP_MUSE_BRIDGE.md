# MoneyMap × Muse × Telegram — Integration contract

## Architecture

```text
Authorized Telegram employee
          |
          v
   Farzam Bot v2
   - access-code / employee allowlist
   - stores authenticated events only
   - Pip API key protects its API
          |
          v
       Muse Agent
   - reads event via Pip API
   - reasons, researches and plans
   - calls MoneyMap MCP with its own key
          |
          v
   MoneyMap Edge Function
   - workspace-scoped reads
   - task queue and execution audit
   - proposal-first writes
          |
          v
   MoneyMap Supabase
   - entities, people, organizations
   - relationships, contacts, sectors
   - facts, sources, citations
   - interactions, signals, opportunities
   - agent runs and approval actions
```

The Telegram bot is deliberately a thin transport. It must not hold the MoneyMap service credential or connect directly to the MoneyMap database.

## MCP endpoint

`https://vybnumkdodmxzyeugbuz.supabase.co/functions/v1/moneymap-mcp`

- Transport: Streamable HTTP, stateless MCP revision `2026-07-28`
- Authentication: `Authorization: Bearer <MONEYMAP_MCP_API_KEY>`
- The key is random and high entropy; only its SHA-256 hash is stored in `public.agent_credentials`.
- The endpoint is not a browser API. Requests carrying an `Origin` header are rejected by default.
- Supabase Edge Function JWT verification is disabled because the gateway authenticates the dedicated MCP credential itself. Never replace this with an anonymous, unauthenticated route.

## Available tools

### Read the workspace

- `search_network`: organization/person search by name, aliases, key people, ecosystem role, facts, allowed contacts, sector and country.
- `get_entity_profile`: full profile, source links, citations, relationships, contact permissions, interactions, classifications, sectors, locations and facts.
- `search_entity_facts`: source-backed structured facts and verification status.
- `search_interactions`: meetings, calls, messages, introductions, visits and follow-up actions.
- `search_market_signals`: supply/demand signals and validation state.
- `search_market_opportunities`: opportunity hypotheses, evidence, linked entities and next steps.
- `search_sources`: source metadata and URLs.

### Agent work queue

- `create_research_task`: enqueue research or enrichment work.
- `claim_next_agent_task`: atomically claim the oldest queued task for Muse.
- `list_agent_tasks`: view Muse's tasks.
- `complete_agent_task`: save the result or failure.

### Data entry

- `propose_entity_update`: propose one of:
  - `create_entity` — create a new person or organization after approval.
  - `add_key_person`
  - `add_ecosystem_role`
  - `link_source`
  - `add_entity_fact`
- `execute_approved_action`: execute only a proposal already approved by a MoneyMap owner/admin.

No arbitrary SQL tool exists. No proposal is executed just because Muse created it.

## Telegram event attribution

When Muse receives an event from `GET /api/pip/events`, it should use these trusted fields:

- `authorized_name`: the configured employee name from the bot allowlist.
- `authorized_role`: the configured role.
- `telegram_user_id`: stable external requester ID.
- `telegram_chat_id`: reply destination.
- `id`: event identifier.

For a Telegram-originated task, pass:

- `requested_channel: "telegram"`
- `requester_external_id: String(telegram_user_id)`
- `requester_label: authorized_name`

Muse should reply through the Pip API, not directly through Telegram's Bot API.

## Example task lifecycle

1. An authorized employee sends: «درباره شرکت‌های فعال در صادرات زعفران افغانستان تحقیق کن».
2. Bot stores the event with verified employee context.
3. Muse reads the event and calls `create_research_task`.
4. Muse calls `claim_next_agent_task`, researches using appropriate sources and searches existing MoneyMap records first.
5. Muse proposes new entities, key people, ecosystem roles, facts and citations using `propose_entity_update`.
6. The owner/admin reviews the proposals in the MoneyMap Agent Center.
7. After approval, Muse calls `execute_approved_action`.
8. Muse completes the task and replies in Telegram with a concise Persian summary, sources and verification caveats.

## MVP security boundary

- The bot allowlist is the Telegram admission control.
- The single `muse.ai` credential has workspace-scoped scopes. All currently active bot employees share those scopes in this MVP.
- Per-employee MoneyMap roles and granular scopes are not yet implemented.
- Reads exclude confidential/restricted entity data and restricted sources.
- Contact records include permission state; `do_not_contact` and unknown permission must never be treated as permission to outreach.
- Writes are stored as unverified/internal and require owner/admin approval.
- The MCP key stays with Muse and is never placed in the Telegram bot's environment.

## Operational checklist

- [ ] Configure the MCP URL and one-time bearer key in Muse's server-side MCP connector.
- [ ] Confirm `server/discover` reports protocol `2026-07-28`.
- [ ] Confirm `tools/list` exposes the expected tools.
- [ ] Run a read-only query from Muse before enabling Telegram task creation.
- [ ] Send one test Telegram question from an authorized employee.
- [ ] Confirm requester name and Telegram ID appear on the created task.
- [ ] Create one test proposal and verify it remains pending.
- [ ] Approve it in MoneyMap, then execute it from Muse.
- [ ] Confirm the result appears in the entity profile and the execution log records the tool call.
