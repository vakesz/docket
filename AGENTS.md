# Docket — contract for human and AI contributors

This file is the load-bearing reference for anyone (or anything) editing the codebase. It captures invariants that aren't visible from a single grep — architecture rules enforced by tests, the proposal-first mutation pattern, and conventions the wider tooling depends on. Read it before making non-trivial changes.

## Project Snapshot

- **Next.js 16 App Router** + **tRPC v11** + **Drizzle ORM** + **Postgres 16** + **NextAuth v5**, running on **Node 22** with **pnpm 9**. One Node process serves the SSR pages (`src/app/`), the SPA-style React UI (`src/ui/`), the tRPC API at `/api/trpc/*` (`src/server/routers/`), and the SSE chat stream at `/api/projects/:id/conversations/:id/stream` (`src/app/api/`).
- **Layered ports-and-adapters.** Surfaces in `src/app/` and `src/ui/`. Canonical types in `src/core/`. Orchestration in `src/server/<feature>/` and `src/agent/`. Adapters in `src/providers/{github,azure-devops}/`, `src/server/secrets/`, `src/db/client.ts`, `src/server/logger.ts`.
- **Multi-provider.** Built-ins: `github`, `azure_devops`. Specs registered in `src/server/provider-registry.ts`; concrete instances built per-user via `src/server/providers/build.ts` (work-item) and `src/server/providers/auth-build.ts` (NextAuth sign-in).
- **Postgres-backed cache.** The provider stays the source of truth; `Item` rows in Postgres cache what the user has seen for instant filter/search. Memory, prompts, MCP server configs, settings, and the audit log all live in the same DB.
- **Project-scoped runtime.** One project per provider scope. Per-project: memory, sources, MCP fleet, default LLM, saved views.
- **Role-split LLM providers.** `LlmProvider` rows carry a `role` field (`chat` | `guardrail`). The agent loop picks the `chat` provider; the guardrail pipeline picks the `guardrail` provider, enabling a cheaper/faster model for safety checks without affecting the main chat model.
- Primary safety property: **proposal-first mutation**. Stage a `Proposal`, render a diff, require explicit confirmation before any provider write or memory mutation.
- **Recommendation contract.** Docket is a ticket recommendation engine, not a coding agent — it never branches, commits, or opens PRs. Four named recommendation modes (likely-resolved, incomplete-info, duplicate / related, short illustrative code examples) are project-toggleable under `recommendations.*` in the settings catalog. The `close_duplicate` `TransitionIntent` exists for the duplicate mode. A deterministic post-processor (`src/agent/post/code-snippet-cap.ts`) trims code blocks past the project's caps before assistant replies persist or staged comment / description bodies land in `Proposal` rows.
- **Cleaned-by-default `web_fetch`.** HTML responses pulled by the agent are stripped of head/script/style/noscript/iframe/svg + comments and converted to markdown via Turndown before reaching the model — saves context tokens and keeps inline assets out of reasoning. The agent can opt out per call with `raw: true`. Implementation in `src/agent/tools/web-fetch-clean.ts`; cleanup outcome (success / fallback reason / cleaned byte count) is recorded on each `WebFetchEvent`.

## Commands

```bash
corepack enable                         # one-time; activates the pinned pnpm version
pnpm install
cp .env.example .env.local              # at minimum: DATABASE_URL, AUTH_SECRET, plus DEV_* seeds
pnpm dev                                # predev: bin/db-migrate.ts + bin/bootstrap-providers.ts, then next dev (Turbopack)

pnpm build                              # next build
pnpm start                              # next start (production)
pnpm check                              # biome + tsc + vitest run
pnpm test                               # vitest run (full suite)
pnpm test:watch                         # vitest in watch mode

pnpm db:up                              # docker compose up -d --wait db (idempotent; skip if pointing at a remote DB)
pnpm db:down                            # docker compose stop db (preserves the volume)
pnpm db:generate                        # diff schema vs migrations, emit a new SQL file in drizzle/
pnpm db:migrate                         # apply pending migrations against $DATABASE_URL
pnpm db:check                           # validate the migration set (no broken FKs / orphaned indexes)
pnpm db:studio                          # browse the DB

# Self-host stack
docker compose up -d                    # start Postgres + app
docker compose logs -f app
docker compose down                     # stop (data persists)
docker compose down -v                  # stop + wipe the database volume
bin/generate-secrets.sh                 # mint AUTH_SECRET + SECRETS_KEY into .env
```

