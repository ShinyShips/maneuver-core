import type { HandlerContext, HandlerEvent, HandlerResponse } from '@netlify/functions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Handler = (event: HandlerEvent, context: HandlerContext) => Promise<HandlerResponse>;
let handler: Handler;
let upstream: ReturnType<typeof vi.fn>;

const ask = (provider: string, endpoint: string, headers = {}) =>
  handler(
    {
      httpMethod: 'GET',
      headers,
      queryStringParameters: { provider, endpoint },
    } as unknown as HandlerEvent,
    {} as HandlerContext
  );
const sentHeaders = () => upstream.mock.calls.at(-1)![1].headers;

beforeEach(async () => {
  // A fresh server, with nothing remembered.
  vi.resetModules();
  upstream = vi.fn(async () => new Response('{"teams":[]}'));
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('MATCH13_API_KEY', 'server-key');
  vi.stubEnv('TBA_API_KEY', 'tba-key');
  handler = (await import('../../../netlify/functions/api-proxy')).handler as unknown as Handler;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('asks match13 once for everyone, with the key only the server has', async () => {
  const first = await ask('match13', '/v1/events/2027casj/teams', { 'x-client-api-key': 'other' });
  const second = await ask('match13', '/v1/events/2027casj/teams');
  expect(first.statusCode).toBe(200);
  expect(second.body).toBe(first.body);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(upstream.mock.calls[0]![0]).toBe('https://actions.match13.com/v1/events/2027casj/teams');
  expect(sentHeaders().Authorization).toBe('Bearer server-key');
  expect(JSON.stringify([first, second])).not.toContain('server-key');
});

it('asks again after a failure', async () => {
  upstream.mockResolvedValueOnce(new Response('{}', { status: 429 }));
  expect((await ask('match13', '/v1/events/2027casj/teams')).statusCode).toBe(429);
  expect((await ask('match13', '/v1/events/2027casj/teams')).statusCode).toBe(200);
});

it('says so when there is no match13 key, and still serves Statbotics', async () => {
  vi.stubEnv('MATCH13_API_KEY', '');
  expect((await ask('match13', '/v1/events/2027casj/teams')).statusCode).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
  expect((await ask('statbotics', '/team_events?event=2027casj')).statusCode).toBe(200);
  expect(sentHeaders()).toEqual({ Accept: 'application/json' });
});

it('refuses everything the app does not need', async () => {
  for (const [provider, endpoint] of [
    ['match13', '/v1/teams/254'],
    ['match13', '/v1/years/2027/teams?page=1&limit=1000&scope=all'],
    ['statbotics', '/team_events?event=2027casj&limit=5'],
    ['constructor', '/events/2027'],
  ] as const) {
    expect((await ask(provider, endpoint)).statusCode).toBe(400);
  }
  expect(upstream).not.toHaveBeenCalled();
});

it('keeps The Blue Alliance as it was', async () => {
  await ask('tba', '/event/2027casj/teams/keys');
  await ask('tba', '/event/2027casj/teams/keys', { 'x-client-api-key': 'mine' });
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(upstream.mock.calls[0]![1].headers['X-TBA-Auth-Key']).toBe('tba-key');
  expect(sentHeaders()['X-TBA-Auth-Key']).toBe('mine');
});
