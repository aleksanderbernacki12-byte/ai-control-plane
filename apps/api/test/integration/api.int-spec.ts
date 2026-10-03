import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { createAdminPool, removeTestData, uniqueSlug } from './helpers.js';

let app: INestApplication<App>;
let admin: pg.Pool;

const platformAuthorization = (): string =>
  `Bearer ${process.env.PLATFORM_ADMIN_TOKEN}`;

async function createTenant(): Promise<{
  tenantId: string;
  ownerToken: string;
}> {
  const response = await request(app.getHttpServer())
    .post('/platform/tenants')
    .set('Authorization', platformAuthorization())
    .send({ name: 'Acme', slug: uniqueSlug() })
    .expect(201);
  return {
    tenantId: response.body.tenant.id,
    ownerToken: response.body.apiKey.token,
  };
}

async function createKey(
  token: string,
  role: string,
): Promise<{ id: string; token: string }> {
  const response = await request(app.getHttpServer())
    .post('/v1/admin/api-keys')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: role, role })
    .expect(201);
  return { id: response.body.id, token: response.body.token };
}

async function listKeyIds(token: string): Promise<string[]> {
  const response = await request(app.getHttpServer())
    .get('/v1/admin/api-keys')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return response.body.items.map((item: { id: string }) => item.id);
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  admin = createAdminPool();
});

afterAll(async () => {
  await removeTestData(admin);
  await admin.end();
  await app.close();
});

describe('POST /platform/tenants', () => {
  it('rejects a missing or wrong platform token', async () => {
    const body = { name: 'Acme', slug: uniqueSlug() };
    await request(app.getHttpServer())
      .post('/platform/tenants')
      .send(body)
      .expect(401);
    await request(app.getHttpServer())
      .post('/platform/tenants')
      .set('Authorization', 'Bearer wrong')
      .send(body)
      .expect(401);
  });

  it('creates a tenant with an owner key that is shown once', async () => {
    const slug = uniqueSlug();
    const response = await request(app.getHttpServer())
      .post('/platform/tenants')
      .set('Authorization', platformAuthorization())
      .send({ name: 'Acme', slug })
      .expect(201);
    expect(response.body.tenant).toMatchObject({ name: 'Acme', slug });
    expect(response.body.apiKey).toMatchObject({
      name: 'owner',
      role: 'owner',
    });
    expect(response.body.apiKey.token).toMatch(
      /^acp_live_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/,
    );
  });

  it('rejects a taken slug with 409', async () => {
    const slug = uniqueSlug();
    const create = () =>
      request(app.getHttpServer())
        .post('/platform/tenants')
        .set('Authorization', platformAuthorization())
        .send({ name: 'Acme', slug });
    await create().expect(201);
    await create().expect(409);
  });

  it('rejects an invalid slug or an unknown field with 400', async () => {
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/platform/tenants')
        .set('Authorization', platformAuthorization())
        .send(body);
    await post({ name: 'Acme', slug: 'Not A Slug' }).expect(400);
    await post({ name: 'Acme', slug: uniqueSlug(), plan: 'gold' }).expect(400);
  });

  it('rejects a name containing a NUL character with 400', async () => {
    await request(app.getHttpServer())
      .post('/platform/tenants')
      .set('Authorization', platformAuthorization())
      .send({ name: 'a\u0000b', slug: uniqueSlug() })
      .expect(400);
  });
});

