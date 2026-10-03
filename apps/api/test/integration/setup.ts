import { resolve } from 'node:path';

// Integration tests use the Compose Postgres as api_app, never as postgres, so RLS is really exercised.
process.loadEnvFile(resolve(import.meta.dirname, '../../../../.env'));
const port = process.env.POSTGRES_HOST_PORT ?? '55432';
process.env.DATABASE_URL = `postgres://api_app:${encodeURIComponent(process.env.API_DB_PASSWORD ?? '')}@127.0.0.1:${port}/control_plane`;
process.env.TEST_ADMIN_DATABASE_URL = `postgres://postgres:${encodeURIComponent(process.env.POSTGRES_PASSWORD ?? '')}@127.0.0.1:${port}/control_plane`;
process.env.REDIS_URL ??= 'redis://127.0.0.1:1';
process.env.AI_SERVICE_URL ??= 'http://127.0.0.1:1';
