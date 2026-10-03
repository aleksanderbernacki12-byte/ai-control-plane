import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import type pg from 'pg';
import { loadConfig } from '../../src/config/config.js';
import { createDatabasePool } from '../../src/database/database.module.js';
import type { Database } from '../../src/database/database.types.js';
import { TenantDatabase } from '../../src/database/tenant-database.js';
import {
  TEST_EMAIL_DOMAIN,
  createAdminPool,
  removeTestData,
  uniqueKeyId,
  uniqueSlug,
} from './helpers.js';

const tenantA = randomUUID();
const tenantB = randomUUID();
const apiKeyOfA = randomUUID();
const apiKeyOfB = randomUUID();
const keyIdOfB = uniqueKeyId();
const userOfA = randomUUID();

let database: Kysely<Database>;
let tenantDatabase: TenantDatabase;
let admin: pg.Pool;

async function seedTenant(
  tenantId: string,
  apiKeyId: string,
  keyId: string,
): Promise<void> {
  await tenantDatabase.withTenant(tenantId, async (transaction) => {
    await transaction
      .insertInto('tenants')
      .values({ id: tenantId, name: `Tenant ${tenantId}`, slug: uniqueSlug() })
      .execute();
    await transaction
      .insertInto('api_keys')
      .values({
        id: apiKeyId,
        tenant_id: tenantId,
        key_id: keyId,
        secret_hash: Buffer.alloc(32),
        name: 'seed',
        role: 'owner',
      })
      .execute();
  });
}

beforeAll(async () => {
  database = new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: createDatabasePool(loadConfig(process.env)),
    }),
  });
  tenantDatabase = new TenantDatabase(database);
  admin = createAdminPool();
  await seedTenant(tenantA, apiKeyOfA, uniqueKeyId());
  await seedTenant(tenantB, apiKeyOfB, keyIdOfB);
  await tenantDatabase.withTenant(tenantA, async (transaction) => {
    // No RETURNING: the new user stays invisible until its membership exists.
    await transaction
      .insertInto('users')
      .values({ id: userOfA, email: `a-${tenantA}@${TEST_EMAIL_DOMAIN}` })
      .execute();
    await transaction
      .insertInto('memberships')
      .values({ tenant_id: tenantA, user_id: userOfA, role: 'owner' })
      .execute();
  });
});

afterAll(async () => {
  try {
    await removeTestData(admin);
  } finally {
    await admin.end();
    await database.destroy();
  }
});

describe('row-level security as api_app', () => {
  it('connects as a role that cannot bypass RLS', async () => {
    const { rows } = await sql<{ rolsuper: boolean; rolbypassrls: boolean }>`
      select rolsuper, rolbypassrls from pg_roles where rolname = current_user
    `.execute(database);
    expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
  });

  it('shows nothing without a tenant context', async () => {
    for (const table of ['tenants', 'api_keys', 'memberships', 'users']) {
      const { rows } = await sql<{ count: string }>`
        select count(*) from ${sql.table(table)}
      `.execute(database);
      expect(rows[0]?.count, table).toBe('0');
    }
  });

  it('shows a tenant only its own rows', async () => {
    const visible = await tenantDatabase.withTenant(
      tenantA,
      async (transaction) => ({
        tenants: await transaction.selectFrom('tenants').select('id').execute(),
        apiKeys: await transaction
          .selectFrom('api_keys')
          .select('id')
          .execute(),
        users: await transaction.selectFrom('users').select('id').execute(),
      }),
    );
    expect(visible.tenants.map((row) => row.id)).toEqual([tenantA]);
    expect(visible.apiKeys.map((row) => row.id)).toEqual([apiKeyOfA]);
    expect(visible.users.map((row) => row.id)).toEqual([userOfA]);
  });

  it("hides another tenant's users and memberships", async () => {
    const visible = await tenantDatabase.withTenant(
      tenantB,
      async (transaction) => ({
        users: await transaction.selectFrom('users').select('id').execute(),
        memberships: await transaction
          .selectFrom('memberships')
          .select('user_id')
          .execute(),
      }),
    );
    expect(visible).toEqual({ users: [], memberships: [] });
  });

  it("cannot update or delete another tenant's key", async () => {
    const outcome = await tenantDatabase.withTenant(
      tenantA,
      async (transaction) => ({
        updated: await transaction
          .updateTable('api_keys')
          .set({ name: 'hijacked' })
          .where('id', '=', apiKeyOfB)
          .executeTakeFirst(),
        deleted: await transaction
          .deleteFrom('api_keys')
          .where('id', '=', apiKeyOfB)
          .executeTakeFirst(),
      }),
    );
    expect(outcome.updated.numUpdatedRows).toBe(0n);
    expect(outcome.deleted.numDeletedRows).toBe(0n);
  });

  it('cannot insert a row for another tenant', async () => {
    await expect(
      tenantDatabase.withTenant(tenantA, (transaction) =>
        transaction
          .insertInto('api_keys')
          .values({
            tenant_id: tenantB,
            key_id: uniqueKeyId(),
            secret_hash: Buffer.alloc(32),
            name: 'smuggled',
            role: 'owner',
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('finds exactly one key by its public id without a tenant context', async () => {
    const { rows } = await sql<{ id: string; tenant_id: string }>`
      select id, tenant_id from control.find_api_key(${keyIdOfB})
    `.execute(database);
    expect(rows).toEqual([{ id: apiKeyOfB, tenant_id: tenantB }]);
  });

  it('cannot add, change or remove memberships of another tenant', async () => {
    await expect(
      tenantDatabase.withTenant(tenantA, (transaction) =>
        transaction
          .insertInto('memberships')
          .values({ tenant_id: tenantB, user_id: userOfA, role: 'owner' })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
    const outcome = await tenantDatabase.withTenant(
      tenantB,
      async (transaction) => ({
        updated: await transaction
          .updateTable('memberships')
          .set({ role: 'viewer' })
          .where('tenant_id', '=', tenantA)
          .executeTakeFirst(),
        deleted: await transaction
          .deleteFrom('memberships')
          .where('tenant_id', '=', tenantA)
          .executeTakeFirst(),
      }),
    );
    expect(outcome.updated.numUpdatedRows).toBe(0n);
    expect(outcome.deleted.numDeletedRows).toBe(0n);
  });

  it('cannot create a user without a tenant context', async () => {
    await expect(
      database
        .insertInto('users')
        .values({ email: `none-${randomUUID()}@${TEST_EMAIL_DOMAIN}` })
        .execute(),
    ).rejects.toThrow(/row-level security/);
  });

  it('forgets the tenant after commit and after rollback on the same connection', async () => {
    await database.connection().execute(async (connection) => {
      const pinned = new TenantDatabase(connection);
      await pinned.withTenant(tenantA, (transaction) =>
        transaction.selectFrom('tenants').select('id').execute(),
      );
      const afterCommit = await sql<{ count: string }>`
        select count(*) from tenants
      `.execute(connection);
      expect(afterCommit.rows[0]?.count).toBe('0');

      await expect(
        pinned.withTenant(tenantA, async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      const afterRollback = await sql<{ count: string }>`
        select count(*) from tenants
      `.execute(connection);
      expect(afterRollback.rows[0]?.count).toBe('0');
    });
  });
});