## Non-Negotiable Rules

1. **Routers must not import concrete provider modules.** `src/server/<feature>/router.ts` and `src/server/routers/*` go through `getProviderSpec` + `buildProviderForUser` only. The only files allowed to import `@/providers/<name>/...` are: sibling files inside the same provider package, `src/server/provider-registry.ts`, `src/server/providers/build.ts`, `src/server/providers/auth-build.ts`, and the provider's own arch tests. Enforced by `src/__arch__/no-router-provider-import.test.ts`.
2. **Translate provider-native kinds and states at the boundary.** The rest of the app runs on canonical enums in `src/core/types.ts` (`ItemKind`, `ItemState`, `TransitionIntent`). Translation lives in each provider's `state-map.ts` (`src/providers/{github,azure-devops}/state-map.ts`).
3. **Provider write methods are called from exactly one place.** `src/server/proposals/executor.ts` (`confirmProposal`) is the sole caller of `.transition(`, `.patchDescription(`, `.uploadAttachment(`, `.addComment(`, `.createItem(`, `.setTags(`, `.addReaction(`, and `.removeReaction(`. Enforced by `src/__arch__/no-provider-write-leak.test.ts` — a regex scan that ignores the executor itself and the concrete provider implementations.
4. **Every write is proposal-first.** Build a `Proposal` row via `src/server/proposals/builders.ts`, render a diff via `src/server/proposals/diff.ts`, then dispatch through `confirmProposal`. The `proposalsRouter` (`src/server/proposals/router.ts`) is the only HTTP entry point for confirmation. UI-initiated, agent-initiated, and HTTP-initiated writes all share this path — there is no fast lane.
5. **Agent mutating tools only stage proposals.** `src/agent/tools/mutating.ts` (provider mutations) and `src/agent/tools/memory-mutating.ts` (memory mutations) build proposal rows and return their ids. They never call provider methods or `db.memory.*` writes directly. The human still confirms via the chat UI before `confirmProposal` runs.
6. **Project sources are read-only for the agent.** The agent gets `list_sources` / `read_source` / `search_sources` only (`src/agent/tools/source.ts`). Source writes are human-driven through the sources router (`src/server/sources/router.ts`). Enforced by `src/__arch__/no-source-mutation-tools.test.ts`.
7. **LLM vendor SDKs stay quarantined to the adapter layer.** Each vendor SDK is imported only by its own adapter: `openai` by `src/agent/llm/openai.ts`, `@anthropic-ai/sdk` by `src/agent/llm/anthropic.ts`; future vendors land alongside them. The guardrail LLM-judge (`src/agent/guardrail/llm-judge.ts`) talks to a vendor-neutral `JudgeClient` that the adapters provide. The agent loop and the rest of the codebase talk to vendor-neutral interfaces so swapping providers doesn't ripple. Enforced by `src/__arch__/no-llm-vendor-leak.test.ts`.
8. **Octokit stays inside the GitHub provider.** Only `src/providers/github/**` may import `@octokit/*`. Same idea as the LLM rule, enforced by `src/__arch__/no-octokit-leak.test.ts`.
9. **Audit writes only from the proposal executor (or `src/server/audit/log.ts` for non-proposal events).** `db.insert(audits)` and `tx.insert(audits)` are called from `src/server/proposals/executor.ts:recordAudit` and the small set of helpers in `src/server/audit/log.ts` — nowhere else. The trail is append-only: only the same allowlisted files may `update(audits)` or `delete(audits)`, and the only legitimate caller is `pruneAuditOlderThan` (a retention sweep driven by an operator setting). Enforced by `src/__arch__/no-audit-write-leak.test.ts`.
10. **Keep the prompt prefix byte-stable.** No timestamps, usernames, view labels, or other runtime-only text in the system+ticket-snapshot prefix. OpenAI's prompt cache (the only adapter wired today) hashes the request prefix automatically and collapses on the slightest drift. Other vendors take different shapes — Anthropic uses explicit `cache_control` breakpoints, Bedrock has its own — but byte-stability is the broadest precondition: every cache mechanism we've seen rewards it, none penalize it. The prefix is built in `src/agent/prompt.ts` and passed through `src/agent/loop.ts`. Per-turn dynamic content (recent messages, tool results) lives _after_ the prefix.
11. **Preserve agent tool registration order.** The ordered tool schema list is part of the prompt-cache key. Current order (`src/agent/tools/registry.ts:TOOL_ORDER`):
    1. readonly: items → PRs → commits/CI (`readonly.ts`)
    2. links (`links.ts`)
    3. memory readonly, project-scoped (`memory.ts`)
    4. source readonly, project-scoped (`source.ts`)
    5. MCP, project-scoped, dynamically populated (`@/agent/mcp/tools`) — stripped in read-only
    6. mutating provider tools (`mutating.ts`) — stripped in read-only. Order: `propose_transition`, `propose_description_patch`, `propose_comment`, `propose_new_item`, `propose_item_tags`. Reactions are intentionally UI-only (no agent tool) — they're conversational signals between humans, not work the agent should be doing.
    7. memory mutations (`memory-mutating.ts`) — stripped in read-only
    8. out-of-band: `ask_user_question` (`question.ts`) — the loop dispatches it specially but it's still a registered tool
    9. `web_fetch` (`web-fetch.ts`) — read-only network tool, gated by per-project `web-fetch.enabled`. HTML responses are converted to cleaned markdown by default (head/script/style/comments stripped, relative links resolved); the agent can pass `raw: true` to skip cleaning when the cleaned output looks wrong. Cleaning lives in `web-fetch-clean.ts` (jsdom + Turndown). Pinned after `ask_user_question` so toggling its presence doesn't shift any earlier tool's slot.
    10. discovery (`discovery.ts`) — read-only tools added after the original cohort (`search_items`, `list_audit_log`, `get_pull_request_diff`, `search_code`, `search_pull_requests`). Pinned at the tail so introducing more later doesn't shift any earlier tool's slot.

    Pinned by `src/__arch__/tool-registration-order.test.ts`. Reorder = invalidate every open conversation's prompt cache.
