import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  DOUYIN_CALLBACK_PATH,
  DOUYIN_COMMENT_MSG_TYPE,
  DouyinError,
  createDouyinService,
  douyinSignature,
} from './douyin.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const ROOM_ID = '7214015683695250235';
const NOW = 1_770_000_000_000;
const BASE_ENV = {
  DOUYIN_APP_ID: 'tt-test-app',
  DOUYIN_APP_SECRET: 'test-app-secret',
  DOUYIN_PUSH_SECRET: 'test-push-secret',
  LIVE_PUBLIC_URL: 'https://live.example.com/',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function rawResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function signedHeaders(body, options = {}) {
  const {
    room = ROOM_ID,
    msgType = DOUYIN_COMMENT_MSG_TYPE,
    secret = BASE_ENV.DOUYIN_PUSH_SECRET,
    nonce = 'nonce123',
    timestamp = String(NOW),
  } = options;
  const headers = {
    'x-nonce-str': nonce,
    'x-timestamp': timestamp,
    'x-roomid': room,
    'x-msg-type': msgType,
    'content-type': 'application/json',
  };
  headers['x-signature'] = douyinSignature(headers, body, secret);
  return headers;
}

function createHarness({ env = BASE_ENV, fetchImpl, now = () => NOW, matchesCommand } = {}) {
  const comments = [];
  const outcomes = [];
  const service = createDouyinService({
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

async function startMockUpstream() {
  const calls = [];
  const state = { taskStatus: 1 };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url, 'http://localhost');
      calls.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: req.headers,
        body: raw ? JSON.parse(raw) : null,
      });
      const send = (status, data) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(typeof data === 'string' ? data : JSON.stringify(data));
      };

      if (url.pathname === '/v1/systemone') {
        const { state, questions } = JSON.parse(raw);
        const comments = questions.firework_request ? { firework_request: state } : JSON.parse(state).comments;
        send(200, { answers: Object.fromEntries(Object.keys(questions).map(key =>
          [key, { noul: comments[key] === '晚上好' ? 0 : 1 }])) });
        return;
      }

      if (url.pathname === '/api/apps/v2/token' && req.method === 'POST') {
        send(200, { err_no: 0, data: { access_token: 'mock-access-token', expires_in: 7200 } });
        return;
      }
      if (url.pathname === '/api/live_data/task/start' && req.method === 'POST') {
        state.taskStatus = 3;
        send(200, { err_no: 0, data: { task_id: 'mock-task' } });
        return;
      }
      if (url.pathname === '/api/live_data/task/stop' && req.method === 'POST') {
        state.taskStatus = 1;
        send(200, { err_no: 0, data: {} });
        return;
      }
      if (url.pathname === '/api/live_data/task/get' && req.method === 'GET') {
        send(200, { err_no: 0, data: { status: state.taskStatus } });
        return;
      }
      if (url.pathname === '/api/webcastmate/info' && req.method === 'POST') {
        send(
          200,
          `{"err_no":0,"data":{"info":{"room_id":${ROOM_ID},"anchor_open_id":"anchor-1","nick_name":"测试主播"}}}`,
        );
        return;
      }
      send(404, { err_no: 404 });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}`, calls, state };
}

test('douyinSignature matches the official documentation example', () => {
  const headers = {
    'x-nonce-str': '123456',
    'x-timestamp': '456789',
    'x-roomid': '268',
    'x-msg-type': 'live_gift',
  };
  assert.equal(douyinSignature(headers, 'abc123你好', '123abc'), 'PDcKhdlsrKEJif6uMKD2dw==');

  const withExtra = { ...headers, 'content-type': 'application/json', 'x-signature': 'ignored' };
  assert.equal(douyinSignature(withExtra, 'abc123你好', '123abc'), 'PDcKhdlsrKEJif6uMKD2dw==');
});

test('unconfigured service reports missing env without exposing values', async () => {
  const { service } = createHarness({ env: {} });
  const status = service.status();
  assert.equal(status.configured, false);
  assert.deepEqual(status.missing, ['DOUYIN_APP_ID', 'DOUYIN_APP_SECRET', 'DOUYIN_PUSH_SECRET']);
  assert.equal(status.callbackUrl, '');
  assert.equal(status.callbackPath, DOUYIN_CALLBACK_PATH);

  await assert.rejects(
    () => service.startTask('123456'),
    (error) => error instanceof DouyinError && error.status === 400 && error.message.includes('DOUYIN_APP_ID'),
  );
  assert.equal((await service.handleCallback({ headers: {}, rawBody: '' })).status, 503);
});

test('task APIs reuse the access token and map remote task status', async () => {
  const calls = [];
  let tokenCount = 0;
  let remoteStatus = 3;
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({
      url: target,
      method: init.method,
      headers: init.headers,
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (target.endsWith('/api/apps/v2/token')) {
      tokenCount += 1;
      return jsonResponse({ err_no: 0, data: { access_token: `token-${tokenCount}`, expires_in: 7200 } });
    }
    if (target.endsWith('/api/live_data/task/start')) {
      return jsonResponse({ err_no: 0, data: { task_id: 'task-1' } });
    }
    if (target.endsWith('/api/live_data/task/stop')) {
      return jsonResponse({ err_no: 0, data: {} });
    }
    if (target.includes('/api/live_data/task/get?')) {
      return jsonResponse({ err_no: 0, data: { status: remoteStatus } });
    }
    throw new Error(`unexpected ${target}`);
  };

  const { service } = createHarness({ fetchImpl });
  const started = await service.startTask(ROOM_ID);
  assert.equal(started.status, 'running');
  assert.equal(started.roomId, ROOM_ID);
  assert.equal(started.startedAt, NOW);
  assert.equal(tokenCount, 1);
  assert.equal(calls[0].url, 'https://developer.toutiao.com/api/apps/v2/token');
  assert.deepEqual(calls[0].body, {
    appid: BASE_ENV.DOUYIN_APP_ID,
    secret: BASE_ENV.DOUYIN_APP_SECRET,
    grant_type: 'client_credential',
  });
  assert.equal(calls[1].url, 'https://webcast.bytedance.com/api/live_data/task/start');
  assert.equal(calls[1].headers['access-token'], 'token-1');
  assert.equal(calls[1].body.appid, BASE_ENV.DOUYIN_APP_ID);
  assert.equal(calls[1].body.msg_type, 'live_comment');
  assert.equal(calls[1].body.roomid, ROOM_ID);

  remoteStatus = 2;
  const pending = await service.refreshTask();
  assert.equal(pending.status, 'pending');
  assert.equal(pending.startedAt, 0);
  assert.equal(calls[2].method, 'GET');
  const getUrl = new URL(calls[2].url);
  assert.equal(getUrl.searchParams.get('appid'), BASE_ENV.DOUYIN_APP_ID);
  assert.equal(getUrl.searchParams.get('msg_type'), 'live_comment');
  assert.equal(getUrl.searchParams.get('roomid'), ROOM_ID);
  assert.equal(tokenCount, 1);

  remoteStatus = 1;
  assert.equal((await service.refreshTask()).status, 'idle');
  remoteStatus = 3;
  assert.equal((await service.refreshTask()).status, 'running');

  const stopped = await service.stopTask();
  assert.equal(stopped.status, 'idle');
  assert.equal(tokenCount, 1);
  const stopCall = calls[calls.length - 1];
  assert.equal(stopCall.url, 'https://webcast.bytedance.com/api/live_data/task/stop');
  assert.equal(stopCall.body.roomid, ROOM_ID);
  assert.equal(service.status().task.status, 'idle');

  const serialized = JSON.stringify(service.status());
  assert.equal(serialized.includes(BASE_ENV.DOUYIN_PUSH_SECRET), false);
  assert.equal(serialized.includes(BASE_ENV.DOUYIN_APP_SECRET), false);
  assert.equal(serialized.includes('token-1'), false);
  assert.equal(service.status().callbackUrl, 'https://live.example.com/api/live/douyin/callback');
});

test('expired access token is refreshed once', async () => {
  let tokenCount = 0;
  const startTokens = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith('/api/apps/v2/token')) {
      tokenCount += 1;
      return jsonResponse({ err_no: 0, data: { access_token: `token-${tokenCount}`, expires_in: 7200 } });
    }
    if (target.endsWith('/api/live_data/task/start')) {
      startTokens.push(init.headers['access-token']);
      return jsonResponse(
        init.headers['access-token'] === 'token-1'
          ? { err_no: 40022, err_msg: 'invalid token' }
          : { err_no: 0, data: {} },
      );
    }
    throw new Error(`unexpected ${target}`);
  };

  const { service } = createHarness({ fetchImpl });
  const started = await service.startTask(ROOM_ID);
  assert.equal(started.status, 'running');
  assert.equal(tokenCount, 2);
  assert.deepEqual(startTokens, ['token-1', 'token-2']);
});

test('upstream errors are mapped to actionable messages', async () => {
  const startRejected = async (url) => {
    if (String(url).endsWith('/api/apps/v2/token')) {
      return jsonResponse({ err_no: 0, data: { access_token: 'token-1', expires_in: 7200 } });
    }
    return jsonResponse({ err_no: 5003019, err_msg: 'room not found' });
  };
  const { service } = createHarness({ fetchImpl: startRejected });
  await assert.rejects(
    () => service.startTask(ROOM_ID),
    (error) => error instanceof DouyinError && error.message.includes('主播未开播'),
  );
  assert.equal(service.status().task.status, 'error');
  assert.match(service.status().task.lastError, /主播未开播/);

  const badTokenFetch = async () => jsonResponse({ err_no: 40015, err_msg: 'invalid appid' });
  const { service: badService } = createHarness({ fetchImpl: badTokenFetch });
  await assert.rejects(
    () => badService.startTask(ROOM_ID),
    (error) => error.message.includes('AppID 无效'),
  );
});

test('launch resolves a 19-digit room_id without precision loss and starts the task', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({
      url: target,
      headers: init.headers,
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (target.endsWith('/api/apps/v2/token')) {
      return jsonResponse({ err_no: 0, data: { access_token: 'token-1', expires_in: 7200 } });
    }
    if (target.endsWith('/api/webcastmate/info')) {
      return rawResponse(
        `{"err_no":0,"data":{"info":{"room_id":${ROOM_ID},"anchor_open_id":"anchor-1","nick_name":"主播"}}}`,
      );
    }
    if (target.endsWith('/api/live_data/task/start')) {
      return jsonResponse({ err_no: 0, data: { task_id: 't' } });
    }
    throw new Error(`unexpected ${target}`);
  };

  const { service } = createHarness({ fetchImpl });
  const launched = await service.launch('launch-token-123');
  assert.equal(launched.roomId, ROOM_ID);
  assert.equal(launched.task.status, 'running');

  const infoCall = calls.find((call) => call.url.endsWith('/api/webcastmate/info'));
  assert.equal(infoCall.headers['x-token'], 'token-1');
  assert.deepEqual(infoCall.body, { token: 'launch-token-123' });
  const startCall = calls.find((call) => call.url.endsWith('/api/live_data/task/start'));
  assert.equal(startCall.body.roomid, ROOM_ID);

  await assert.rejects(
    () => service.launch('x'),
    (error) => error instanceof DouyinError && error.status === 400,
  );
  assert.equal(calls.filter((call) => call.url.endsWith('/api/webcastmate/info')).length, 1);
});

test('signed comment callback filters, deduplicates and reports counts', async () => {
  const { service, comments, outcomes } = createHarness();
  outcomes.push({ ok: true }, { ok: true }, { ok: false, reason: '待播队列已满，稍后再来' });
  const payload = [
    { msg_id: 'm1', sec_openid: 'open-1', content: '烟花 新年快乐', nickname: '  @小明  ', timestamp: NOW },
    { msg_id: 'm2', sec_openid: 'open-2', content: '大家晚上好', nickname: '小红', timestamp: NOW },
    { msg_id: 'm1', sec_openid: 'open-1', content: '烟花 新年快乐', nickname: '  @小明  ', timestamp: NOW },
    { msg_id: 'm4', sec_openid: '', content: '烟花 万事如意', nickname: '匿名', timestamp: NOW },
    { msg_id: 'm3', sec_openid: 'open-1', content: '烟花 平安喜乐', nickname: '小明', timestamp: NOW },
  ];
  const rawBody = JSON.stringify(payload);
  const result = await service.handleCallback({ headers: signedHeaders(rawBody), rawBody });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, accepted: 2, duplicates: 1, ignored: 1, rejected: 1 });
  assert.equal(comments.length, 3);
  assert.deepEqual(comments[0], { user: '  @小明  ', text: '烟花 新年快乐', userId: 'douyin:open-1' });
  assert.deepEqual(comments[1], { user: '匿名', text: '烟花 万事如意', userId: '' });
  assert.equal(comments[2].userId, 'douyin:open-1');

  const status = service.status();
  assert.equal(status.metrics.accepted, 2);
  assert.equal(status.metrics.duplicates, 1);
  assert.equal(status.metrics.ignored, 1);
  assert.equal(status.metrics.rejected, 1);
  assert.equal(status.metrics.lastCommentAt, NOW);
  assert.equal(status.metrics.lastAcceptedAt, NOW);
  assert.equal(status.metrics.lastReason, '待播队列已满，稍后再来');
});

test('callback awaits async command matchers for batched natural-language comments', async () => {
  const { service, comments } = createHarness({
    matchesCommand: async (text) => text === '帮我放个新年快乐',
  });
  const rawBody = JSON.stringify([
    { msg_id: 'async-1', sec_openid: 'open-a', content: '帮我放个新年快乐', nickname: '小明', timestamp: NOW },
    { msg_id: 'async-2', sec_openid: 'open-b', content: '大家晚上好', nickname: '小红', timestamp: NOW },
  ]);
  const result = await service.handleCallback({ headers: signedHeaders(rawBody), rawBody });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, accepted: 1, duplicates: 0, ignored: 1, rejected: 0 });
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, '帮我放个新年快乐');
});

test('callback rejects bad signatures and bad json, and ignores other message types', async () => {
  const payload = [{ msg_id: 'm1', sec_openid: 'open-1', content: '烟花 新年快乐', nickname: '小明' }];
  const rawBody = JSON.stringify(payload);
  const { service, comments } = createHarness();
  const headers = signedHeaders(rawBody);

  assert.equal((await service.handleCallback({ headers, rawBody: `${rawBody} ` })).status, 401);
  assert.equal((await service.handleCallback({ headers: { ...headers, 'x-signature': '' }, rawBody })).status, 401);

  const badJson = '{not-json';
  assert.equal((await service.handleCallback({ headers: signedHeaders(badJson), rawBody: badJson })).status, 400);

  const giftResult = await service.handleCallback({ headers: signedHeaders(rawBody, { msgType: 'live_gift' }), rawBody });
  assert.equal(giftResult.status, 200);
  assert.equal(giftResult.body.ignored, 1);
  assert.equal(comments.length, 0);
  assert.equal(service.status().metrics.accepted, 0);
});

test('callback ignores stale room ids while a task is running', async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/api/apps/v2/token')) {
      return jsonResponse({ err_no: 0, data: { access_token: 't', expires_in: 7200 } });
    }
    if (String(url).endsWith('/api/live_data/task/start')) {
      return jsonResponse({ err_no: 0, data: {} });
    }
    throw new Error(`unexpected ${url}`);
  };
  const { service, comments } = createHarness({ fetchImpl });
  await service.startTask(ROOM_ID);

  const rawBody = JSON.stringify([
    { msg_id: 'm1', sec_openid: 'open-1', content: '烟花 新年快乐', nickname: '小明' },
  ]);
  const stale = await service.handleCallback({
    headers: signedHeaders(rawBody, { room: '1234567890123456789' }),
    rawBody,
  });
  assert.equal(stale.status, 200);
  assert.equal(stale.body.staleRoom, true);
  assert.equal(stale.body.ignored, 1);
  assert.equal(comments.length, 0);
  assert.equal(service.status().metrics.ignored, 1);

  const fresh = await service.handleCallback({ headers: signedHeaders(rawBody), rawBody });
  assert.equal(fresh.body.accepted, 1);
  assert.equal(comments.length, 1);
});

test('live server ingests signed Douyin callbacks end to end with a mock upstream', async (t) => {
  const upstream = await startMockUpstream();
  const livePort = await freePort();
  const liveToken = 'local-live-token';
  const publicUrl = 'https://live.example.test';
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
      LIVE_DANMAKU_MODE: 'official',
      TYPESAFE_API_KEY: 'local-test',
      TYPESAFE_API_URL: upstream.base,
      DOUYIN_APP_ID: 'tt-e2e-app',
      DOUYIN_APP_SECRET: 'e2e-app-secret',
      DOUYIN_PUSH_SECRET: BASE_ENV.DOUYIN_PUSH_SECRET,
      DOUYIN_API_BASE_URL: upstream.base,
      DOUYIN_WEBCAST_BASE_URL: upstream.base,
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

  assert.equal((await api('/api/live/douyin/status', {}, { withToken: false })).status, 401);

  const status = await (await api('/api/live/douyin/status')).json();
  assert.equal(status.ok, true);
  assert.equal(status.configured, true);
  assert.deepEqual(status.missing, []);
  assert.equal(status.callbackUrl, `${publicUrl}${DOUYIN_CALLBACK_PATH}`);
  assert.equal(status.task.status, 'idle');

  const startResponse = await api('/api/live/douyin/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
  });
  assert.equal(startResponse.status, 200);
  const started = await startResponse.json();
  assert.equal(started.ok, true);
  assert.equal(started.task.status, 'running');
  assert.equal(started.task.roomId, ROOM_ID);

  const startCall = upstream.calls.find((call) => call.path === '/api/live_data/task/start');
  assert.ok(startCall);
  assert.equal(startCall.headers['access-token'], 'mock-access-token');
  assert.deepEqual(startCall.body, {
    appid: 'tt-e2e-app',
    msg_type: 'live_comment',
    roomid: ROOM_ID,
  });

  const payload = [
    { msg_id: 'e2e-1', sec_openid: 'open-a', content: '新年快乐', nickname: '小明', timestamp: NOW },
    { msg_id: 'e2e-2', sec_openid: 'open-b', content: '晚上好', nickname: '路人', timestamp: NOW },
    { msg_id: 'e2e-1', sec_openid: 'open-a', content: '新年快乐', nickname: '小明', timestamp: NOW },
    { msg_id: 'e2e-3', sec_openid: 'open-a', content: '烟花 平安喜乐', nickname: '小明', timestamp: NOW },
    { msg_id: 'e2e-4', sec_openid: '', content: '烟花 万事如意', nickname: '匿名', timestamp: NOW },
    { msg_id: 'e2e-5', sec_openid: 'open-b', content: '烟花：平安喜乐', nickname: '小红', timestamp: NOW },
    { msg_id: 'e2e-6', sec_openid: 'open-c', content: '烟花 [比心]', nickname: '小晴', timestamp: NOW },
  ];
  const rawBody = JSON.stringify(payload);
  const callback = (headers) =>
    fetch(`${base}${DOUYIN_CALLBACK_PATH}`, { method: 'POST', headers, body: rawBody });

  const callbackResponse = await callback(signedHeaders(rawBody));
  assert.equal(callbackResponse.status, 200);
  assert.deepEqual(await callbackResponse.json(), {
    ok: true,
    accepted: 5,
    duplicates: 1,
    ignored: 1,
    rejected: 0,
  });

  const badSignature = await callback(signedHeaders(rawBody, { secret: 'wrong-secret' }));
  assert.equal(badSignature.status, 401);

  const liveState = await (await api('/api/live/state')).json();
  assert.deepEqual(
    liveState.queue.map((item) => [item.user, item.text]),
    [
      ['小明', '新年快乐'],
      ['小明', '平安喜乐'],
      ['匿名', '万事如意'],
      ['小红', '平安喜乐'],
      ['小晴', '🫰'],
    ],
  );
  assert.equal(liveState.queue.every((item) => !('userKey' in item)), true);

  const afterCallback = await (await api('/api/live/douyin/status')).json();
  assert.equal(afterCallback.metrics.accepted, 5);
  assert.equal(afterCallback.metrics.duplicates, 1);
  assert.equal(afterCallback.metrics.ignored, 1);
  assert.equal(afterCallback.metrics.rejected, 0);

  const nextResponse = await api('/api/live/next', { method: 'POST' });
  assert.equal(nextResponse.status, 200);
  const next = await nextResponse.json();
  assert.equal(next.user, '小明');
  assert.equal(next.text, '新年快乐');

  await t.test('pausing keeps the active batch and rejects completion from its old playback', async () => {
    const post = async (path, body) => (await api(path, { method: 'POST', body: JSON.stringify(body) })).json();
    const state = async () => (await api('/api/live/state')).json();
    const { queue } = await state();
    const oldPlayback = { id: next.id, startedAt: next.startedAt };

    assert.equal((await post('/api/live/control', { action: 'pause' })).ok, true);
    const paused = await state();
    assert.equal(paused.paused, true);
    assert.equal(paused.nowPlaying.restartPending, true);
    assert.equal((await api('/api/live/next', { method: 'POST' })).status, 204);
    assert.equal((await post('/api/live/done', oldPlayback)).ok, false);
    assert.equal((await post('/api/live/control', { action: 'resume' })).ok, true);
    assert.equal((await post('/api/live/done', oldPlayback)).ok, false);

    const replay = await (await api('/api/live/next', { method: 'POST' })).json();
    assert.equal(replay.id, next.id);
    assert.deepEqual(replay.members, next.members);
    assert.ok(replay.startedAt > next.startedAt);
    const resumed = await state();
    assert.equal(resumed.playedCount, liveState.playedCount + 1);
    assert.deepEqual(resumed.queue, queue);
    assert.equal((await post('/api/live/done', oldPlayback)).ok, false);
    assert.equal((await post('/api/live/done', { id: replay.id, startedAt: replay.startedAt })).ok, true);
  });

  const launchResponse = await api('/api/live/douyin/launch', {
    method: 'POST',
    body: JSON.stringify({ token: 'launch-token-e2e' }),
  });
  assert.equal(launchResponse.status, 200);
  const launched = await launchResponse.json();
  assert.equal(launched.ok, true);
  assert.equal(launched.roomId, ROOM_ID);
  assert.equal(launched.task.status, 'running');

  const launchCall = upstream.calls.find((call) => call.path === '/api/webcastmate/info');
  assert.equal(launchCall.headers['x-token'], 'mock-access-token');
  assert.deepEqual(launchCall.body, { token: 'launch-token-e2e' });
  const lastStart = upstream.calls.filter((call) => call.path === '/api/live_data/task/start').at(-1);
  assert.equal(lastStart.body.roomid, ROOM_ID);

  const stopResponse = await api('/api/live/douyin/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'stop' }),
  });
  const stopped = await stopResponse.json();
  assert.equal(stopped.task.status, 'idle');
  assert.ok(upstream.calls.some((call) => call.path === '/api/live_data/task/stop'));

  const refreshIdle = await (
    await api('/api/live/douyin/task', {
      method: 'POST',
      body: JSON.stringify({ action: 'refresh', roomId: ROOM_ID }),
    })
  ).json();
  assert.equal(refreshIdle.task.status, 'idle');

  upstream.state.taskStatus = 3;
  const refreshRunning = await (
    await api('/api/live/douyin/task', {
      method: 'POST',
      body: JSON.stringify({ action: 'refresh', roomId: ROOM_ID }),
    })
  ).json();
  assert.equal(refreshRunning.task.status, 'running');

  const invalidMode = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'nope' }),
  });
  assert.equal(invalidMode.status, 400);

  const switched = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'dyhub' }),
  });
  assert.equal(switched.status, 200);
  const switchedBody = await switched.json();
  assert.equal(switchedBody.mode, 'dyhub');
  assert.equal(switchedBody.official.task.status, 'idle');
  assert.ok(
    upstream.calls.some(
      (call) => call.method === 'POST' && call.path === '/api/live_data/task/stop' && call.body.roomid === ROOM_ID,
    ),
  );

  const officialInactive = await fetch(`${base}/api/live/douyin/callback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '[]',
  });
  assert.equal(officialInactive.status, 200);
  assert.equal((await officialInactive.json()).inactiveMode, true);

  const blockedOfficial = await api('/api/live/douyin/task', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', roomId: ROOM_ID }),
  });
  assert.equal(blockedOfficial.status, 409);

  const switchedBack = await api('/api/live/danmaku/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: 'official' }),
  });
  assert.equal(switchedBack.status, 200);
  assert.equal((await switchedBack.json()).mode, 'official');

  assert.equal(output.includes('e2e-app-secret'), false);
  assert.equal(output.includes(BASE_ENV.DOUYIN_PUSH_SECRET), false);
});

