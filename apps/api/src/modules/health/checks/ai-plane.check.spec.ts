import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppConfig } from '../../../config/config.js';
import { AiPlaneCheck } from './ai-plane.check.js';

const TOKEN = 't'.repeat(32);
let server: Server;
let baseUrl: string;
let receivedAuthorization: string | undefined;
let answerStatus = 200;

const configFor = (aiServiceUrl: string): AppConfig => ({
  PORT: 3000,
  DATABASE_URL: 'postgres://unused@localhost/unused',
  REDIS_URL: 'redis://localhost:6379',
  AI_SERVICE_URL: aiServiceUrl,
  INTERNAL_SERVICE_TOKEN: TOKEN,
  API_KEY_PEPPER: 'p'.repeat(32),
  PLATFORM_ADMIN_TOKEN: 'a'.repeat(32),
});

beforeAll(async () => {
  server = createServer((request, response) => {
    receivedAuthorization = request.headers.authorization;
    response
      .writeHead(request.url === '/internal/health' ? answerStatus : 404)
      .end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('AiPlaneCheck', () => {
  it('sends the service token and is up when the AI plane answers 200', async () => {
    answerStatus = 200;
    await expect(new AiPlaneCheck(configFor(baseUrl)).isUp()).resolves.toBe(
      true,
    );
    expect(receivedAuthorization).toBe(`Bearer ${TOKEN}`);
  });

  it('is down when the AI plane answers 503', async () => {
    answerStatus = 503;
    await expect(new AiPlaneCheck(configFor(baseUrl)).isUp()).resolves.toBe(
      false,
    );
  });
});