12. **Postgres `Item` rows are a cache, not the system of record.** Sync runs from the provider into Postgres (`src/server/sync/...`); confirmed writes refresh the cached row from the response inside `confirmProposal`.
13. **No hidden runtime singletons.** Pass `db`, `session`, `projectId`, `userId`, the resolved provider through tRPC context (`src/server/trpc.ts`) and per-request handles. Two deliberate, `globalThis`-stashed exceptions: the Drizzle client (`src/db/client.ts`) and the server-side sync scheduler (`src/server/sync/scheduler.ts`). Both are out-of-band by design — neither is consulted from request handlers as state — and both stash on `globalThis` so Next.js HMR doesn't leak duplicates. The scheduler runs one incremental sync per project on the cadence configured by the project's `sync.interval-seconds` setting; it replaces the per-tab client polling that used to live in `useBackgroundSync`.
14. **Read-only mode blocks every mutation entry point and strips mutating tools.** The `app.read-only` global Setting flips system-wide. Every mutating procedure derives from `mutationProcedure` (`src/server/trpc.ts`), which runs `enforceReadWrite` to refuse with `FORBIDDEN`. The agent registry strips groups (5)–(7) when `readOnly` is true (`src/agent/tools/registry.ts:buildToolRegistry`).
15. **Project switches must rebuild the agent.** Tool closures bind to `(projectId, userId)` at registry-build time. Switching projects means building a fresh registry — not mutating an existing one — so a stale closure can't leak data across projects.
16. **Secrets at rest are AES-256-GCM-encrypted with `SECRETS_KEY`.** Wire format `enc:v1:<iv>:<ct+tag>`, implemented in `src/server/secrets/encryption.ts`. `SECRETS_KEY` is required: `encryptSecret` throws without it, and `decryptSecret` rejects any payload missing the `enc:v1:` prefix. Rotating `SECRETS_KEY` requires re-encrypting every row that uses it.

## tRPC Procedure Layers

`src/server/trpc.ts` exports a stack of progressively-stricter procedures. Pick the weakest one that fits — they compose left-to-right.

