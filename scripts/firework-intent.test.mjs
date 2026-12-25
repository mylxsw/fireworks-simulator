import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createBlessingSegmenter } from './blessing-text.mjs';
import {
  DEFAULT_TYPESAFE_API_URL,
  DEFAULT_TYPESAFE_MODEL,
  DEFAULT_TYPESAFE_THRESHOLD,
  DEFAULT_TYPESAFE_TIMEOUT_MS,
  createFireworkIntentClassifier,
  extractFireworkContent,
  loadTypeSafeConfig,
} from './firework-intent.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const ROOM_ID = '7214015683695250235';
const SECRET_KEY = 'typesafe-super-secret-key';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function noulResponse(probability, model = DEFAULT_TYPESAFE_MODEL) {
  return jsonResponse({
    model,
    answers: { firework_request: { type: 'noul', noul: probability } },
    usage: { input_tokens: 80, output_tokens: 8 },
  });
}

function signatureFor(body, secret) {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

function event(overrides = {}) {
  return {
    id: 'evt-1',
    roomId: ROOM_ID,
    platform: 'douyin',
    type: 'chat',
    ts: 1_770_000_000_000,
    receivedAt: 1_770_000_000_000,
    user: { id: 'u-1', nickname: '观众' },
    data: { content: '帮我放个新年快乐' },
    ...overrides,
  };
}

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolveClose) => probe.close(resolveClose));
  return port;
}

test('loadTypeSafeConfig applies defaults and normalizes configurable endpoints', () => {
  const defaults = loadTypeSafeConfig({ TYPESAFE_API_KEY: ' key ' });
  assert.equal(defaults.configured, true);
  assert.deepEqual(defaults.missing, []);
  assert.equal(defaults.endpoint, `${DEFAULT_TYPESAFE_API_URL}/v1/systemone`);
  assert.equal(defaults.apiUrl, DEFAULT_TYPESAFE_API_URL);
  assert.equal(defaults.model, DEFAULT_TYPESAFE_MODEL);
  assert.equal(defaults.threshold, DEFAULT_TYPESAFE_THRESHOLD);
  assert.equal(defaults.timeoutMs, DEFAULT_TYPESAFE_TIMEOUT_MS);

  const custom = loadTypeSafeConfig({
    TYPESAFE_API_KEY: SECRET_KEY,
    TYPESAFE_API_URL: 'https://gateway.example.com/ai/',
    TYPESAFE_MODEL: 'jev-1.14.0',
    TYPESAFE_THRESHOLD: '0.75',
    TYPESAFE_TIMEOUT_MS: '2500',
  });
  assert.equal(custom.configured, true);
  assert.equal(custom.endpoint, 'https://gateway.example.com/ai/v1/systemone');
  assert.equal(custom.apiUrl, 'https://gateway.example.com/ai');
  assert.equal(custom.model, 'jev-1.14.0');
  assert.equal(custom.threshold, 0.75);
  assert.equal(custom.timeoutMs, 2500);

  const fullEndpoint = loadTypeSafeConfig({
    TYPESAFE_API_KEY: SECRET_KEY,
    TYPESAFE_API_URL: 'https://api.typesafe.ai/v1/systemone/',
  });
  assert.equal(fullEndpoint.endpoint, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(fullEndpoint.apiUrl, 'https://api.typesafe.ai');

  const missingKey = loadTypeSafeConfig({});
  assert.equal(missingKey.configured, false);
  assert.deepEqual(missingKey.missing, ['TYPESAFE_API_KEY']);
  assert.equal(missingKey.endpoint, `${DEFAULT_TYPESAFE_API_URL}/v1/systemone`);

  const invalidUrl = loadTypeSafeConfig({ TYPESAFE_API_KEY: SECRET_KEY, TYPESAFE_API_URL: 'file:///tmp/jev' });
  assert.equal(invalidUrl.configured, false);
  assert.deepEqual(invalidUrl.missing, ['TYPESAFE_API_URL']);

  const invalidNumbers = loadTypeSafeConfig({
    TYPESAFE_API_KEY: SECRET_KEY,
    TYPESAFE_THRESHOLD: '2',
    TYPESAFE_TIMEOUT_MS: '10',
  });
  assert.equal(invalidNumbers.threshold, DEFAULT_TYPESAFE_THRESHOLD);
  assert.equal(invalidNumbers.timeoutMs, DEFAULT_TYPESAFE_TIMEOUT_MS);
});

test('extractFireworkContent strips request phrasing and keeps emoji targets', () => {
  const cases = [
    ['帮我放个新年快乐', '新年快乐'],
    ['来一发比心', '比心'],
    ['给小明放个生日烟花', '生日'],
    ['把新年快乐放出来', '新年快乐'],
    ['放个生日蛋糕烟花吧', '生日蛋糕'],
    ['帮我放个🫰', '🫰'],
    ['放个烟花', ''],
    ['来个烟花！', ''],
  ];
  for (const [input, expected] of cases) {
    assert.equal(extractFireworkContent(input), expected, input);
  }
});

test('classifier calls TypeSafe systemone with a noul question and applies the threshold', async () => {
  const calls = [];
  const probabilities = new Map([
    ['帮我放个新年快乐', 0.92],
    ['大家晚上好', 0.08],
    ['放个生日烟花', 0.65],
  ]);
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    return noulResponse(probabilities.get(body.state), 'jev-1.14.0');
  };

  const classifier = createFireworkIntentClassifier({
    env: {
      TYPESAFE_API_KEY: SECRET_KEY,
      TYPESAFE_API_URL: 'https://typesafe.example.test/base',
      TYPESAFE_MODEL: 'jev-1.14.0',
      TYPESAFE_THRESHOLD: '0.7',
    },
    fetchImpl,
    now: () => 1234,
  });

  assert.deepEqual(await classifier.classify('帮我放个新年快乐'), {
    ok: true,
    accepted: true,
    probability: 0.92,
    model: 'jev-1.14.0',
  });
  assert.equal((await classifier.classify('大家晚上好')).accepted, false);
  assert.equal((await classifier.classify('放个生日烟花')).accepted, false);

  assert.equal(calls.length, 3);
  const firstCall = calls[0];
  assert.equal(firstCall.url, 'https://typesafe.example.test/base/v1/systemone');
  assert.equal(firstCall.init.method, 'POST');
  assert.equal(firstCall.init.headers.authorization, `Bearer ${SECRET_KEY}`);
  assert.equal(firstCall.init.headers['content-type'], 'application/json');
  assert.equal(firstCall.body.model, 'jev-1.14.0');
  assert.equal(firstCall.body.state, '帮我放个新年快乐');
  assert.equal(firstCall.body.questions.firework_request.type, 'noul');
  assert.match(firstCall.body.questions.firework_request.instructions, /烟花/);
  assert.match(firstCall.body.questions.firework_request.criteria.true, /烟花/);
  assert.match(firstCall.body.questions.firework_request.criteria.false, /无关/);
  assert.ok(firstCall.init.signal instanceof AbortSignal);

  const status = classifier.status();
  assert.equal(status.configured, true);
  assert.equal(status.provider, 'typesafe');
  assert.equal(status.apiUrl, 'https://typesafe.example.test/base');
  assert.equal(status.model, 'jev-1.14.0');
  assert.equal(status.threshold, 0.7);
  assert.equal(status.metrics.checked, 3);
  assert.equal(status.metrics.accepted, 1);
  assert.equal(status.metrics.rejected, 2);
  assert.equal(status.metrics.errors, 0);
  assert.equal(status.metrics.lastCheckedAt, 1234);
  assert.equal(status.metrics.lastProbability, 0.65);
  assert.equal(status.metrics.lastDecision, 'rejected');
  assert.equal(JSON.stringify(status).includes(SECRET_KEY), false);
});