test('interactive subscriptions, signed counts, replay and chat short circuit', async () => {
  const calls = [], events = [];
  let reviews = 0;
  const service = createDouyinService({
    env: BASE_ENV, eventTypes: () => ['like', 'gift'],
    onInteraction: event => events.push(event), onComment: () => {},
    matchesCommand: () => { reviews++; },
    fetchImpl: async (url, init) => {
      if (url.endsWith('/token')) return jsonResponse({ err_no: 0, data: { access_token: 'test', expires_in: 7200 } });
      calls.push(JSON.parse(init.body).msg_type);
      return jsonResponse({ err_no: 0 });
    },
  });
  await service.startTask(ROOM_ID);
  const push = (msgType, item) => {
    const rawBody = JSON.stringify([{ ...item, msg_id: '123' }]);
    return service.handleCallback({ rawBody, headers: signedHeaders(rawBody, { msgType }) });
  };
  await push('live_like', { like_num: 12 });
  await push('live_like', { like_num: 12 });
  await push('live_gift', { sec_gift_id: 'rose', gift_num: 2, gift_value: 300 });
  await push('live_comment', { content: '666' });
  assert.equal(reviews, 0);
  assert.deepEqual(events.map(e => [e.type, e.count]), [['like', 12], ['gift', 2], ['chat', undefined]]);
  assert.equal(events[1].giftId, 'rose');
  assert.equal(events[1].price, 150);
  assert.equal(events[1].unit, 'fen');
  await push('live_follow', { sec_openid: 'fan', use_follow_action: 1 });
  assert.equal(events[3].following, true);
  await service.stopTask(ROOM_ID);
  assert.deepEqual(calls, ['live_comment', 'live_like', 'live_gift', 'live_like', 'live_gift', 'live_comment']);
});

test('denied gift permission preserves comments and can recover on the next start', async () => {
  let denied = true;
  const failures = [];
  const service = createDouyinService({
    env: BASE_ENV, eventTypes: () => ['gift'], onSession: failed => failures.push(failed),
    onComment: () => ({ ok: true }),
    fetchImpl: async (url, init) => {
      if (url.endsWith('/token')) return jsonResponse({ err_no: 0, data: { access_token: 'test', expires_in: 7200 } });
      return jsonResponse({ err_no: denied && JSON.parse(init.body).msg_type === 'live_gift' ? 40007 : 0 });
    },
  });
  const task = await service.startTask(ROOM_ID);
  assert.equal(task.status, 'running');
  assert.match(task.interactionError, /礼物/);
  assert.deepEqual(failures.at(-1), ['gift']);
  const rawBody = JSON.stringify([{ msg_id: '1', content: '平安' }]);
  const result = await service.handleCallback({ headers: signedHeaders(rawBody), rawBody });
  assert.equal(result.body.accepted, 1);
  denied = false;
  assert.equal((await service.startTask(ROOM_ID)).interactionError, '');
  assert.deepEqual(failures.at(-1), []);
});