| Procedure                        | Adds                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `publicProcedure`                | None — anonymous-allowed. Use for genuinely public reads (currently only `health`).                         |
| `protectedProcedure`             | Requires a NextAuth session. Default for authenticated reads.                                               |
| `mutationProcedure`              | `protectedProcedure` + `enforceReadWrite` (refuses if `app.read-only` is on). Use for all global mutations. |
| `projectScopedProcedure`         | `protectedProcedure` + project-membership check. Inputs must include `projectId`.                           |
| `projectScopedMutationProcedure` | `projectScopedProcedure` + `enforceReadWrite`. The default for project-scoped mutations.                    |
| `projectScopedApproverProcedure` | `projectScopedMutationProcedure` + approver-role check. Confirm endpoints, destructive admin actions.       |

## Mutation Surface Pattern

Every write — UI button, agent tool, raw HTTP — flows through the same shape: build a proposal, then dispatch via `confirmProposal`. The proposal table holds the state; the executor holds the only provider-write call site. Example from a tRPC mutation:

```ts
import { proposeTransition } from "@/server/proposals/builders";
import { confirmProposal } from "@/server/proposals/executor";

// 1. Stage — happens in the router or in an agent tool
const proposal = await proposeTransition(ctx.db, {
  projectId,
  userId: ctx.session.user.id,
  itemId,
  intent,
});

// 2. (UI renders the diff via proposalsRouter.get + diff.ts)

// 3. Confirm — the dedicated confirm endpoint dispatches the write
const result = await confirmProposal(
  { db: ctx.db, projectId, userId: ctx.session.user.id },
  proposal.id,
);
```

Available proposal builders in `src/server/proposals/builders.ts`: `proposeTransition`, `proposeDescriptionPatch`, `proposeComment`, `proposeTagsChange`, `proposeAssigneeChange`, `proposeReactionToggle`, `proposeNewItem`, `proposeMemoryWrite`, `proposeMemoryDelete`. The executor dispatches each `kind` to the matching provider method (or to a memory writer for memory proposals) and refreshes the cached `Item` row from the response. Builders may also attach an `advisory` string ("comment echoes description", etc.) that the confirm dialog surfaces above the diff.

**Origin-aware auto-confirm.** Every proposal carries an `origin` field (`"ui"` | `"agent"`) stamped at stage time. `maybeAutoAccept` (`src/server/proposals/executor.ts`) auto-confirms UI-origin rows on two paths: (1) the architectural **floor** — `comment_add`, `reaction_toggle`, `tags_change`, `assignee_change`, and `description_patch` always auto-confirm from the UI, no policy lookup (`AUTO_ACCEPT_FLOOR_KINDS` in `src/server/settings/catalog.ts`). The floor covers edits the user already performed in the UI — re-asking for confirmation in a dialog would just rubber-stamp what they already clicked. (2) **extras** — kinds the project explicitly opted into via `proposals.auto-accept-extra-kinds`, restricted to local-DB kinds (`memory_write`, `memory_delete`). Provider-touching kinds beyond the floor (state changes, new items) always require explicit human review. Agent-staged proposals always wait for human confirmation regardless of either path — `confirmProposal` itself refuses `source: "auto"` on a non-`ui` row as defense in depth. Read-only mode wins on both paths.

Surfaces:

- **UI:** `src/ui/proposals/...` renders the diff modal; the confirm button calls `proposals.confirm` via tRPC.
- **HTTP / tRPC:** `src/server/proposals/router.ts` exposes `list`, `get`, `confirm`, `reject`. The confirm path requires `projectScopedApproverProcedure`.
- **Agent:** `src/agent/tools/mutating.ts` and `src/agent/tools/memory-mutating.ts` stage proposals only; the user confirms in the chat UI exactly the same way they would for a UI-initiated change.

## Architecture Map

```text
Browser (React UI under src/ui/, Next pages under src/app/)
        |
        v
Next.js App Router  ── server components query tRPC via src/server/trpc-caller.ts
        |
        v
tRPC routers (src/server/routers/index.ts)  ── one per feature (items, conversations,
        |                                       proposals, memory, sources, mcp,
        |                                       views, settings, setup, llmProviders,
        |                                       oauthProviders, watchlist, suggestions,
        |                                       projects, analytics, health)
        |
        +--> per-feature service modules (src/server/<feature>/...)
        |       - reads/writes Postgres via Drizzle (`@/db`, schema from `@/db/schema`)
        |       - calls providers via getProviderSpec + buildProviderForUser
        |       - stages writes via src/server/proposals/builders.ts
        |
        +--> Proposal executor (src/server/proposals/executor.ts)
        |       - the ONE place provider write methods are called
        |       - records audit, refreshes cached Item, returns updated proposal
        |
        +--> Agent loop (src/agent/loop.ts)
                - prompt prefix from src/agent/prompt.ts (byte-stable)
                - tools from src/agent/tools/registry.ts (ordered)
                - LLM via src/agent/llm/openai.ts (vendor-quarantined)
                - SSE stream at src/app/api/projects/[projectId]/conversations/
                  [conversationId]/stream/route.ts
                - mutating tools stage proposals; user confirms in UI
```