describe('GET /v1/me', () => {
  it('returns the tenant and key for a valid key', async () => {
    const { tenantId, ownerToken } = await createTenant();
    const response = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(response.body).toMatchObject({
      tenant: { id: tenantId, name: 'Acme' },
      apiKey: { role: 'owner' },
    });
  });

  it.each([
    undefined,
    'Bearer nonsense',
    `Bearer acp_live_${'0'.repeat(16)}_${'a'.repeat(43)}`,
  ])('rejects the authorization %j with 401', async (header) => {
    const call = request(app.getHttpServer()).get('/v1/me');
    await (header ? call.set('Authorization', header) : call).expect(401);
  });

  it('rejects a key whose secret was altered', async () => {
    const { ownerToken } = await createTenant();
    const altered =
      ownerToken.slice(0, -1) + (ownerToken.endsWith('A') ? 'B' : 'A');
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${altered}`)
      .expect(401);
  });

  it('rejects an expired key and a key of a suspended tenant', async () => {
    const expired = await createTenant();
    await admin.query(
      "update control.api_keys set expires_at = now() - interval '1 minute' where tenant_id = $1",
      [expired.tenantId],
    );
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${expired.ownerToken}`)
      .expect(401);

    const suspended = await createTenant();
    await admin.query(
      "update control.tenants set status = 'suspended' where id = $1",
      [suspended.tenantId],
    );
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${suspended.ownerToken}`)
      .expect(401);
  });
});

describe('/v1/admin/api-keys', () => {
  it('lets an owner create, list and revoke keys', async () => {
    const { ownerToken } = await createTenant();
    const created = await createKey(ownerToken, 'developer');
    const listed = await request(app.getHttpServer())
      .get('/v1/admin/api-keys')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(
      listed.body.items.map((item: { name: string }) => item.name),
    ).toEqual(['owner', 'developer']);
    expect(JSON.stringify(listed.body)).not.toMatch(/token|secret|hash/i);

    await request(app.getHttpServer())
      .delete(`/v1/admin/api-keys/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${created.token}`)
      .expect(401);
  });

  it('forbids a developer key from managing keys but lets it call /v1/me', async () => {
    const { ownerToken } = await createTenant();
    const developer = await createKey(ownerToken, 'developer');
    await request(app.getHttpServer())
      .get('/v1/admin/api-keys')
      .set('Authorization', `Bearer ${developer.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${developer.token}`)
      .expect(200);
  });

  it('forbids granting a higher role than your own', async () => {
    const { ownerToken } = await createTenant();
    const adminKey = await createKey(ownerToken, 'admin');
    await request(app.getHttpServer())
      .post('/v1/admin/api-keys')
      .set('Authorization', `Bearer ${adminKey.token}`)
      .send({ name: 'escalation', role: 'owner' })
      .expect(403);
    await createKey(adminKey.token, 'developer');
  });

  it("cannot revoke another tenant's key", async () => {
    const first = await createTenant();
    const second = await createTenant();
    const secondKeys = await request(app.getHttpServer())
      .get('/v1/admin/api-keys')
      .set('Authorization', `Bearer ${second.ownerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/v1/admin/api-keys/${secondKeys.body.items[0].id}`)
      .set('Authorization', `Bearer ${first.ownerToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${second.ownerToken}`)
      .expect(200);
  });

  it('rejects a malformed key id with 400', async () => {
    const { ownerToken } = await createTenant();
    await request(app.getHttpServer())
      .delete('/v1/admin/api-keys/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('forbids an admin from revoking an owner key', async () => {
    const { ownerToken } = await createTenant();
    const adminKey = await createKey(ownerToken, 'admin');
    const [ownerKeyId] = await listKeyIds(ownerToken);
    await request(app.getHttpServer())
      .delete(`/v1/admin/api-keys/${ownerKeyId}`)
      .set('Authorization', `Bearer ${adminKey.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  });

  it('refuses to revoke the last owner key', async () => {
    const { ownerToken } = await createTenant();
    const [ownerKeyId] = await listKeyIds(ownerToken);
    await request(app.getHttpServer())
      .delete(`/v1/admin/api-keys/${ownerKeyId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  });

  it('lets an owner revoke another owner key while one remains', async () => {
    const { ownerToken } = await createTenant();
    const [firstOwnerKeyId] = await listKeyIds(ownerToken);
    const secondOwner = await createKey(ownerToken, 'owner');
    await request(app.getHttpServer())
      .delete(`/v1/admin/api-keys/${firstOwnerKeyId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${secondOwner.token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(401);
  });

  it('keeps an owner key when two owners revoke each other at the same time', async () => {
    for (let round = 0; round < 10; round += 1) {
      const { ownerToken } = await createTenant();
      const [firstKeyId] = await listKeyIds(ownerToken);
      const second = await createKey(ownerToken, 'owner');
      const revoke = (keyId: string, token: string) =>
        request(app.getHttpServer())
          .delete(`/v1/admin/api-keys/${keyId}`)
          .set('Authorization', `Bearer ${token}`);
      await Promise.all([
        revoke(second.id, ownerToken),
        revoke(firstKeyId, second.token),
      ]);
      const statuses = await Promise.all(
        [ownerToken, second.token].map(
          async (token) =>
            (
              await request(app.getHttpServer())
                .get('/v1/me')
                .set('Authorization', `Bearer ${token}`)
            ).status,
        ),
      );
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    }
  });
});
