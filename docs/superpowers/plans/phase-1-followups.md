# Phase 1 follow-ups

Items found in phase 1 reviews and deliberately deferred; read before planning phase 2.

## Phase 2 plan inputs
- Kysely: use withSchema('control') / qualified names (app roles' search_path is "$user", public; vector lives in public).
- When Procrastinate arrives: migration `ALTER ROLE ai_app SET search_path = ai, public` (keep public for vector). Never revoke USAGE on public.
- Default privileges only cover objects created by `postgres`; a future non-superuser migrator role needs ALTER DEFAULT PRIVILEGES FOR ROLE <migrator>. App roles must never own tables (RLS).
- Tenant-isolation tests must connect as api_app/ai_app, never postgres.
- Platform-admin BYPASSRLS role: new init script 02-..., document reset (down -v) for dev volumes.
- Optional: REVOKE TEMPORARY ON DATABASE control_plane FROM PUBLIC; Redis `--save ''`.
- Production: compose secrets / *_FILE instead of env passwords.
- AI plane: validate Settings at startup (lifespan) so a misconfigured service fails at boot instead of passing /livez; tests must then provide settings before startup.
- AI plane: PING_TIMEOUT_SECONDS is per step (connect/query/close), worst case ~6s; rename or comment when touched.
- AI plane image: add ENV PATH=/app/.venv/bin:$PATH so 'python' in the container is the venv interpreter.
- Phase 2: add server-side statement_timeout (query_timeout is client-side only; a timed-out query keeps the pooled connection busy until it finishes).
- Phase 2: query_timeout (2s) and Redis commandTimeout (2s) are global on shared clients; decide per-use limits or separate health clients before real queries / blocking commands.
- Tests for stalled-server paths (pg query stall, Redis stall/backoff) are not automated; consider an integration test.
- Task 7 minors: pin node:24-slim (and python/uv images) by patch tag or digest; drop sourceMap/declaration from tsconfig.build.json for the image; AbortSignal.timeout in api healthcheck fetch.

## From the final phase 1 review
- Before any deployment: public /health opens a fresh Postgres connection in the AI plane per call and exposes dependency state. Rate-limit or restrict /health (public returns status only) and/or reuse a small pool in the probe.
- create-env.sh refuses when .env exists; phase 2 secrets (API-key pepper, platform-admin key) need an "add missing keys" mode or a documented manual step.
