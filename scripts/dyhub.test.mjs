import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openLiveAnalytics, reportFilters } from './live-analytics.mjs';
import {
  DYHUB_CALLBACK_PATH,
  DyhubError,
  createDyhubService,
  loadDyhubConfig,
  verifyDyhubSignature,
} from './dyhub.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const ROOM_ID = '7214015683695250235';
const NOW = 1_770_000_000_000;
const BASE_ENV = {
  DYHUB_URL: 'http://dyhub.test:8757/',
  DYHUB_WEBHOOK_SECRET: 'dyhub-test-secret',
  LIVE_PUBLIC_URL: 'https://live.example.com/',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function signatureFor(body, secret = BASE_ENV.DYHUB_WEBHOOK_SECRET) {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

function event(overrides = {}) {
  return {
    id: 'evt-1',
    roomId: ROOM_ID,
    platform: 'douyin',
    type: 'chat',
    ts: NOW,
    receivedAt: NOW,
    user: { id: 'u-1', nickname: '小明' },
    data: { content: '烟花 新年快乐' },
    ...overrides,
  };
}

function createHarness({ env = BASE_ENV, fetchImpl, now = () => NOW, matchesCommand } = {}) {
  const comments = [];
  const outcomes = [];
  const service = createDyhubService({
    env,
    fetchImpl,
    now,
    matchesCommand: matchesCommand || ((text) => text.startsWith('烟花')),
    onComment: (comment) => {
      comments.push(comment);
      return outcomes.length ? outcomes.shift() : { ok: true };
    },
  });
  return { service, comments, outcomes };
}

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolveClose) => probe.close(resolveClose));
  return port;
}

test('loadDyhubConfig derives callback urls and reports missing settings', () => {
  const configured = loadDyhubConfig(BASE_ENV);
  assert.equal(configured.configured, true);
  assert.deepEqual(configured.missing, []);
  assert.equal(configured.baseUrl, 'http://dyhub.test:8757');
  assert.equal(configured.callbackUrl, `https://live.example.com${DYHUB_CALLBACK_PATH}`);

  const local = loadDyhubConfig({ DYHUB_WEBHOOK_SECRET: 'secret', LIVE_PORT: '9999' });
  assert.equal(local.baseUrl, 'http://127.0.0.1:8757');
  assert.equal(local.callbackUrl, `http://127.0.0.1:9999${DYHUB_CALLBACK_PATH}`);

  const explicit = loadDyhubConfig({ ...BASE_ENV, DYHUB_CALLBACK_URL: 'http://host.docker.internal:8787/custom/' });
  assert.equal(explicit.callbackUrl, 'http://host.docker.internal:8787/custom');

  const missing = loadDyhubConfig({});
  assert.equal(missing.configured, false);
  assert.deepEqual(missing.missing, ['DYHUB_WEBHOOK_SECRET']);

  const badUrl = loadDyhubConfig({ DYHUB_URL: 'ftp://bad', DYHUB_WEBHOOK_SECRET: 'secret' });
  assert.equal(badUrl.configured, false);
  assert.deepEqual(badUrl.missing, ['DYHUB_URL']);
});

test('signed member events retain actor identity and ignore repeats and arrivals after room close', async () => {
  const arrivals = [];
  const ended = [];
  const service = createDyhubService({
    env: BASE_ENV, onComment: () => assert.fail('arrival must not go into the fireworks queue'),
    fetchImpl: async () => jsonResponse({ webhook: { id: 'test-webhook' } }),
    onInteraction: user => arrivals.push(user),
    onRoomEnd: () => ended.push(true),
  });
  await service.startTask(ROOM_ID);
  const member = event({ type: 'member', data: { memberCount: 2 } });
  const send = payload => {
    const rawBody = JSON.stringify(payload);
    return service.handleCallback({ rawBody, headers: { 'x-dyhub-signature': signatureFor(rawBody) } });
  };
  assert.equal((await send({ ...member, roomId: '999999' })).body.ignored, 1);
  assert.equal((await send(member)).body.interactions, 1);
  assert.equal((await send(member)).body.duplicates, 1);
  await send(event({ type: 'roomStatus', data: { status: 'closed' } }));
  assert.equal((await send({ ...member, id: 'after-close' })).body.ignored, 1);
  assert.deepEqual(ended, [true]);
  assert.deepEqual(arrivals, [{ type: 'member', user: 'u-1', nickname: '小明', source: 'dyhub', room: ROOM_ID }]);
});

test('verifyDyhubSignature validates the HMAC header and rejects tampering', () => {
  const body = JSON.stringify(event());
  const header = signatureFor(body);
  assert.equal(verifyDyhubSignature({ 'x-dyhub-signature': header }, body, BASE_ENV.DYHUB_WEBHOOK_SECRET), true);
  assert.equal(verifyDyhubSignature({ 'x-dyhub-signature': [header] }, body, BASE_ENV.DYHUB_WEBHOOK_SECRET), true);
  assert.equal(
    verifyDyhubSignature({ 'x-dyhub-signature': signatureFor(body, 'wrong-secret') }, body, BASE_ENV.DYHUB_WEBHOOK_SECRET),
    false,
  );
  assert.equal(verifyDyhubSignature({ 'x-dyhub-signature': header }, `${body} `, BASE_ENV.DYHUB_WEBHOOK_SECRET), false);
  assert.equal(verifyDyhubSignature({ 'x-dyhub-signature': 'sha256=nothex' }, body, BASE_ENV.DYHUB_WEBHOOK_SECRET), false);
  assert.equal(verifyDyhubSignature({}, body, BASE_ENV.DYHUB_WEBHOOK_SECRET), false);
  assert.equal(verifyDyhubSignature({ 'x-dyhub-signature': header }, body, ''), false);
});

