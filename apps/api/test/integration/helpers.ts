import { randomUUID } from 'node:crypto';
import pg from 'pg';

export const TEST_SLUG_PREFIX = 'itest-';
export const TEST_EMAIL_DOMAIN = 'itest.invalid';

export function uniqueSlug(): string {
  return `${TEST_SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
}

export function uniqueKeyId(): string {
  return randomUUID().replaceAll('-', '').slice(0, 16);
}

// Cleanup only: api_app may not delete global users, by design, so this connects as the superuser.
export function createAdminPool(): pg.Pool {
  return new pg.Pool({ connectionString: process.env.TEST_ADMIN_DATABASE_URL });
}

export async function removeTestData(admin: pg.Pool): Promise<void> {
  await admin.query('delete from control.tenants where slug like $1', [
    `${TEST_SLUG_PREFIX}%`,
  ]);
  await admin.query('delete from control.users where email like $1', [
    `%@${TEST_EMAIL_DOMAIN}`,
  ]);
}