Forbidden edges (each one has a regex-scanning arch test under `src/__arch__/`):

- Routers → concrete provider modules (`no-router-provider-import.test.ts`)
- Anyone → provider write methods, except `proposals/executor.ts` (`no-provider-write-leak.test.ts`)
- Anyone → `insert(audits)` / `update(audits)` / `delete(audits)`, except `proposals/executor.ts` and `server/audit/log.ts` (`no-audit-write-leak.test.ts`)
- Anyone → Octokit, except `src/providers/github/**` (`no-octokit-leak.test.ts`)
- Anyone → LLM vendor SDKs, except each SDK's own adapter in `src/agent/llm/` (`no-llm-vendor-leak.test.ts`)
- Anyone → concrete `next-auth/providers/<name>` imports, except `src/server/providers/auth-build.ts` and `src/providers/<x>/**` (`no-nextauth-provider-leak.test.ts`)
- Agent → source mutation paths (`no-source-mutation-tools.test.ts`)
- Anything → Prisma artifacts (`prisma`, `@prisma/*`, `@auth/prisma-adapter`, `@/db/generated/*`) — none allowed (`no-prisma-import.test.ts`)
- Anyone → non-canonical db / schema import paths (`db-import-paths.test.ts`)
- Anyone → whole-query raw SQL (`db.execute(sql\`...\`)`) outside `src/db/` and the explicit allowlist (`no-raw-sql-leak.test.ts`)
- Every `LLM_KINDS` entry must have a `case` in the registry dispatch (`llm-kinds-have-adapters.test.ts`)

Aspirational direction (consistent with current refactors, not a hard rule):

- Pages and tRPC routers stay thin — parse input, call one service, map result back. Business logic lives in `src/server/<feature>/` modules, not in route handlers.
- Provider onboarding centralizes in `src/server/provider-registry.ts` + the two builders. Adding a provider should not need a grep across surface code.
- Per-project admin (memory, sources, MCP fleet, saved views, default LLM) lives in shared services so server components and tRPC clients can't drift.

> **Adding a new provider?** See **[docs/ADDING_A_PROVIDER.md](docs/ADDING_A_PROVIDER.md)** for the full authoring walkthrough — package layout, the `WorkItemProvider` interface, `ProviderSpec` fields, NextAuth wiring via `auth-build.ts`, registration in `provider-registry.ts`, and the testing checklist.
>
> **Adding a new LLM vendor?** See **[docs/ADDING_AN_LLM.md](docs/ADDING_AN_LLM.md)** for the adapter walkthrough — `LlmAdapter` interface, the SDK quarantine enforced by `no-llm-vendor-leak.test.ts`, `LLM_KINDS` registration, the chat/guardrail role split, and the testing checklist.

## Global Invariants

