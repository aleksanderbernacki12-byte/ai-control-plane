# Phase 1 follow-ups

Items found in reviews and deliberately deferred; read before each new phase.

## From phase 1
- Never revoke USAGE on public (ai_app needs it for the vector type).
- Default privileges only cover objects created by `postgres`; a future non-superuser migrator role needs ALTER DEFAULT PRIVILEGES FOR ROLE <migrator>. App roles must never own tables (RLS).
- Optional: Redis `--save ''`.
- Production: compose secrets / *_FILE instead of env passwords.
- AI plane: validate Settings at startup (lifespan) so a misconfigured service fails at boot instead of passing /livez; tests must then provide settings before startup.
- AI plane: PING_TIMEOUT_SECONDS is per step (connect/query/close), worst case ~6s; rename or comment when touched.
- AI plane image: add ENV PATH=/app/.venv/bin:$PATH so 'python' in the container is the venv interpreter.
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