test('unconfigured service reports missing settings without exposing secrets', async () => {
  const { service } = createHarness({ env: {} });
  const status = service.status();
  assert.equal(status.configured, false);
  assert.deepEqual(status.missing, ['DYHUB_WEBHOOK_SECRET']);
  assert.equal(status.task.status, 'idle');
  assert.equal(JSON.stringify(status).includes('webhookSecret'), false);

  await assert.rejects(
    () => service.startTask(ROOM_ID),
    (error) => error instanceof DyhubError && error.status === 400 && /DYHUB_WEBHOOK_SECRET/.test(error.message),
  );
  const callback = await service.handleCallback({ headers: { 'x-dyhub-signature': 'sha256=x' }, rawBody: '{}' });
  assert.equal(callback.status, 503);
  assert.equal(callback.body.reason, 'webhook-secret-not-configured');
});

test('task calls register, refresh, adopt and remove dyhub webhooks', async () => {
  const calls = [];
  const callbackUrl = `https://live.example.com${DYHUB_CALLBACK_PATH}`;
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, headers: init.headers || {}, body });
    const path = new URL(url).pathname;
    if (path === '/api/webhooks' && method === 'POST') {
      return jsonResponse({
        ok: true,
        webhook: { id: 'wh_1', roomId: body.roomId, url: body.url, types: body.types },
        connecting: true,
      });
    }
    if (path === '/api/webhooks' && method === 'GET') {
      return jsonResponse({ webhooks: [{ id: 'wh_1', roomId: ROOM_ID, url: callbackUrl }] });
    }
    if (path === '/api/webhooks/wh_1' && method === 'DELETE') return jsonResponse({ ok: true });
    if (path === '/api/stats' && method === 'GET') {
      return jsonResponse({ rooms: [{ roomId: ROOM_ID, status: 'live' }] });
    }
    return jsonResponse({ error: 'not found' }, 404);
  };

  const { service } = createHarness({ fetchImpl });
  const started = await service.startTask(ROOM_ID);
  assert.equal(started.status, 'running');
  assert.equal(started.roomId, ROOM_ID);
  assert.equal(started.webhookId, 'wh_1');
  assert.equal(started.roomStatus, 'connecting');

  const register = calls[0];
  assert.equal(register.url, 'http://dyhub.test:8757/api/webhooks');
  assert.equal(register.method, 'POST');
  assert.deepEqual(register.body, {
    roomId: ROOM_ID,
    url: callbackUrl,
    secret: BASE_ENV.DYHUB_WEBHOOK_SECRET,
    types: ['chat', 'roomStatus'],
  });

  const refreshed = await service.refreshTask();
  assert.equal(refreshed.status, 'running');
  assert.equal(refreshed.roomStatus, 'live');
  assert.ok(calls.some((call) => call.url.endsWith('/api/stats') && call.method === 'GET'));
  assert.ok(calls.some((call) => call.url.endsWith('/api/webhooks') && call.method === 'GET'));

  const stopped = await service.stopTask();
  assert.equal(stopped.status, 'idle');
  assert.equal(stopped.webhookId, '');
  assert.ok(calls.some((call) => call.url.endsWith('/api/webhooks/wh_1') && call.method === 'DELETE'));

  const snapshot = service.status();
  assert.equal(JSON.stringify(snapshot).includes(BASE_ENV.DYHUB_WEBHOOK_SECRET), false);

  const { service: adoptService } = createHarness({ fetchImpl });
  const adopted = await adoptService.refreshTask(ROOM_ID);
  assert.equal(adopted.status, 'running');
  assert.equal(adopted.webhookId, 'wh_1');
  assert.equal(adopted.roomId, ROOM_ID);
});

test('a fresh live server recovers the existing DyHub subscription on a signed callback', async () => {
  const target = { id: 'existing', roomId: ROOM_ID, url: `https://live.example.com${DYHUB_CALLBACK_PATH}`, types: ['chat'] };
  const foreign = { id: 'foreign', roomId: ROOM_ID, url: 'https://somewhere-else.test/callback' };
  const targets = [target, foreign, { ...target, id: 'other', roomId: '7000000000000000001' }];
  let clock = NOW;
  let unavailable = true;
  let lookups = 0;
  const interactions = [];
  const service = createDyhubService({
    env: BASE_ENV, now: () => clock, matchesCommand: text => text === '新年快乐',
    onComment: () => ({ ok: true }),
    onInteraction: ({ text }) => text === '666' && interactions.push(text),
    fetchImpl: async (url, { method }) => {
      if (method === 'DELETE') return jsonResponse({ ok: true });
      if (url.endsWith('/api/stats')) return jsonResponse({ rooms: [{ roomId: ROOM_ID, status: 'live' }] });
      lookups++;
      return unavailable ? jsonResponse({}, 503) : jsonResponse({ webhooks: targets });
    },
  });
  const receive = (id, content, roomId = ROOM_ID, secret) => {
    const rawBody = JSON.stringify(event({ id, roomId, data: { content } }));
    return service.handleCallback({ rawBody, headers: { 'x-dyhub-signature': signatureFor(rawBody, secret) } });
  };

  assert.equal((await receive('bad', '666', ROOM_ID, 'wrong')).status, 401);
  assert.equal(lookups, 0);
  await service.restoreTask();
  assert.equal(service.status().task.status, 'idle');
  assert.equal((await receive('blessing', '新年快乐')).body.accepted, 1);
  assert.equal(lookups, 1, 'startup failures do not cause an API call for every comment');

  clock += 6000;
  unavailable = false;
  assert.equal((await receive('ambiguous', '666')).body.ignored, 1);
  assert.equal(service.status().task.status, 'idle', 'multiple rooms sharing the same address require an explicit choice');
  targets.pop();
  clock += 6000;
  const replays = await Promise.all([receive('same', '666'), receive('same', '666')]);
  assert.equal(replays.reduce((count, reply) => count + (reply.body.interactions ?? 0), 0), 1);
  assert.equal(replays.reduce((count, reply) => count + reply.body.duplicates, 0), 1);
  assert.equal(lookups, 3, 'concurrent callbacks share one subscription lookup');
  assert.equal(service.status().task.webhookId, 'existing');
  assert.equal(service.status().task.roomStatus, 'live');
  assert.equal((await receive('wrong-room', '666', '7000000000000000001')).body.staleRoom, true);

  await service.stopTask();
  clock += 6000;
  assert.equal((await receive('late', '666')).body.interactions, undefined);
  assert.equal(lookups, 3, 'an explicit stop must prevent automatic recovery');
  assert.deepEqual(interactions, ['666']);
});