- **Bootstrap is env-driven and idempotent.** `bin/bootstrap-providers.ts` reads `DEV_OPENAI_API_KEY` (plus optional `DEV_OPENAI_MODEL` / `DEV_OPENAI_BASE_URL` / `DEV_OPENAI_INPUT_PRICE_CENTS_PER_MTOK` / `DEV_OPENAI_OUTPUT_PRICE_CENTS_PER_MTOK`), `DEV_GITHUB_CLIENT_ID` + `DEV_GITHUB_CLIENT_SECRET`, and `DEV_AZURE_DEVOPS_CLIENT_ID` + `DEV_AZURE_DEVOPS_CLIENT_SECRET` (+ optional `DEV_AZURE_DEVOPS_TENANT_ID`), and writes any missing `LlmProvider` / `OauthProviderConfig` rows. Each branch is gated by its own existence check, not by `setup.complete` — re-runs leave existing rows alone (admin UI edits are never stomped) but will fill rows the env covers if they don't exist yet. The same script runs in dev (via `predev`, after `bin/db-migrate.ts`) and in production (via `bin/docker-entrypoint.sh`, after `bin/db-migrate.mjs`).
- **Schema is migration-driven.** Drizzle schema lives in `src/db/schema/` (per-feature files behind a barrel re-export). Versioned SQL migrations live in `drizzle/` and are committed. `bin/db-migrate.ts` runs `migrate(db, { migrationsFolder: "./drizzle" })` and is invoked by both the `predev` script and the Docker entrypoint. Hand-written migrations carry the `pg_trgm` extension, the three partial-unique indexes on `Setting` (Postgres treats NULL as distinct in plain uniques, so a multi-column unique was a no-op for the partial-NULL scopes), and the GIN trgm indexes on `items.title` / `items.description` / `memory_entries.title` / `memory_entries.body` that back ILIKE search the items router and the agent's `search_items` tool both rely on. The bootstrap is idempotent; rerunning it produces no diff.
- **`setup.complete` gates middleware.** Pre-completion, every authenticated route redirects to `/setup-required`. Post-completion, normal auth + project membership applies. There is no separate `/admin` surface — operator-level config lives under `/settings` (LLM providers, OAuth providers, members, MCP fleet, budget, audit log).
- **Read-only mode is system-wide.** `app.read-only` Setting → `enforceReadWrite` middleware refuses every mutation procedure → agent registry strips mutating tools. There is no per-user toggle and no per-route bypass.
- **Audit is append-only.** Every confirmed or rejected proposal produces one `Audit` row. Foreign keys to `User` use `onDelete: SetNull` so user deletion never cascade-erases the audit trail.
- **Watchlist rows live independently of `Item`.** Pinned ids may outlive the current cache scope (e.g. provider deleted the item).
- **Inbound external changes are injected into active conversations** as system messages so the assistant doesn't keep reasoning over stale ticket state (`src/server/inbound-changes/inject.ts`).
- **MCP server config is per-project**, persisted in the DB. Live agent registries are rebuilt on project switch — config edits do not auto-mutate a running registry.
- **Guardrail is pluggable and runs on every turn.** Kinds: `noop`, `pattern`, `llm-judge`, `composite`. The `llm-judge` kind uses the `guardrail`-role `LlmProvider` row (`src/agent/guardrail/llm-judge.ts`). Toggles: prompt-injection blocking, off-topic detection, scope check, output check. If `llm-judge` is configured but no matching provider row resolves, the pipeline falls back to `pattern`. The judge itself imports no vendor SDK; it calls a `JudgeClient` built by the adapters in `src/agent/llm/`, which are the only allowed importers in `no-llm-vendor-leak.test.ts`.
- **Encrypted-at-rest fields on `LlmProvider.apiKey` and `OauthProviderConfig.clientSecret`** use `enc:v1:<iv>:<ct+tag>`. Reads decrypt; writes always encrypt. Stored values without the `enc:v1:` prefix are rejected, so `SECRETS_KEY` must be set before the first write.
- **Drizzle is the only ORM.** Import the client as `import { db } from "@/db"`. Tables come from `import { ... } from "@/db/schema"` (barrel only — schema sub-modules are not consumer-facing). Row types come from `import type { Project, Item, ... } from "@/db/schema/types"`; insert variants are `ProjectInsert`, `ItemInsert`. The client is a `postgres-js` + `drizzle-orm` singleton stashed on `globalThis` for HMR safety (`src/db/client.ts`).
- **DB usage style is contract-grade and arch-test enforced.** One read shape for nested fetches: the relations API (`db.query.x.findFirst({ with: ..., where: ... })`). One read shape for projections / aggregates: `db.select({ ... }).from(...).where(...)`. One write shape for upserts: `db.insert(x).values(...).onConflictDoUpdate({ target: [...], set: {...} })`. Whole-query raw SQL (``db.execute(sql`...`)``) is forbidden outside `src/db/` and the explicit allowlist in `no-raw-sql-leak.test.ts`; embedded ``sql`...` `` fragments inside `.set(...)`, `where: ...`, etc. stay legal because the typed builder can't express atomic counter increments / `array_length` / `<> ALL` / partial-index `targetWhere`. Branded IDs flow through every query result via `.$type<Brand>()` on the column factory; mint brands at boundaries via `.transform(asProjectId)` etc. on Zod inputs, never sprinkle casts at internal call sites.
- **Bootstrap scripts are bundled for production.** The Docker builder runs `pnpm exec esbuild bin/bootstrap-providers.ts ... --outfile=bin/bootstrap-providers.mjs` and `pnpm exec esbuild bin/db-migrate.ts ... --outfile=bin/db-migrate.mjs` (both `--bundle --platform=node --target=node22 --format=esm --conditions=react-server`, both with a `createRequire` banner so bundled CJS deps still resolve `require()`) so the runtime image doesn't need the TS source tree. The `--conditions=react-server` flag resolves the `server-only` marker package to its no-op shim instead of throwing on import. `bin/docker-entrypoint.sh` runs `db-migrate.mjs`, then `bootstrap-providers.mjs` before `exec`-ing CMD. In dev the same scripts run via `tsx --conditions=react-server` (no build step).