test('classifier fails closed for API errors and never exposes the API key', async () => {
  const responses = [
    () => jsonResponse({ error: 'rate limited' }, 429),
    () => jsonResponse({ error: 'bad key' }, 401),
    () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
    () => jsonResponse({ answers: { firework_request: { type: 'noul', noul: 1.5 } } }),
    () => {
      const error = new Error('socket hang up');
      error.name = 'TimeoutError';
      throw error;
    },
  ];
  let index = 0;
  let calls = 0;
  const classifier = createFireworkIntentClassifier({
    env: { TYPESAFE_API_KEY: SECRET_KEY },
    fetchImpl: async () => {
      calls += 1;
      return responses[index++]();
    },
  });

  const results = [];
  for (let i = 0; i < responses.length; i += 1) {
    results.push(await classifier.classify('帮我放个烟花'));
  }
  assert.equal(calls, 5);
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.equal(result.accepted, false);
    assert.equal(typeof result.error, 'string');
    assert.ok(result.error.length > 0);
  }
  assert.match(results[0].error, /429/);
  assert.match(results[1].error, /TYPESAFE_API_KEY/);
  assert.match(results[4].error, /超时/);

  const status = classifier.status();
  assert.equal(status.metrics.checked, 5);
  assert.equal(status.metrics.accepted, 0);
  assert.equal(status.metrics.rejected, 0);
  assert.equal(status.metrics.errors, 5);
  assert.equal(status.metrics.lastDecision, 'error');
  assert.equal(JSON.stringify(status).includes(SECRET_KEY), false);

  let unconfiguredCalls = 0;
  const unconfigured = createFireworkIntentClassifier({
    env: {},
    fetchImpl: async () => {
      unconfiguredCalls += 1;
      return jsonResponse({});
    },
  });
  const skipped = await unconfigured.classify('帮我放个烟花');
  assert.equal(skipped.ok, false);
  assert.equal(skipped.skipped, true);
  assert.equal(unconfiguredCalls, 0);
  assert.equal(unconfigured.status().configured, false);
});