test('task errors from dyhub and network failures are mapped clearly', async () => {
  const { service } = createHarness({
    fetchImpl: async () => jsonResponse({ error: 'room not found' }, 500),
  });
  await assert.rejects(
    () => service.startTask(ROOM_ID),
    (error) => error instanceof DyhubError && error.status === 502 && /room not found/.test(error.message),
  );
  assert.equal(service.status().task.status, 'error');
  assert.match(service.status().task.lastError, /room not found/);

  const { service: offline } = createHarness({
    fetchImpl: async () => {
      throw new Error('connect ECONNREFUSED');
    },
  });
  await assert.rejects(
    () => offline.startTask(ROOM_ID),
    (error) => error instanceof DyhubError && /无法连接 DyHub 中台/.test(error.message),
  );
  await assert.rejects(
    () => offline.startTask('abc'),
    (error) => error instanceof DyhubError && error.status === 400 && /直播间 ID/.test(error.message),
  );
});

test('signed chat callbacks filter, deduplicate and report counts', async () => {
  const { service, comments, outcomes } = createHarness();
  outcomes.push({ ok: true }, { ok: true }, { ok: false, reason: '待播队列已满，稍后再来' });

  const send = (payload, secret = BASE_ENV.DYHUB_WEBHOOK_SECRET) => {
    const rawBody = JSON.stringify(payload);
    return service.handleCallback({
      headers: { 'x-dyhub-signature': signatureFor(rawBody, secret) },
      rawBody,
    });
  };

  const first = event({ id: 'e1', user: { id: 'u1', nickname: '小明' }, data: { content: '烟花 新年快乐' } });
  assert.deepEqual((await send(first)).body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.deepEqual(
    (await send(event({ id: 'e2', user: { id: 'u2', nickname: '路人' }, data: { content: '大家好' } }))).body,
    { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 },
  );
  assert.deepEqual((await send(first)).body, { ok: true, accepted: 0, duplicates: 1, ignored: 0, rejected: 0 });
  assert.deepEqual(
    (await send(event({ id: 'e3', user: { nickname: '匿名' }, data: { content: '烟花 平安喜乐' } }))).body,
    { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 },
  );
  assert.deepEqual(
    (await send(event({ id: 'e4', user: { id: 'u3', nickname: '小红' }, data: { content: '烟花 心想事成' } }))).body,
    { ok: true, accepted: 0, duplicates: 0, ignored: 0, rejected: 1 },
  );
  assert.deepEqual(
    (await send({ ...event({ id: 'g1', type: 'gift' }), data: { giftName: '小心心' } })).body,
    { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 },
  );

  assert.deepEqual(comments, [
    { user: '小明', text: '烟花 新年快乐', userId: 'dyhub:u1' },
    { user: '匿名', text: '烟花 平安喜乐', userId: '' },
    { user: '小红', text: '烟花 心想事成', userId: 'dyhub:u3' },
  ]);
  const status = service.status();
  assert.equal(status.metrics.accepted, 2);
  assert.equal(status.metrics.duplicates, 1);
  assert.equal(status.metrics.ignored, 2);
  assert.equal(status.metrics.rejected, 1);
  assert.equal(status.metrics.lastCommentAt, NOW);
  assert.equal(status.metrics.lastAcceptedAt, NOW);
  assert.equal(status.metrics.lastReason, '待播队列已满，稍后再来');
});

test('chat callbacks translate Douyin emoji placeholders and rich parts', async () => {
  const { service, comments } = createHarness();

  const send = (payload) => {
    const rawBody = JSON.stringify(payload);
    return service.handleCallback({
      headers: { 'x-dyhub-signature': signatureFor(rawBody) },
      rawBody,
    });
  };

  const cases = [
    event({ id: 'emoji-1', data: { content: '烟花 [比心]' } }),
    event({
      id: 'emoji-2',
      data: {
        content: '烟花 [比心]',
        parts: [
          { type: 'text', text: '烟花 ' },
          { type: 'emote', url: 'https://example.test/bixin.png', name: '比心' },
        ],
      },
    }),
    event({ id: 'emoji-3', data: { content: '烟花 [爱心][玫瑰][赞]' } }),
    event({ id: 'emoji-4', data: { content: '烟花 😂🎉' } }),
    event({
      id: 'emoji-5',
      data: {
        content: '',
        parts: [
          { type: 'text', text: '烟花 ' },
          { type: 'mention', text: '@小明' },
          { type: 'emote', url: 'https://example.test/zan.png', name: '赞' },
        ],
      },
    }),
  ];

  for (const payload of cases) {
    assert.deepEqual((await send(payload)).body, {
      ok: true,
      accepted: 1,
      duplicates: 0,
      ignored: 0,
      rejected: 0,
    });
  }

  assert.deepEqual(
    (await send(event({ id: 'emoji-6', data: { content: '', parts: [], sticker: true } }))).body,
    { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 },
  );

  assert.deepEqual(
    comments.map((comment) => comment.text),
    ['烟花 🫰', '烟花 🫰', '烟花 ❤️🌹👍', '烟花 😂🎉', '烟花 @小明👍'],
  );
});

test('callbacks reject bad signatures/json and ignore stale rooms', async () => {
  const { service, comments } = createHarness({
    fetchImpl: async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/webhooks' && init.method === 'POST') {
        return jsonResponse({ ok: true, webhook: { id: 'wh_1' }, connecting: false });
      }
      return jsonResponse({}, 404);
    },
  });
  await service.startTask(ROOM_ID);

  const body = JSON.stringify(event());
  assert.equal((await service.handleCallback({ headers: {}, rawBody: body })).status, 401);
  assert.equal(
    (
      await service.handleCallback({
        headers: { 'x-dyhub-signature': signatureFor(body, 'wrong') },
        rawBody: body,
      })
    ).status,
    401,
  );
  const badJson = 'not-json';
  assert.equal(
    (await service.handleCallback({ headers: { 'x-dyhub-signature': signatureFor(badJson) }, rawBody: badJson }))
      .status,
    400,
  );
  const arrayBody = JSON.stringify([event()]);
  const arrayResult = await service.handleCallback({
    headers: { 'x-dyhub-signature': signatureFor(arrayBody) },
    rawBody: arrayBody,
  });
  assert.equal(arrayResult.status, 400);
  assert.equal(arrayResult.body.reason, 'invalid-event');

  const send = (payload) => {
    const rawBody = JSON.stringify(payload);
    return service.handleCallback({
      headers: { 'x-dyhub-signature': signatureFor(rawBody) },
      rawBody,
    });
  };

  const stale = await send(event({ id: 'stale-1', roomId: '7000000000000000001' }));
  assert.deepEqual(stale.body, { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0, staleRoom: true });

  const roomStatus = await send({
    ...event({ id: 'room-1', type: 'roomStatus' }),
    data: { status: 'closed' },
  });
  assert.equal(roomStatus.body.roomStatus, 'closed');
  assert.equal(service.status().task.roomStatus, 'closed');

  const matched = await send(event({ id: 'ok-1' }));
  assert.deepEqual(matched.body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.equal(comments.length, 1);
});