## Testing

- **Layout by intent.** `src/__arch__/` for architectural guards (regex-scanning tests that fail CI on forbidden imports). Co-located `*.test.ts` files for unit/service tests next to the module they cover. Integration tests against a test Postgres go in `tests/` if the surface area grows.
- **Stack.** Vitest, with `pnpm test` driving it. The arch tests are pure file-system scans — no DB, no fixtures. Service tests use Vitest mocking + a per-test Drizzle transaction where touching the DB.
- **Architecture tests are not optional.** `src/__arch__/no-router-provider-import.test.ts`, `no-provider-write-leak.test.ts`, `no-audit-write-leak.test.ts`, `no-octokit-leak.test.ts`, `no-llm-vendor-leak.test.ts`, `no-nextauth-provider-leak.test.ts`, `no-source-mutation-tools.test.ts`, `tool-registration-order.test.ts`, `llm-kinds-have-adapters.test.ts`, `core-stays-provider-agnostic.test.ts` (nothing under `src/core/` may reference concrete providers or vendor SDKs), `guardrail-scan-coverage.test.ts` (every registered agent tool declares a `guardrailScan` classification), `provider-creatable-kinds.test.ts` (every registered `ProviderSpec` declares a non-empty `capabilities.creatableKinds` whose entries are all canonical `ItemKind` values — the "+ New item" form takes its dropdown from this list), `no-prisma-import.test.ts` (permanent guard against re-introducing Prisma artifacts), `db-import-paths.test.ts` (canonical `@/db` / `@/db/schema` / `@/db/schema/types` import paths), `no-raw-sql-leak.test.ts` (whole-query raw SQL is fenced inside `src/db/` plus an allowlist). If they fail, fix the leak — don't relax the test.
- **When you change agent tooling, prompt loading, or the proposal executor**, cover both the pure unit and at least one router-level path that exercises the same flow.

## Linting and Code Style

- **Biome** is the formatter and linter (`biome.json`). `pnpm check` runs `biome check`, `tsc --noEmit`, then Vitest.
- **TypeScript strict** is on. New code carries real types — no `any` placeholders, no `// @ts-expect-error` without a justification comment.
- **Prefer editing existing files.** Default to no comments; only write a comment when the WHY is non-obvious (a hidden constraint, a workaround for a specific bug, an invariant a future reader would otherwise miss). Don't explain WHAT the code does — well-named identifiers already do that.
- **No `Co-Authored-By: Claude` trailers** on commit messages. No emojis in source unless the user requests them.
- **`src/app/globals.css` is paste-only territory.** It must match the exact shape tweakcn (or any other shadcn theme generator) emits — `@import "tailwindcss"`, `@custom-variant dark`, `:root` / `.dark` token blocks, `@theme inline`, and the base `@layer`. UI code only references tokens defined in this file (palette + chart slots) — there is no second token source. Small custom utilities go in `src/app/app.css`, which `layout.tsx` imports right after `globals.css`. Webfonts load via `next/font/google` in `src/app/layout.tsx` (self-hosted, font-display: swap) — the CSS variables it injects (`--font-sans` / `--font-mono`) override the family names declared in `:root` / `.dark`, so after pasting a new theme update the `next/font` calls in `layout.tsx` to match the family names in the paste.

## When in doubt

- **Skim** `src/server/proposals/executor.ts` and `src/agent/tools/registry.ts` — they're the spine of the safety story.
- **Run** the architecture tests (`pnpm test src/__arch__/`) before pushing a refactor.
- **Read** [README.md](README.md) for the user-facing tour and self-hosting walkthrough.