async function startMockTypeSafe(answerChat) {
  const requests = [];
  const chatRequests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {}
      const send = (status, data) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.url === '/v1/chat/completions') {
        const replyContent = content => send(200, { choices: [{ message: { content } }] });
        chatRequests.push({ body, headers: req.headers, replyContent,
          reply: screens => replyContent(JSON.stringify({ screens })),
        });
        answerChat?.(body, send);
        return;
      }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const state = body?.state || '';
      if (state === '超时祝福') return;
      if (state === '帮我放个坏掉的') {
        send(500, { error: 'upstream unavailable' });
        return;
      }
      const probabilities = {
        '愿妈妈身体健康': 0.96,
        '烟花 平安喜乐': 0.95,
        '新年快乐': 0.96,
        '新年快乐呀': 0.96,
        '大家晚上好': 0.04,
        '帮我放个🫰': 0.91,
        '愿小明新的一年平安快乐,一切顺利': 0.97,
      };
      const probability = probabilities[state];
      if (probability === undefined) {
        send(200, { model: 'jev-test', answers: { firework_request: { type: 'noul', noul: 0 } } });
        return;
      }
      send(200, { model: 'jev-test', answers: { firework_request: { type: 'noul', noul: probability } } });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}`, requests, chatRequests };
}

test('chat JSON mode works across models and remembers when a gateway rejects the format', async t => {
  const screens = [['愿妈妈', '身体健康,'], ['每天都有', '好心情']];
  const text = screens.flat().join('');
  const provider = await startMockTypeSafe((body, send) => {
    if (body.model === 'quota-error') return send(429, { error: { message: 'quota exceeded' } });
    if (body.model === 'legacy-chat' && body.response_format) {
      return send(422, { error: { message: 'Unsupported parameter: response_format' } });
    }
    send(200, { choices: [{ message: { content: '排版结果如下\n' + JSON.stringify({ screens }) } }] });
  });
  t.after(() => new Promise(resolveClose => provider.server.close(resolveClose)));
  const client = (model, format) => createBlessingSegmenter({
    TYPESAFE_CHAT_API_URL: provider.base,
    TYPESAFE_CHAT_API_KEY: SECRET_KEY,
    TYPESAFE_CHAT_MODEL: model,
    TYPESAFE_CHAT_RESPONSE_FORMAT: format,
  });

  assert.deepEqual(await client('compatible-chat').segment(text), screens);
  assert.deepEqual(provider.chatRequests[0].body.response_format, { type: 'json_object' });
  assert.equal(provider.chatRequests[0].body.thinking, undefined);
  const legacy = client('legacy-chat', 'auto');
  assert.deepEqual(await legacy.segment(text), screens);
  assert.deepEqual(await legacy.segment(text), screens);
  assert.equal(await client('legacy-chat', 'json_object').segment(text), null);
  assert.deepEqual(await client('legacy-chat', 'prompt').segment(text), screens);
  assert.equal(await client('quota-error').segment(text), null);
  assert.deepEqual(provider.chatRequests.map(({ body }) => Boolean(body.response_format)),
    [true, true, false, false, true, false, true]);
});

test('unconfigured AI rejects all audience commands while manual playback remains available', async (t) => {
  const livePort = await freePort();
  const pushSecret = 'default-command-secret';
  const dataDir = mkdtempSync(resolve(tmpdir(), 'hanabi-intent-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['scripts/live-server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      LIVE_DATA_DIR: dataDir,
      LIVE_PORT: String(livePort),
      LIVE_HOST: '127.0.0.1',
      LIVE_TOKEN: '',
      LIVE_MAX_QUEUE: '30',
      LIVE_BLOCKLIST: '',
      LIVE_PUBLIC_URL: 'https://live.example.test',
      LIVE_DANMAKU_MODE: 'dyhub',
      TYPESAFE_API_URL: '',
      TYPESAFE_API_KEY: '',
      DOUYIN_APP_ID: '',
      DOUYIN_APP_SECRET: '',
      DOUYIN_PUSH_SECRET: '',
      DYHUB_URL: '',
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
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
  });

  const base = `http://127.0.0.1:${livePort}`;
  let healthy = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/live/health`);
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {}
    await delay(50);
  }
  assert.equal(healthy, true, `live server did not start:\n${output}`);

  const cases = [
    ['烟花 新年快乐', '新年快乐'],
    ['烟花：平安喜乐', '平安喜乐'],
    ['烟花，万事如意', '万事如意'],
    ['烟花:心想事成', '心想事成'],
    ['烟花,大吉大利', '大吉大利'],
    ['平安喜乐', '平安喜乐'],
    ['烟花易冷', '烟花易冷'],
  ];
  for (const [index, [content]] of cases.entries()) {
    const payload = event({
      id: `default-${index + 1}`,
      user: { id: `u-default-${index + 1}`, nickname: `观众${index + 1}` },
      data: { content },
    });
    const rawBody = JSON.stringify(payload);
    const response = await fetch(`${base}/api/live/dyhub/callback`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dyhub-signature': signatureFor(rawBody, pushSecret),
      },
      body: rawBody,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 });
    const manual = await fetch(base + '/api/live/manual', {
      method: 'POST', body: JSON.stringify({ user: '观众' + (index + 1), text: content }),
    });
    assert.equal((await manual.json()).ok, true);
  }

  const state = await (await fetch(`${base}/api/live/state`)).json();
  assert.deepEqual(
    state.queue.map((item) => [item.user, item.text]),
    cases.map(([, text], index) => [`观众${index + 1}`, text]),
  );
  const status = await (await fetch(`${base}/api/live/danmaku/status`)).json();
  assert.equal(status.intent.configured, false);

  const post = async (path, body = {}) => (await fetch(base + '/api/live/' + path, {
    method: 'POST', body: JSON.stringify(body),
  })).json();
  const settings = values => post('control', { action: 'settings', settings: values });
  assert.equal((await post('interactions', { test: { type: 'chat', text: '平安喜乐' } })).reason, 'AI 未配置');
  assert.deepEqual(await post('messages', { text: '烟花 平安喜乐' }), { ok: false, reason: 'AI 未配置' });
  const show = await post('next');
  assert.deepEqual(show.members.map(m => m.text), cases.slice(0, 5).map(([_, text]) => text));
  assert.equal(JSON.stringify(show).includes('userKey'), false);
  const { bursts, seconds } = show.timing;
  assert.equal(bursts.length, 5);
  for (let i = 1; i < bursts.length; i++) {
    const spacing = bursts[i] - bursts[i - 1];
    assert.ok(spacing > 1 && spacing < 2, 'each burst overlaps the previous fading inscription');
  }
  assert.ok(seconds - bursts.at(-1) >= 2.5);
  assert.ok(seconds + state.settings.gap <= 10);
  assert.equal((await settings({ size: 7 })).ok, false);
  assert.equal((await settings({ size: 1, batches: 1 })).ok, true);
  assert.equal((await post('next')).members.length, 5);
  assert.deepEqual(await post('manual', { user: '路人', text: '烟花 测试' }), {
    ok: false, reason: '待播队列已满，稍后再来',
  });
  assert.equal((await post('done', { id: show.id })).ok, true);
  const sixth = await post('next');
  assert.equal(sixth.text, cases[5][1]);
  assert.equal(sixth.members.length, 1);
  await post('control', { action: 'skip' });
  const seventh = await post('next');
  assert.equal(seventh.text, cases[6][1]);
  assert.equal((await post('done', { id: seventh.id })).ok, true);

  assert.equal((await settings({ size: 3, batches: 1, cooldown: 300 })).ok, true);
  const updated = await (await fetch(`${base}/api/live/state`)).json();
  assert.equal('cooldown' in updated.settings, false);
  const manual = { user: '观众2', text: '烟花 再来' };
  const afterPlaying = await post('manual', { ...manual, userId: 'dyhub:u-default-2' });
  assert.equal(afterPlaying.ok, true);
  const submissions = await Promise.all([post('manual', manual), post('manual', manual)]);
  assert.ok(submissions.every(result => result.ok));
  const encore = await post('next');
  assert.deepEqual(encore.members.map(item => item.text), ['再来', '再来', '再来']);
  assert.equal(new Set(encore.members.map(item => item.id)).size, 3);
  assert.equal((await post('manual', manual)).ok, true);
  assert.equal(encore.timing.offsets.length, 2);
  assert.deepEqual(encore.timing.bursts.slice(0, 2), [1.05, 4.9]);
  await post('done', { id: encore.id, startedAt: encore.startedAt });
  const snapshot = async () => (await fetch(base + '/api/live/state')).json();
  assert.equal((await settings({ repeats: 4 })).ok, false);
  assert.equal((await settings({ smart: 'false' })).ok, false);
  assert.equal((await settings({ size: 6, smart: false, repeats: 3 })).ok, true);
  for (let i = 0; i < 5; i++) assert.ok((await post('manual', manual)).ok);
  const before = await snapshot();
  const sample = await (await fetch(base + '/api/live/preview')).json();
  assert.deepEqual(sample.timing.bursts, [1.2]);
  assert.equal(sample.timing.seconds, 8.2);
  assert.deepEqual(await snapshot(), before);
  const long = await post('next');
  assert.equal(long.members.length, 6);
  assert.equal(long.timing.offsets.length, 3);
  assert.ok(long.timing.seconds > 20);
  assert.equal((await settings({ scale: 3, repeats: 1 })).ok, true);
  assert.deepEqual((await post('next')).timing, long.timing);
  await post('done', { id: long.id, startedAt: long.startedAt });
  await settings({ batches: 2 });
  await post('manual', manual);
  await post('manual', manual);
  const giant = await post('next');
  assert.equal(giant.members.length, 1);
  assert.equal(giant.timing.offsets.length, 1);
  assert.equal((await snapshot()).queue.length, 1);
});

test('live server classifies arbitrary danmaku with Jev including legacy commands', async (t) => {
  const typeSafe = await startMockTypeSafe();
  const livePort = await freePort();
  const pushSecret = 'intent-e2e-secret';
  const dataDir = mkdtempSync(resolve(tmpdir(), 'hanabi-intent-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['scripts/live-server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      LIVE_DATA_DIR: dataDir,
      LIVE_PORT: String(livePort),
      LIVE_HOST: '127.0.0.1',
      LIVE_TOKEN: '',
      LIVE_MAX_QUEUE: '30',
      LIVE_BLOCKLIST: '屏蔽样例',
      LIVE_PUBLIC_URL: 'https://live.example.test',
      LIVE_DANMAKU_MODE: 'dyhub',
      TYPESAFE_API_URL: typeSafe.base,
      TYPESAFE_API_KEY: SECRET_KEY,
      TYPESAFE_MODEL: 'jev-test',
      TYPESAFE_TIMEOUT_MS: '650',
      TYPESAFE_THRESHOLD: '0.5',
      TYPESAFE_CHAT_API_URL: '',
      TYPESAFE_CHAT_MODEL: 'deepseek-flash',
      TYPESAFE_CHAT_API_KEY: '',
      DOUYIN_APP_ID: '',
      DOUYIN_APP_SECRET: '',
      DOUYIN_PUSH_SECRET: '',
      DYHUB_URL: '',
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
      typeSafe.server.close(() => resolveClose());
      typeSafe.server.closeAllConnections?.();
    });
  });

  const base = `http://127.0.0.1:${livePort}`;
  let healthy = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/live/health`);
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {}
    await delay(50);
  }
  assert.equal(healthy, true, `live server did not start:\n${output}`);

  const statusResponse = await fetch(`${base}/api/live/danmaku/status`);
  const initial = await statusResponse.json();
  assert.equal(initial.ok, true);
  assert.equal(initial.mode, 'dyhub');
  assert.equal(initial.intent.configured, true);
  assert.deepEqual(initial.intent.missing, []);
  assert.equal(initial.intent.provider, 'typesafe');
  assert.equal(initial.intent.model, 'jev-test');
  assert.equal(initial.intent.threshold, 0.5);
  assert.equal(initial.intent.apiUrl, typeSafe.base);
  assert.equal(JSON.stringify(initial).includes(SECRET_KEY), false);
  assert.match(output, /Jev 意图\s+已配置/);
  assert.equal(output.includes(SECRET_KEY), false);

  const sendEvent = async (payload) => {
    const rawBody = JSON.stringify(payload);
    const response = await fetch(`${base}/api/live/dyhub/callback`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dyhub-signature': signatureFor(rawBody, pushSecret),
      },
      body: rawBody,
    });
    return { status: response.status, body: await response.json() };
  };

  const natural = event({
    id: 'intent-1',
    user: { id: 'u-natural', nickname: '自然语言观众' },
    data: { content: '愿妈妈身体健康' },
  });
  const naturalResult = await sendEvent(natural);
  assert.equal(naturalResult.status, 200);
  assert.deepEqual(naturalResult.body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.equal(typeSafe.requests.length, 1);
  assert.equal(typeSafe.requests[0].url, '/v1/systemone');
  assert.equal(typeSafe.requests[0].headers.authorization, `Bearer ${SECRET_KEY}`);
  assert.equal(typeSafe.requests[0].body.model, 'jev-test');
  assert.equal(typeSafe.requests[0].body.state, '愿妈妈身体健康');
  assert.equal(typeSafe.requests[0].body.questions.firework_request.type, 'noul');

  const repeat = await sendEvent({ ...natural, id: 'intent-repeat' });
  assert.deepEqual(repeat.body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.equal(typeSafe.requests.length, 1, 'new messages can reuse the same intent decision');

  const chatResult = await sendEvent(
    event({ id: 'intent-2', user: { id: 'u-chat', nickname: '闲聊观众' }, data: { content: '大家晚上好' } }),
  );
  assert.deepEqual(chatResult.body, { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 });
  assert.equal(typeSafe.requests.length, 2);

  const legacyResult = await sendEvent(
    event({ id: 'intent-3', user: { id: 'u-legacy', nickname: '老格式观众' }, data: { content: '烟花 平安喜乐' } }),
  );
  assert.deepEqual(legacyResult.body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.equal(typeSafe.requests.length, 3, 'legacy command must pass TypeSafe');

  const emojiResult = await sendEvent(
    event({ id: 'intent-4', user: { id: 'u-emoji', nickname: '比心观众' }, data: { content: '帮我放个[比心]' } }),
  );
  assert.deepEqual(emojiResult.body, { ok: true, accepted: 1, duplicates: 0, ignored: 0, rejected: 0 });
  assert.equal(typeSafe.requests.length, 4);
  assert.equal(typeSafe.requests[3].body.state, '帮我放个🫰');

  const duplicateResult = await sendEvent(natural);
  assert.deepEqual(duplicateResult.body, { ok: true, accepted: 0, duplicates: 1, ignored: 0, rejected: 0 });
  assert.equal(typeSafe.requests.length, 4, 'duplicate events should not call TypeSafe');

  const errorResult = await sendEvent(
    event({ id: 'intent-5', user: { id: 'u-error', nickname: '异常观众' }, data: { content: '帮我放个坏掉的' } }),
  );
  assert.deepEqual(errorResult.body, { ok: true, accepted: 0, duplicates: 0, ignored: 1, rejected: 0 });
  assert.equal(typeSafe.requests.length, 5);

  const liveState = await (await fetch(`${base}/api/live/state`)).json();
  assert.deepEqual(
    liveState.queue.map((item) => [item.user, item.text]),
    [
      ['自然语言观众', '愿妈妈身体健康'],
      ['自然语言观众', '愿妈妈身体健康'],
      ['老格式观众', '平安喜乐'],
      ['比心观众', '🫰'],
    ],
  );

  const after = await (await fetch(`${base}/api/live/danmaku/status`)).json();
  assert.equal(after.intent.metrics.checked, 5);
  assert.equal(after.intent.metrics.accepted, 3);
  assert.equal(after.intent.metrics.rejected, 1);
  assert.equal(after.intent.metrics.errors, 1);
  assert.match(after.intent.metrics.lastError, /HTTP 500/);
  assert.equal(JSON.stringify(after).includes(SECRET_KEY), false);
  assert.equal(output.includes(SECRET_KEY), false);
  assert.equal(output.includes(pushSecret), false);
  const submit = async text => (await fetch(base + '/api/live/messages', {
    method: 'POST', body: JSON.stringify({ user: '观众', text }),
  })).json();
  const before = typeSafe.requests.length;
  assert.match((await submit('今天是个好日子祝大家万事如意屏蔽样例')).reason, /屏蔽词/);
  assert.match((await submit('福'.repeat(601))).reason, /600/);
  assert.equal(typeSafe.requests.length, before);
  assert.match((await submit('大家晚上好')).reason, /未通过/);
  assert.match((await submit('烟花 加群领红包')).reason, /未通过/);
  assert.match((await submit('帮我放个坏掉的')).reason, /AI 审核异常/);
  assert.match((await submit('超时祝福')).reason, /AI 审核超时/);
  assert.equal((await submit('新年快乐')).ok, true);
  const round = await (await fetch(base + '/api/live/next', { method: 'POST' })).json();
  assert.deepEqual(round.members.map(m => m.text), [...liveState.queue.map(m => m.text), '新年快乐']);

  const post = async (path, body) => (await fetch(base + '/api/live/' + path, {
    method: 'POST', body: JSON.stringify(body),
  })).json();
  const direct = text => post('manual', { user: '补发', text });
  const capacity = size => post('control', { action: 'settings', settings: { size, batches: 1 } });
  assert.ok((await capacity(3)).ok);
  const calls = typeSafe.requests.length;
  assert.match((await direct('屏蔽样例')).reason, /不适合/);
  assert.ok((await direct('大家晚上好')).ok);
  assert.equal(typeSafe.requests.length, calls);
  const twins = await Promise.all([submit('新年快乐呀'), submit('新年快乐呀')]);
  assert.ok(twins.every(r => r.ok));
  assert.notEqual(twins[0].request.id, twins[1].request.id);
  assert.equal(typeSafe.requests.length, calls + 1);
  assert.match((await submit('烟花 平安喜乐')).reason, /队列已满/);
  assert.ok((await capacity(4)).ok);
  const race = await Promise.all([submit('烟花 平安喜乐'), submit('愿妈妈身体健康')]);
  assert.equal(race.filter(r => r.ok).length, 1);
  assert.match(race.find(r => !r.ok).reason, /队列已满/);
  const final = await (await fetch(base + '/api/live/state')).json();
  assert.equal(final.queue.length, 4);
  const previewChat = text => post('interactions', { run: 'preview', test: { type: 'chat', user: '小雪', text } });
  assert.match((await previewChat('大家晚上好')).reason, /未通过/);
  assert.match((await previewChat('帮我放个坏掉的')).reason, /异常/);
  assert.match((await previewChat('超时祝福')).reason, /超时/);
  const rehearsal = await previewChat('新年快乐');
  assert.equal(rehearsal.samples[0].action, 'blessing');
  assert.equal(rehearsal.samples[0].user, '小雪');
  assert.equal(rehearsal.samples[0].text, '新年快乐');
  assert.equal(rehearsal.samples[0].timing.bursts.length, 1);
  assert.deepEqual((await (await fetch(base + '/api/live/state')).json()).queue, final.queue);
  assert.equal(final.nowPlaying.id, round.id);
  assert.equal(final.queue[3].text, race.find(r => r.ok).request.text);
  assert.ok((await post('done', { id: round.id, startedAt: round.startedAt })).ok);
  const next = await post('next', {});
  assert.deepEqual(next.members.map(m => m.id), final.queue.map(m => m.id));
  assert.equal((await submit('烟花 平安喜乐')).request.text, '平安喜乐');

  // Reserve the stage with a full queue. Only verified platform callbacks can
  // contribute past capacity. Direct and reviewed operator requests stay out.
  await post('done', { id: next.id, startedAt: next.startedAt });
  for (let i = 0; i < 3; i++) assert.ok((await post('manual', { user: '手动', text: '补发' })).ok);
  const festival = { target: Date.now() + 8600, count: 3, limit: 100, minutes: 60, duration: 10,
    title: '新年快乐', closing: '愿望成真', year: true, lead: 0, crowd: true };
  assert.ok((await post('new-year', festival)).ok);
  const snapshot = async () => (await fetch(base + '/api/live/state')).json();
  const beforeFestival = await snapshot();
  assert.equal((await post('new-year', { ...festival, preview: true, samples: 100 })).festival.people.length, 100);
  assert.equal((await fetch(base + '/api/live/next', { method: 'POST' })).status, 204);
  await delay(Math.max(0, beforeFestival.festival.start - Date.now() + 30));
  assert.match((await submit('新年快乐')).reason, /队列已满/);
  const arrivals = await Promise.all(Array.from({ length: 102 }, (_, i) =>
    sendEvent(event({ id: 'festival-' + i, user: { id: 'uid-' + i, nickname: '朋友' + i }, data: { content: '新年快乐' } }))));
  assert.ok(arrivals.every(r => r.body.collectedOnly === 1 && r.body.accepted === 0));
  assert.equal((await sendEvent(event({ id: 'festival-1' }))).body.duplicates, 1);
  assert.equal((await sendEvent(event({ id: 'chat', data: { content: '大家晚上好' } }))).body.ignored, 1);
  const during = await snapshot();
  assert.equal(during.festival.people.length, 100);
  assert.ok(during.festival.people.every(p => p.user.startsWith('朋友')));
  assert.deepEqual(during.queue, beforeFestival.queue);
  assert.equal((await post('new-year', { cancel: during.festival.id })).ok, true);
  assert.equal((await snapshot()).festival, null);
  const resumed = await post('next', {});
  assert.deepEqual(resumed.members.map(m => m.id), during.queue.map(m => m.id));
  await post('done', resumed);
  const previous = (await snapshot()).interactions;
  assert.ok((await post('interactions', { expected: JSON.stringify(previous), config: { ...previous, fanTrio: true } })).ok);
  await post('control', { action: 'settings', settings: { repeats: 1, smart: false, together: true } });
  for (const following of [false, true, undefined]) {
    assert.ok((await post('messages', { user: '观众', text: '新年快乐', following })).ok);
  }
  for (const stages of [1, 3, 1]) {
    const show = await post('next', {});
    assert.equal(show.members.length, 1);
    assert.equal(show.timing.offsets.length, stages);
    await post('done', show);
  }

  await t.test('segmentation runs after admission and the renderer receives a timed screen sequence', async () => {
    const text = '愿小明新的一年平安快乐,一切顺利';
    const screens = [['愿小明', '新的一年', '平安快乐,'], ['一切顺利']];
    const setAI = aiSegmentation => post('control', { action: 'settings', settings: { aiSegmentation } });
    const claim = () => fetch(base + '/api/live/next', { method: 'POST' });
    async function waitFor(read) {
      for (let i = 0; i < 100; i++) {
        const value = await read();
        if (value) return value;
        await delay(20);
      }
      assert.fail('断句状态未更新');
    }

    assert.equal((await snapshot()).settings.aiSegmentation, false);
    const baseline = await direct(text);
    assert.equal(baseline.request.screens.flat().join(''), text);
    assert.notDeepEqual(baseline.request.screens, screens);
    assert.equal(typeSafe.chatRequests.length, 0);
    await post('control', { action: 'clear' });
    assert.ok((await setAI(true)).ok);
    assert.deepEqual((await snapshot()).segmentation, { configured: true, model: 'deepseek-flash', maxChars: 48 });

    const approved = await sendEvent(event({ id: 'segmentation-live', data: { content: text } }));
    assert.equal(approved.body.accepted, 1);
    const chat = await waitFor(() => typeSafe.chatRequests[0]);
    assert.equal(chat.body.model, 'deepseek-flash');
    assert.deepEqual(chat.body.thinking, { type: 'disabled' });
    assert.deepEqual(chat.body.response_format, { type: 'json_object' });
    assert.equal(chat.headers.authorization, `Bearer ${SECRET_KEY}`);
    assert.deepEqual(chat.body.messages[1], { role: 'user', content: text });
    assert.equal((await claim()).status, 204);
    assert.ok((await direct('新年快乐')).ok);
    chat.replyContent('这是分屏建议\n```json\n' + JSON.stringify({ screens }) + '\n```\n排版说明 {供参考}');
    await waitFor(async () => (await snapshot()).queue[0]?.screens[0].length === 3);
    const show = await (await claim()).json();
    assert.deepEqual(show.members.map(item => item.text), [text, '新年快乐']);
    assert.deepEqual(show.members[0].screens, screens);
    assert.deepEqual(show.timing.pageOffsets, [[0, 3.25], []]);
    assert.ok(show.timing.bursts[1] > show.timing.bursts[0] + show.timing.pageOffsets[0][1]);
    await post('done', show);

    await direct(text);
    const wide = await waitFor(() => typeSafe.chatRequests[1]);
    wide.replyContent('说明 ' + JSON.stringify({ note: '含引号 " 和花括号 } 的文字' }) + '\n' +
      JSON.stringify({ screens: [['愿小明新的一年', '平安快乐,', '一切顺利']] }) + '\n以上是建议。');
    const claimAfterSegmentation = () => waitFor(async () => {
      const response = await claim();
      return response.status === 200 && response.json();
    });
    const reflowed = await claimAfterSegmentation();
    assert.equal(reflowed.screens.length, 2);
    assert.equal(reflowed.screens.flat().join(''), text);
    assert.ok(reflowed.screens.flat().includes('平安快乐,'));
    await post('done', reflowed);

    await direct(text);
    const invalid = await waitFor(() => typeSafe.chatRequests[2]);
    invalid.reply([['擅自替换祝福'], ['一切顺利']]);
    const fallback = await claimAfterSegmentation();
    assert.deepEqual(fallback.screens, baseline.request.screens);
    await post('done', fallback);

    for (const content of [
      JSON.stringify({ screens }) + '\n' + JSON.stringify({ screens }),
      '   ',
      JSON.stringify({ screens }).slice(0, -2),
    ]) {
      const index = typeSafe.chatRequests.length;
      await direct(text);
      const malformed = await waitFor(() => typeSafe.chatRequests[index]);
      malformed.replyContent(content);
      const recovered = await claimAfterSegmentation();
      assert.deepEqual(recovered.screens, baseline.request.screens);
      await post('done', recovered);
    }

    const timeoutIndex = typeSafe.chatRequests.length;
    await direct(text);
    await waitFor(() => typeSafe.chatRequests[timeoutIndex]); // Upstream stays silent.
    const timedOut = await claimAfterSegmentation();
    assert.deepEqual(timedOut.screens, baseline.request.screens);
    await post('done', timedOut);

    const disabledIndex = typeSafe.chatRequests.length;
    const sent = await direct(text);
    await waitFor(() => typeSafe.chatRequests[disabledIndex]);
    assert.ok((await setAI(false)).ok);
    const disabled = await (await claim()).json();
    assert.deepEqual(disabled.screens, sent.request.screens);
    assert.equal(disabled.id, sent.request.id);
  });
});

test('Jev shares duplicate decisions, correlates answers by key and isolates missing scores', async () => {
  let time = 0;
  const calls = [];
  const classifier = createFireworkIntentClassifier({
    env: { TYPESAFE_API_KEY: SECRET_KEY },
    now: () => time,
    fetchImpl: async (_, options) => {
      calls.push(JSON.parse(options.body));
      return jsonResponse({ answers: {
        comment_1: { noul: 0.1 }, comment_0: { noul: 0.9 }, firework_request: { noul: 1 },
      } });
    },
  });
  const results = await Promise.all(['放个星星', '晚上好', '放个星星', '来个爱心'].map(t => classifier.classify(t)));
  assert.deepEqual(results.map(r => r.accepted), [true, false, true, false]);
  assert.equal(results[3].ok, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.values(JSON.parse(calls[0].state).comments), ['放个星星', '晚上好', '来个爱心']);
  assert.equal((await classifier.classify('晚上好')).accepted, false);
  assert.equal(classifier.status().metrics.reused, 2);
  time += 31000;
  classifier.configure(1, 0);
  await classifier.classify('放个星星');
  assert.equal(calls.length, 2);
});

test('Jev handles bursts with bounded concurrency and stops dispatching when the show queue fills', async () => {
  let busy = 0, peak = 0, full = false;
  const classifier = createFireworkIntentClassifier({
    env: { TYPESAFE_API_KEY: SECRET_KEY },
    canSend: () => !full,
    fetchImpl: async (_, options) => {
      peak = Math.max(peak, ++busy);
      await delay(10);
      busy--;
      const keys = Object.keys(JSON.parse(options.body).questions);
      assert.equal(keys.length, 8);
      return jsonResponse({ answers: Object.fromEntries(keys.map(k => [k, { noul: 0.8 }])) });
    },
  });
  const results = await Promise.all(Array.from({ length: 80 }, (_, i) => classifier.classify('放个' + i % 40)));
  assert.equal(peak, 2);
  assert.equal(results.filter(r => r.accepted).length, 80);
  assert.equal(classifier.status().metrics.requests, 5);
  full = true;
  assert.equal((await classifier.classify('新弹幕')).skipped, true);
  assert.equal(classifier.status().metrics.requests, 5);
});
