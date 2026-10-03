# AI Control Plane

A control layer between companies and AI model providers: policy, routing, cost tracking and audit for every AI request. Customers bring their own provider keys. See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and [docs/adr](docs/adr) for the decisions behind it.

## Run it

Requires Docker with Compose.

```bash
scripts/create-env.sh          # writes .env with random secrets
docker compose up -d --build --wait   # returns once the services are healthy
curl http://localhost:3000/health
```

Only the control plane is published, by default on `127.0.0.1:3000`. The AI plane is reachable only inside the Compose network. Postgres is published by default on `127.0.0.1:55432` for local tools. `API_PORT` and `POSTGRES_HOST_PORT` in `.env` change the two ports. Log in as `postgres` with `POSTGRES_PASSWORD` from `.env`.

Both planes expose a dependency-free `GET /livez`, which the container healthchecks use. `GET /health` on the control plane reports each dependency and returns 503 when one is down.

After changing database passwords in `.env` or editing `infrastructure/postgres/init/`, run `docker compose down -v`. The init scripts only run on a fresh database volume (this deletes local data).

## Use it

Create a tenant with the platform admin token from `.env`. The response contains the tenant's first `owner` API key, shown only once:

```bash
PLATFORM_ADMIN_TOKEN=$(grep '^PLATFORM_ADMIN_TOKEN=' .env | cut -d= -f2)
curl -X POST localhost:3000/platform/tenants -H "Authorization: Bearer $PLATFORM_ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"name":"Demo","slug":"demo"}'
curl localhost:3000/v1/me -H "Authorization: Bearer <api key>"
```

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /platform/tenants` | platform admin | Create a tenant and its owner key |
| `GET /v1/me` | any key | Show the tenant and key in use |
| `POST /v1/admin/api-keys` | admin, owner | Create a key, never with a higher role than your own |
| `GET /v1/admin/api-keys` | admin, owner | List keys (never secrets) |
| `DELETE /v1/admin/api-keys/:id` | admin, owner | Revoke a key immediately; never one with a higher role than your own, and never the last owner key (409) |

## Develop

Requires Node.js 24+, pnpm 12, uv and Docker. `scripts/check.sh` needs Docker because it starts Postgres for the integration tests.

```bash
scripts/check.sh               # lint, formatting, type checks and tests for both planes, including integration tests
```

AI plane provider settings: `AI_SERVICE_OPENAI_BASE_URL` (default `https://api.openai.com/v1`), `AI_SERVICE_PROVIDER_TIMEOUT_SECONDS` (default 30, a hard per-call deadline), `AI_SERVICE_ENABLE_MOCK_PROVIDER` (dev only).

| Path | What it is |
|---|---|
| `apps/api` | Control plane: NestJS, TypeScript (strict), Vitest |
| `apps/ai-service` | AI plane: FastAPI, Python 3.14, pytest, mypy (strict) |
| `db/migrations` | SQL migrations run by dbmate (the `migrate` service) |
| `infrastructure/postgres/init` | Creates the application roles on first database start |

Add a migration by creating `db/migrations/<YYYYMMDDHHMMSS>_<name>.sql` with `-- migrate:up` and `-- migrate:down` sections. `docker compose up` applies it through the `migrate` service. On a running stack, apply it with `docker compose run --rm migrate`.

After adding a migration, regenerate the database types with `pnpm db:types` in `apps/api` while the stack runs. The `DATABASE_URL` in that command must point at `127.0.0.1:55432` as `api_app`:

```bash
DATABASE_URL="postgres://api_app:$(grep '^API_DB_PASSWORD=' ../../.env | cut -d= -f2)@127.0.0.1:55432/control_plane" pnpm db:types
```

`scripts/create-env.sh` also adds new variables from `.env.example` to an existing `.env`.

The AI plane's provider adapters are tested against fake HTTP servers, so no API keys are needed. To check the OpenAI adapter against the real API (costs a few cents), run in `apps/ai-service`:
`OPENAI_API_KEY=… OPENAI_LIVE_CHAT_MODEL=… [OPENAI_LIVE_EMBEDDING_MODEL=…] uv run pytest tests/providers/test_openai_live.py`

## Status

Phase 3 of 8 (provider abstraction) is done. The phases are listed at the end of [ARCHITECTURE.md](ARCHITECTURE.md).