async function startMockDyhub() {
  const calls = [];
  const webhooks = new Map();
  const state = { roomId: '', roomStatus: '' };
  let idSeq = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url, 'http://localhost');
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, path: url.pathname, headers: req.headers, body });
      const send = (status, data) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };

      if (url.pathname === '/v1/systemone') {
        const { state, questions } = JSON.parse(raw);
        const comments = questions.firework_request ? { firework_request: state } : JSON.parse(state).comments;
        send(200, { answers: Object.fromEntries(Object.keys(questions).map(key =>
          [key, { noul: ['晚上好', '👍'].includes(comments[key]) ? 0 : 1 }])) });
        return;
      }

      if (url.pathname === '/api/webhooks' && req.method === 'GET') {
        send(200, { webhooks: [...webhooks.values()] });
        return;
      }
      if (url.pathname === '/api/webhooks' && req.method === 'POST') {
        const id = `wh_e2e_${++idSeq}`;
        const target = {
          id,
          roomId: body.roomId,
          url: body.url,
          secret: body.secret,
          types: body.types,
        };
        webhooks.set(id, target);
        state.roomId = body.roomId;
        state.roomStatus = 'connecting';
        send(200, { ok: true, webhook: target, connecting: true });
        return;
      }
      const deleteMatch = url.pathname.match(/^\/api\/webhooks\/([^/]+)$/);
      if (deleteMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(deleteMatch[1]);
        if (!webhooks.has(id)) {
          send(404, { error: 'not found' });
          return;
        }
        webhooks.delete(id);
        send(200, { ok: true });
        return;
      }
      if (url.pathname === '/api/stats' && req.method === 'GET') {
        send(200, { rooms: state.roomId ? [{ roomId: state.roomId, status: state.roomStatus }] : [] });
        return;
      }
      send(404, { error: 'not found' });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}`, calls, webhooks, state };
}

test('live server switches modes and ingests signed dyhub webhooks end to end', async (t) => {
  const upstream = await startMockDyhub();
  const livePort = await freePort();
  const liveToken = 'dyhub-e2e-live-token';
  const publicUrl = 'https://live.example.com';
  const pushSecret = 'dyhub-e2e-secret';
  const dataDir = mkdtempSync(resolve(tmpdir(), 'hanabi-server-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['scripts/live-server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      LIVE_DATA_DIR: dataDir,
      LIVE_PORT: String(livePort),
      LIVE_HOST: '127.0.0.1',
      LIVE_TOKEN: liveToken,
      LIVE_MAX_QUEUE: '30',
      LIVE_BLOCKLIST: '',
      LIVE_PUBLIC_URL: publicUrl,
      LIVE_DANMAKU_MODE: 'dyhub',
      TYPESAFE_API_KEY: 'local-test',
      TYPESAFE_API_URL: upstream.base,
      DOUYIN_APP_ID: '',
      DOUYIN_APP_SECRET: '',
      DOUYIN_PUSH_SECRET: '',
      DYHUB_URL: upstream.base,
      DYHUB_WEBHOOK_SECRET: pushSecret,
      DYHUB_CALLBACK_URL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
    await new Promise((resolveClose) => {
      upstream.server.close(() => resolveClose());
      upstream.server.closeAllConnections?.();
    });
  });

  const base = `http://127.0.0.1:${livePort}`;
  const api = (path, init = {}, { withToken = true } = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(withToken ? { 'x-live-token': liveToken } : {}),
        ...(init.headers || {}),
      },
    });

  let healthy = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await api('/api/live/health');
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {}
    await delay(50);
  }
  assert.equal(healthy, true, `live server did not start:\n${output}`);

  assert.equal((await api('/api/live/danmaku/status', {}, { withToken: false })).status, 401);
  assert.equal((await api('/api/live/dyhub/status', {}, { withToken: false })).status, 401);
  assert.equal((await api('/api/live/analytics', {}, { withToken: false })).status, 401);

  const initial = await (await api('/api/live/danmaku/status')).json();
  assert.equal(initial.mode, 'dyhub');
  assert.equal(initial.official.configured, false);
  assert.equal(initial.dyhub.configured, true);
  assert.equal(initial.dyhub.dyhubUrl, upstream.base);
  assert.equal(initial.dyhub.callbackUrl, `${publicUrl}${DYHUB_CALLBACK_PATH}`);
  assert.equal(initial.dyhub.task.status, 'idle');

  const blockedOfficial = await api('/api/live/douyin/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
  });
  assert.equal(blockedOfficial.status, 409);

  const startResponse = await api('/api/live/dyhub/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
  });
  assert.equal(startResponse.status, 200);
  const started = await startResponse.json();
  assert.equal(started.ok, true);
  assert.equal(started.task.status, 'running');
  assert.equal(started.task.roomId, ROOM_ID);
  assert.equal(started.task.webhookId, 'wh_e2e_1');
  assert.equal(started.task.roomStatus, 'connecting');

  const registerCall = upstream.calls.find((call) => call.path === '/api/webhooks' && call.method === 'POST');
  assert.ok(registerCall);
  assert.deepEqual(registerCall.body, {
    roomId: ROOM_ID,
    url: `${publicUrl}${DYHUB_CALLBACK_PATH}`,
    secret: pushSecret,
    types: ['chat', 'roomStatus', 'like'],
  });

  const sendEvent = async (payload, secret = pushSecret) => {
    const rawBody = JSON.stringify(payload);
    return fetch(`${base}${DYHUB_CALLBACK_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dyhub-signature': signatureFor(rawBody, secret),
      },
      body: rawBody,
    });
  };

  const first = event({ id: 'e2e-1', user: { id: 'open-a', nickname: '小明' }, data: { content: '烟花 新年快乐' } });
  const other = event({ id: 'e2e-2', user: { id: 'open-b', nickname: '路人' }, data: { content: '晚上好' } });
  const duplicate = event({
    id: 'e2e-1',
    user: { id: 'open-a', nickname: '小明' },
    data: { content: '烟花 新年快乐' },
  });
  const second = event({ id: 'e2e-3', user: first.user, data: { content: '烟花：平安喜乐' } });

  const firstResponse = await sendEvent(first);
  assert.equal(firstResponse.status, 200);
  assert.deepEqual(await firstResponse.json(), { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });

  const otherResponse = await sendEvent(other);
  assert.deepEqual(await otherResponse.json(), { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 });

  const duplicateResponse = await sendEvent(duplicate);
  assert.deepEqual(await duplicateResponse.json(), { ok: true, accepted: 0, duplicates: 1, ignored: 0, rejected: 0 });

  const secondResponse = await sendEvent(second);
  assert.deepEqual(await secondResponse.json(), { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });

  const emojiEvent = event({
    id: 'e2e-4',
    user: { id: 'open-c', nickname: '小晴' },
    data: { content: '烟花 [比心]' },
  });
  const partsEvent = event({
    id: 'e2e-5',
    user: { id: 'open-d', nickname: '阿乐😀' },
    data: {
      content: '',
      parts: [
        { type: 'text', text: '烟花 ' },
        { type: 'emote', url: 'https://example.test/bixin.png', name: '比心' },
      ],
    },
  });
  assert.deepEqual(await (await sendEvent(emojiEvent)).json(), {
    ok: true,
    accepted: 1,
    duplicates: 0,
    ignored: 0,
    rejected: 0,
  });
  assert.deepEqual(await (await sendEvent(partsEvent)).json(), {
    ok: true,
    accepted: 1,
    duplicates: 0,
    ignored: 0,
    rejected: 0,
  });

  const manualEmoji = await api('/api/live/manual', {
    method: 'POST',
    body: JSON.stringify({ user: '手动观众', text: '烟花 [比心][玫瑰]' }),
  });
  assert.deepEqual(await manualEmoji.json().then((body) => body.ok), true);
  const longEmoji = '👨‍👩‍👧‍👦'.repeat(13);
  const manualLong = await api('/api/live/manual', {
    method: 'POST',
    body: JSON.stringify({ user: '长弹幕', text: `烟花 ${longEmoji}` }),
  });
  assert.equal((await manualLong.json()).ok, true);

  assert.equal((await sendEvent(event({ id: 'bad' }), 'wrong-secret')).status, 401);

  const officialInactive = await fetch(`${base}/api/live/douyin/callback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '[]',
  });
  assert.equal(officialInactive.status, 200);
  assert.equal((await officialInactive.json()).inactiveMode, true);

  const liveState = await (await api('/api/live/state')).json();
  assert.deepEqual(
    liveState.queue.map((item) => [item.user, item.text]),
    [
      ['小明', '新年快乐'],
      ['小明', '平安喜乐'],
      ['小晴', '🫰'],
      ['阿乐😀', '🫰'],
      ['手动观众', '🫰🌹'],
      ['长弹幕', longEmoji],
    ],
  );
  assert.equal(liveState.queue.at(-1).screens.length, 2);
  assert.equal(liveState.queue.at(-1).screens.flat().join(''), longEmoji);
  assert.equal(liveState.queue.every((item) => !('userKey' in item)), true);

  const report = async (filters = '') => (await api('/api/live/analytics?' + filters)).json();
  const initialReport = await report(`room=${ROOM_ID}&source=chat`);
  assert.deepEqual(initialReport.summary, { triggered: 4, played: 0, viewers: 3 });
  assert.equal(initialReport.viewers[0].viewer, '小明');
  assert.equal(initialReport.viewers[0].triggered, 2);
  assert.equal((await report('source=operator')).summary.triggered, 2);
  assert.equal((await api('/api/live/analytics?from=20&to=10')).status, 400);

  const afterCallbacks = await (await api('/api/live/dyhub/status')).json();
  assert.equal(afterCallbacks.metrics.accepted, 4);
  assert.equal(afterCallbacks.metrics.duplicates, 1);
  assert.equal(afterCallbacks.metrics.ignored, 1);

  upstream.state.roomStatus = 'live';
  const refreshed = await (
    await api('/api/live/dyhub/task', {
      method: 'POST',
      body: JSON.stringify({ action: 'refresh', roomId: ROOM_ID }),
    })
  ).json();
  assert.equal(refreshed.task.status, 'running');
  assert.equal(refreshed.task.roomStatus, 'live');

  const invalidMode = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'unknown' }),
  });
  assert.equal(invalidMode.status, 400);

  const switched = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'official' }),
  });
  assert.equal(switched.status, 200);
  const switchedBody = await switched.json();
  assert.equal(switchedBody.mode, 'official');
  assert.equal(switchedBody.dyhub.task.status, 'idle');
  assert.equal(switchedBody.dyhub.task.webhookId, '');
  assert.ok(upstream.calls.some((call) => call.method === 'DELETE' && call.path === '/api/webhooks/wh_e2e_1'));

  const inactiveDyhub = await sendEvent(first);
  assert.equal(inactiveDyhub.status, 200);
  assert.equal((await inactiveDyhub.json()).inactiveMode, true);

  const blockedDyhub = await api('/api/live/dyhub/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
  });
  assert.equal(blockedDyhub.status, 409);

  const switchedBack = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'dyhub' }),
  });
  assert.equal(switchedBack.status, 200);
  assert.equal((await switchedBack.json()).mode, 'dyhub');

  const like = { id: 'like', type: 'like', every: 100, enabled: true, cooldown: 0, match: 'equals',
    words: [], action: 'show', mode: 'single', pool: [liveState.showCatalog[0].id] };
  const config = { visible: true, rules: [like,
    { ...like, id: 'follow', type: 'follow', every: 1, action: 'ambient', pool: ['ring'] },
    { ...like, id: 'gift', type: 'gift', every: 3, words: ['玫瑰'] },
    { ...like, id: 'chat', type: 'chat', every: 1, words: ['666', '[666]'], pool: ['tree'] }] };
  const save = () => api('/api/live/interactions', {
    method: 'POST', body: JSON.stringify({ expected: JSON.stringify(liveState.interactions), config }),
  });
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 409);
  const restarted = await (
    await api('/api/live/dyhub/task', {
      method: 'POST',
      body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
    })
  ).json();
  assert.equal(restarted.task.status, 'running');
  assert.equal(restarted.task.webhookId, 'wh_e2e_2');
  const registered = upstream.calls.filter(c => c.path === '/api/webhooks' && c.method === 'POST').at(-1);
  assert.deepEqual(registered.body.types, ['chat', 'roomStatus', 'like', 'gift', 'follow']);
  const snapshot = async () => (await api('/api/live/state')).json();
  for (const [id, data] of [
    ['plain-666', { content: '666' }],
    ['bracket-666', { content: '[666]' }],
    ['emote-666', { content: '666', parts: [{ type: 'emote', name: '666' }] }],
  ]) {
    const reply = await sendEvent(event({ id, data }));
    assert.equal((await reply.json()).interactions, 1, id);
    const shows = (await snapshot()).shows;
    assert.deepEqual(shows.map(({ show, mode, source }) => [show, mode, source]), [['tree', 'single', 'interaction']], id);
    await api('/api/live/control', { method: 'POST', body: JSON.stringify({ action: 'remove', id: shows[0].id }) });
  }
  const thumbsUp = await sendEvent(event({ id: 'thumbs-up', data: { content: '', parts: [{ type: 'emote', name: '赞' }] } }));
  assert.equal((await thumbsUp.json()).interactions, undefined);
  assert.equal((await snapshot()).shows.length, 0);
  // Rehearsals must neither consume one another's progress nor broadcast a show.
  const simulate = async (run, test, demo = false) => (await api('/api/live/interactions', {
    method: 'POST', body: JSON.stringify({ run, test, demo }),
  })).json();
  const likeTest = count => ({ type: 'like', count });
  assert.match((await simulate('one', likeTest(99))).progress[0], /99\/100/);
  assert.equal((await simulate('two', likeTest(1))).fired, 0);
  assert.equal((await simulate('one', likeTest(1))).samples[0].id, like.pool[0]);
  assert.equal((await simulate('one', { type: 'gift', name: '玫瑰', count: 2 })).samples[0].id, 'single');
  assert.equal((await simulate('one', { type: 'gift', name: '玫瑰', count: 1 })).fired, 1);
  assert.equal((await simulate('one', { type: 'chat', text: '666' })).fired, 1);
  const burst = await simulate('one', likeTest(1000000), true);
  assert.equal(burst.samples.filter(x => x.action === 'ambient').length, 10);
  assert.equal(burst.samples.filter(x => x.action === 'show').length, 2);
  const afterTests = await snapshot();
  assert.equal(afterTests.shows.length, 0);
  assert.equal(afterTests.queue.length, liveState.queue.length);
  assert.match(afterTests.hints[0], / 0\/100/);
  const trigger = async event => (await api('/api/live/trigger', {
    method: 'POST', body: JSON.stringify(event),
  })).json();
  assert.equal((await trigger({ type: 'chat', text: '666' })).ok, false);
  assert.equal((await trigger(likeTest(-1))).ok, false);
  assert.equal((await trigger({ type: 'gift', name: '玫瑰', count: 3 })).fired, 1);
  assert.equal((await trigger(likeTest(100))).fired, 1);
  const triggeredShows = (await snapshot()).shows;
  assert.equal(triggeredShows.length, 2);
  assert.equal(triggeredShows.find(item => item.gift).user, '匿名观众');
  for (const show of (await snapshot()).shows) {
    await api('/api/live/control', { method: 'POST', body: JSON.stringify({ action: 'remove', id: show.id }) });
  }
  assert.equal((await snapshot()).shows.length, 0);
  // Example rules use real playback, with counters separate from viewers and dry runs.
  assert.equal((await trigger({ ...likeTest(1), demoRun: '' })).ok, false);
  assert.match((await trigger({ ...likeTest(1), demoRun: 'one' })).progress[0], /1\/20/);
  assert.match((await trigger({ ...likeTest(1), demoRun: 'two' })).progress[0], /1\/20/);
  assert.match((await snapshot()).hints[0], / 0\/100/);
  assert.equal((await trigger({ type: 'gift', name: '星星', count: 10, demoRun: 'one' })).fired, 1);
  const demoChat = await api('/api/live/messages', {
    method: 'POST', body: JSON.stringify({ text: '圣诞快乐', demoRun: 'one' }),
  });
  assert.equal((await demoChat.json()).fired, 1);
  const demoShows = (await snapshot()).shows;
  assert.deepEqual(demoShows.map(item => item.show), ['phoenix', 'tree']);
  for (const show of demoShows) {
    await api('/api/live/control', { method: 'POST', body: JSON.stringify({ action: 'remove', id: show.id }) });
  }
  assert.equal((await api('/api/live/gifts', {}, { withToken: false })).status, 401);
  for (const [price, style] of [[undefined, 'single'], [9, 'single'], [10, 'double'], [100, 'triple'], [500, 'special'], [1000, 'gala']]) {
    const result = await trigger({ type: 'gift', name: '烟花城堡', nickname: '阿宁', count: 2,
      unit: 'diamond', price, demoRun: 'tiers', note: '晚上好' });
    assert.equal(result.fired, 1);
    assert.match(result.message, /赠言未展示/);
    const [item] = (await snapshot()).shows;
    assert.equal(item.text, '谢谢你');
    assert.equal(item.gift.style, style);
    assert.equal(item.gift.count, 2);
    assert.equal(item.user, '阿宁');
    await api('/api/live/control', { method: 'POST', body: JSON.stringify({ action: 'remove', id: item.id }) });
  }
  const follows = async (id, action) => (await sendEvent(event({ id, type: 'follow', data: { action } }))).json();
  assert.equal((await follows('share', 2)).ignored, 1);
  assert.equal((await follows('follow1', 1)).interactions, 1);
  assert.equal((await follows('follow2', 1)).interactions, 0);
  assert.deepEqual((await (await api('/api/live/gifts')).json()).items, []);
  const likes = event({ id: 'likes', type: 'like', data: { count: 78, total: 9800 } });
  await sendEvent(likes);
  await sendEvent(likes);
  assert.match((await snapshot()).hints[0], /78\/100/);
  await sendEvent(event({ id: 'more', type: 'like', data: { count: 22 } }));
  const writeBlock = resolve(dataDir, 'gift-library.json.tmp');
  mkdirSync(writeBlock);
  await sendEvent(event({ id: 'note', user: first.user, data: { content: '赠言 生日快乐' } }));
  for (const [i, repeatCount] of [1, 2, 3, 3].entries()) {
    await sendEvent(event({ id: 'gift-' + i, type: 'gift', user: first.user,
      data: { repeatCount, giftName: '玫瑰', giftId: 'r1', diamondCount: 12, groupId: 'g', combo: true } }));
  }
  assert.equal((await snapshot()).shows.length, 2);
  assert.deepEqual((await (await api('/api/live/gifts')).json()).items,
    [{ source: 'dyhub', id: 'r1', name: '玫瑰', price: 12, count: 3 }]);
  const chat = await sendEvent(event({ id: 'hit', user: first.user, data: { content: '666' } }));
  assert.equal((await chat.json()).interactions, 1);
  assert.equal((await snapshot()).queue.length, liveState.queue.length);
  const next = async () => (await api('/api/live/next', { method: 'POST' })).json();
  const firstShow = await next();
  assert.equal(firstShow.source, 'gift');
  assert.deepEqual(firstShow.gift, { style: 'special', name: '玫瑰', count: 3 });
  assert.equal(firstShow.user, '小明');
  assert.equal(firstShow.text, '生日快乐');
  const receipts = ids => api('/api/live/playback', { method: 'POST', body: JSON.stringify({
    display: '0123456789abcdef0123456789abcdef', receipts: ids.map(id => ({ id })),
  }) });
  assert.equal((await report('source=gift')).records[0].playedAt, null);
  assert.equal((await receipts([firstShow.id, firstShow.id])).status, 200);
  const giftReport = await report('source=gift');
  assert.deepEqual(giftReport.summary, { triggered: 1, played: 1, viewers: 1 });
  assert.equal(giftReport.records[0].detail, '玫瑰 × 3');
  assert.equal(giftReport.records[0].actor, initialReport.viewers[0].actor);
  await api('/api/live/done', { method: 'POST', body: JSON.stringify(firstShow) });
  const batch = await next();
  assert.ok(!batch.show, 'a queued blessing follows the first interactive show');
  assert.ok(batch.members.length > 1);
  assert.equal((await receipts([batch.members[0].id])).status, 200);
  const partial = await report(`source=chat&viewer=${initialReport.viewers[0].actor}`);
  assert.deepEqual(partial.summary, { triggered: 3, played: 1, viewers: 1 });

  const stopped = await (
    await api('/api/live/dyhub/task', {
      method: 'POST',
      body: JSON.stringify({ action: 'stop' }),
    })
  ).json();
  assert.equal(stopped.task.status, 'idle');
  assert.ok(upstream.calls.some((call) => call.method === 'DELETE' && call.path === '/api/webhooks/wh_e2e_2'));

  const post = async (path, body) => (await api('/api/live/' + path, {
    method: 'POST', body: JSON.stringify(body),
  })).json();
  const control = (action, fields) => post('control', { action, ...fields });
  const startReceiving = () => post('dyhub/task', { action: 'start', roomId: ROOM_ID });
  const member = (id, fields) => event({ id, type: 'member', data: { memberCount: 420 }, ...fields });
  const enter = async (id, fields) => (await sendEvent(member(id, fields))).json();
  const welcome = (await snapshot()).welcome;
  assert.equal(welcome.enabled, false);
  assert.equal((await enter('stopped')).ignored, 1);
  const ambientWelcome = { ...welcome, enabled: true, ambient: ['ring', 'peony'] };
  assert.equal((await control('welcome', { value: ambientWelcome, expected: JSON.stringify(welcome) })).ok, true);
  assert.equal((await startReceiving()).ok, true);
  assert.deepEqual(upstream.calls.findLast(call => call.method === 'POST').body.types,
    ['chat', 'roomStatus', 'like', 'gift', 'follow', 'member']);

  // Read through the same event stream as the live display, including unrelated state frames.
  const stream = await api('/api/live/events', { signal: AbortSignal.timeout(5000) });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel().catch(() => {}));
  let buffered = '';
  async function welcomeEvent() {
    for (;;) {
      const end = buffered.indexOf('\n\n');
      if (end < 0) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        buffered += value;
        continue;
      }
      const message = JSON.parse(buffered.slice(6, end));
      buffered = buffered.slice(end + 2);
      if (message.type === 'welcome') return message;
    }
  }
  assert.equal((await sendEvent(member('bad-member'), 'wrong-secret')).status, 401);
  assert.equal((await enter('wrong-room', { roomId: '7000000000000000001' })).staleRoom, true);
  assert.equal((await enter('ambient-member')).interactions, 1);
  const ambientNotice = await welcomeEvent();
  assert.equal(ambientNotice.user, '小明');
  assert.ok(ambientWelcome.ambient.includes(ambientNotice.style));
  assert.equal((await receipts([ambientNotice.effectId, ambientNotice.styleId])).status, 200);
  assert.deepEqual((await report('source=member')).summary, { triggered: 2, played: 2, viewers: 1 });
  assert.equal((await enter('ambient-member')).duplicates, 1);
  assert.equal((await enter('too-soon')).interactions, 0);
  assert.deepEqual((await snapshot()).shows, []);

  const largeWelcome = { ...ambientWelcome, mode: 'show', show: ['heart-deluxe'] };
  assert.equal((await control('welcome', { value: largeWelcome, expected: JSON.stringify(ambientWelcome) })).ok, true);
  assert.equal((await control('nickname', { value: false })).ok, true);
  assert.equal((await startReceiving()).ok, true);
  assert.equal((await enter('busy-member')).interactions, 1);
  assert.equal((await welcomeEvent()).user, null);
  assert.deepEqual((await snapshot()).shows, []);

  await control('clear');
  await control('skip');
  assert.equal((await startReceiving()).ok, true);
  assert.equal((await enter('racing-member')).interactions, 1);
  await welcomeEvent();
  assert.equal((await post('manual', { text: '祝福先放' })).ok, true);
  const blessing = await next();
  assert.equal(blessing.text, '祝福先放');
  assert.deepEqual((await snapshot()).shows, []);
  await post('done', blessing);

  assert.equal((await startReceiving()).ok, true);
  assert.equal((await enter('large-member')).interactions, 1);
  assert.equal((await welcomeEvent()).style, undefined);
  const welcomeShow = await next();
  assert.deepEqual([welcomeShow.source, welcomeShow.show, welcomeShow.mode], ['welcome', 'heart-deluxe', 'single']);
  await control('pause');
  assert.equal((await snapshot()).nowPlaying, null);
  assert.equal((await enter('paused-member')).interactions, 0);
  await reader.cancel();

  assert.equal(output.includes(pushSecret), false);
  await delay(850);
  const failed = await (await api('/api/live/gifts')).json();
  assert.equal(failed.error, true);
  rmSync(writeBlock, { recursive: true });
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
  assert.deepEqual(JSON.parse(readFileSync(resolve(dataDir, 'gift-library.json'), 'utf8')).items, failed.items);
  const savedReport = openLiveAnalytics(dataDir);
  try {
    const filters = reportFilters(new URLSearchParams({ source: 'gift', room: ROOM_ID }));
    assert.deepEqual({ ...savedReport.report(filters).summary }, giftReport.summary);
  } finally {
    savedReport.close();
  }
});
