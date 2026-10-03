# Phase 1 follow-ups

Items found in reviews and deliberately deferred; read before each new phase.

## From phase 1
- Never revoke USAGE on public (ai_app needs it for the vector type).
- Default privileges only cover objects created by `postgres`; a future non-superuser migrator role needs ALTER DEFAULT PRIVILEGES FOR ROLE <migrator>. App roles must never own tables (RLS).
- Optional: Redis `--save ''`.
- Production: compose secrets / *_FILE instead of env passwords.
- Tests for stalled-server paths (pg query stall, Redis stall/backoff) are not automated; consider an integration test.
- Task 7 minors: pin node:24-slim (and python/uv images) by patch tag or digest; drop sourceMap/declaration from tsconfig.build.json for the image; AbortSignal.timeout in api healthcheck fetch.

## From the final phase 1 review
- Before any deployment: public /health opens a fresh Postgres connection in the AI plane per call and exposes dependency state. Rate-limit or restrict /health (public returns status only) and/or reuse a small pool in the probe.

## From phase 2
- Users and identity model: inserting an email that already exists raises a unique violation, which tells any tenant that the address is registered somewhere. A tenant that knows a user's uuid can also attach that user (FK checks bypass RLS) and then read their email, and FK violation versus success reveals whether a uuid exists. Decide the identity model (OIDC subject vs email) before user endpoints exist.
- API keys: no `last_used_at` yet; add it with a write at most once a minute per key when usage tracking arrives.
- `/v1/me` returns the key's id and role but not its name (the auth context does not carry it).
- Statement timeout (2 s for both api_app and ai_app), `query_timeout` and Redis `commandTimeout` are all 2 s and global on shared clients; decide per-use limits or separate health clients when slower queries (usage reports) or blocking commands arrive. Procrastinate workers and RAG/vector queries in the AI plane will need a per-session `SET statement_timeout`.
- `control.find_api_key` is owned by the superuser postgres; safe as written, but a dedicated NOLOGIN role with BYPASSRLS and column-limited SELECT would shrink the blast radius.
- Column-level grants: api_app has no UPDATE on tenants and only UPDATE (name, revoked_at) on api_keys. Renaming or suspending tenants via the API, or ON CONFLICT DO UPDATE on api_keys, will need explicit column grants.
- RLS protects against forgotten WHERE clauses, not against a compromised API: app.tenant_id must always come from the authenticated key and be set transaction-local.
- Config: require PLATFORM_ADMIN_TOKEN, API_KEY_PEPPER and INTERNAL_SERVICE_TOKEN to differ, so one secret is never pasted into all three.
- Routes without @RequireRole accept any valid key (viewer). Fine today; a future write route that forgets the decorator would accept viewer keys. Consider requiring an explicit role on write routes.
- Revoke uses the Node clock for "is the target owner key active" and the database now() in the lock query; harmless skew at the exact expiry moment.
- Generated types: role and status are plain string (CHECK constraints are not reflected); kysely-codegen overrides could narrow them.

## From phase 3
- Provider error messages include up to 200 characters of the provider's error body. The customer's key is now redacted from that body, but other request content may still appear in it. Decide in phase 6 whether provider error details reach logs only, or are trimmed further, before content-logging rules apply. OpenAI's own 401 body contains a masked partial key (sk-…abcd), which exact-match redaction cannot remove; phase 6 should trim or drop provider bodies before they reach logs, and never capture stack-frame locals (headers, api_key) in error reporting.
- Customer-supplied endpoints (a customer's own vLLM, Azure deployment names) need an explicit design that blocks private address ranges before a credential may carry a URL (ADR 0009).
- Token counts come from the provider's `usage`; when a provider omits it (or it is missing or empty), the counts silently become 0. Usage tracking in phase 7 should mark such records as estimated.
- `ProviderError` subclasses cannot be pickled (`Exception.args` holds only the combined message). Add `__reduce__` (and keep `retry_after_seconds`) before errors ever cross a process boundary (worker queues, multiprocessing).
- Provider request and result models are frozen but not hashable (list fields); switch to tuples if they are ever used as cache keys.
- `MockProvider`: `latency_ms` is about 0 and token counts are word counts; phase 4 latency-based routing tests need an injectable latency (or a fake clock). Scripted failures re-raise the same exception instance (the traceback grows in long-lived dev use); consider a factory or `with_traceback(None)`.
- OpenAI-compatible adapter: a 3xx maps to BadRequest (non-retryable); a redirect means a wrong operator base URL, so consider Unavailable.
- OpenAI-compatible adapter: base URLs with query strings (Azure `?api-version=`) are not supported.
- OpenAI-compatible adapter: response bodies have no size cap (operator-configured providers only).
- OpenAI-compatible adapter: `aclose()` also closes an injected client.
- `ProviderRegistry.aclose` stops at the first provider whose `aclose` raises; close all and re-raise (`asyncio.gather(..., return_exceptions=True)`) if providers with fallible cleanup appear.
- Phase 4: routing's provider-health filter needs passive health from call outcomes or an operator-level probe: `health_check` requires a customer credential.
- Phase 4: `ProviderError` carries no latency or status code; routing must time each attempt itself.
- Tests: Starlette warns that httpx with `starlette.testclient` is deprecated (install httpx2); add httpx2 as a dev dependency before a Starlette release removes the fallback.
