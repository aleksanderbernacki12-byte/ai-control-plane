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

## Develop

Requires Node.js 24+, pnpm 12 and uv.

```bash
scripts/check.sh               # lint, formatting, type checks and tests for both planes
```

| Path | What it is |
|---|---|
| `apps/api` | Control plane: NestJS, TypeScript (strict), Vitest |
| `apps/ai-service` | AI plane: FastAPI, Python 3.14, pytest, mypy (strict) |
| `db/migrations` | SQL migrations run by dbmate (the `migrate` service) |
| `infrastructure/postgres/init` | Creates the application roles on first database start |

Add a migration by creating `db/migrations/<YYYYMMDDHHMMSS>_<name>.sql` with `-- migrate:up` and `-- migrate:down` sections. `docker compose up` applies it through the `migrate` service. On a running stack, apply it with `docker compose run --rm migrate`.

## Status

Phase 1 of 8 (foundation) is done. The phases are listed at the end of [ARCHITECTURE.md](ARCHITECTURE.md).
