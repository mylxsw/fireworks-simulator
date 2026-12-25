import { createHmac, timingSafeEqual } from 'node:crypto';
import { emojiForName, replaceDouyinEmojiPlaceholders } from './emoji.mjs';

export const DYHUB_CALLBACK_PATH = '/api/live/dyhub/callback';

const DEFAULT_DYHUB_URL = 'http://127.0.0.1:8757';
const REQUEST_TIMEOUT_MS = 8000;
const RESTORE_TIMEOUT_MS = 1500;
const RESTORE_RETRY_MS = 5000;
const ROOM_ID_RE = /^\d{6,25}$/;
const SEEN_TTL_MS = 10 * 60_000;
const MAX_SEEN_EVENTS = 2000;

export class DyhubError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'DyhubError';
    this.status = status;
  }
}

function trimTrailingSlash(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

function normalizeBaseUrl(value) {
  const raw = trimTrailingSlash(value);
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return raw;
  } catch {
    return '';
  }
}

function headerValue(headers, name) {
  const value = headers?.[name];
  if (Array.isArray(value)) return String(value[0] ?? '');
  return value == null ? '' : String(value);
}

export function loadDyhubConfig(env = process.env) {
  const baseUrl = normalizeBaseUrl(env.DYHUB_URL || DEFAULT_DYHUB_URL);
  const webhookSecret = String(env.DYHUB_WEBHOOK_SECRET ?? '').trim();
  const publicUrl = trimTrailingSlash(env.LIVE_PUBLIC_URL);
  const explicitCallback = trimTrailingSlash(env.DYHUB_CALLBACK_URL);
  const port = String(env.LIVE_PORT || 8787).trim();
  const callbackUrl =
    explicitCallback ||
    (publicUrl ? `${publicUrl}${DYHUB_CALLBACK_PATH}` : `http://127.0.0.1:${port}${DYHUB_CALLBACK_PATH}`);
  const missing = [];
  if (!baseUrl) missing.push('DYHUB_URL');
  if (!webhookSecret) missing.push('DYHUB_WEBHOOK_SECRET');
  return {
    baseUrl,
    webhookSecret,
    callbackUrl,
    configured: missing.length === 0,
    missing,
  };
}

export function verifyDyhubSignature(headers, rawBody, secret) {
  const header = headerValue(headers, 'x-dyhub-signature').trim();
  if (!secret || !header.startsWith('sha256=')) return false;
  const provided = header.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const expected = createHmac('sha256', secret).update(String(rawBody ?? ''), 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function extractChatText(data) {
  const parts = Array.isArray(data?.parts) ? data.parts : [];
  let fromParts = '';
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' || part.type === 'mention') {
      if (typeof part.text === 'string') fromParts += part.text;
    } else if (part.type === 'emote') {
      const name = String(part.name ?? '').trim();
      fromParts += name === '666' || name === '[666]' ? '[666]' : emojiForName(name) || '✨';
    }
  }
  if (fromParts.trim()) return fromParts;

  const content = typeof data?.content === 'string' ? data.content : '';
  if (content.trim()) return content;
  if (data?.sticker) return '✨';
  return '';
}

export function createDyhubService({
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  onComment,
  onInteraction, eventTypes = () => [], onSession = () => {}, onRoomEnd,
  matchesCommand = () => true,
  now = () => Date.now(),
} = {}) {
  if (typeof onComment !== 'function') {
    throw new TypeError('createDyhubService requires onComment');
  }

  const config = loadDyhubConfig(env);
  const task = {
    roomId: '',
    status: 'idle',
    webhookId: '',
    startedAt: 0,
    lastError: '',
    lastCheckedAt: 0,
    roomStatus: '',
  };
  const metrics = {
    accepted: 0,
    duplicates: 0,
    ignored: 0,
    rejected: 0,
    lastCommentAt: 0,
    lastAcceptedAt: 0,
    lastReason: '',
  };
  const seenEvents = new Map();
  let canRestore = true;
  let restoring;
  let restoreAfter = -Infinity;

  function taskSnapshot() {
    return { ...task };
  }

  function ensureConfigured() {
    if (!config.configured) {
      throw new DyhubError(`DyHub 接入尚未配置：请在 .env 中补齐 ${config.missing.join('、')} 后重启服务`, 400);
    }
  }

  function normalizeRoomId(value) {
    const roomId = String(value ?? '').trim();
    if (!ROOM_ID_RE.test(roomId)) {
      throw new DyhubError('直播间 ID 应为 6-25 位数字', 400);
    }
    return roomId;
  }

  function pruneSeen(receivedAt) {
    for (const [id, seenAt] of seenEvents) {
      if (receivedAt - seenAt > SEEN_TTL_MS) seenEvents.delete(id);
      else break;
    }
    while (seenEvents.size > MAX_SEEN_EVENTS) {
      const oldest = seenEvents.keys().next().value;
      if (oldest === undefined) break;
      seenEvents.delete(oldest);
    }
  }

  async function requestDyhub(url, init = {}, { allowNotFound = false } = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new DyhubError('无法连接 DyHub 中台，请确认 DyHub 已启动且 DYHUB_URL 可从本服务访问', 502);
    }

    let text = '';
    try {
      text = await response.text();
    } catch {
      throw new DyhubError('读取 DyHub 响应失败', 502);
    }

    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (response.status === 404 && allowNotFound) {
      return { status: response.status, data };
    }
    if (!response.ok) {
      const detail = data?.error || data?.reason || data?.message || `HTTP ${response.status}`;
      throw new DyhubError(`DyHub 返回错误：${detail}`, 502);
    }
    if (text && data === null) {
      throw new DyhubError('DyHub 返回了无法解析的数据', 502);
    }
    return { status: response.status, data };
  }

  async function removeWebhook(id) {
    if (!id) return;
    await requestDyhub(
      `${config.baseUrl}/api/webhooks/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { allowNotFound: true },
    );
  }

  async function readSubscriptions(signal) {
    const [stats, hooks] = await Promise.all([
      requestDyhub(`${config.baseUrl}/api/stats`, { method: 'GET', signal }),
      requestDyhub(`${config.baseUrl}/api/webhooks`, { method: 'GET', signal }),
    ]);
    return {
      rooms: Array.isArray(stats.data?.rooms) ? stats.data.rooms : [],
      webhooks: Array.isArray(hooks.data?.webhooks) ? hooks.data.webhooks : [],
    };
  }

  function updateRoomStatus(rooms) {
    const room = rooms.find(item => String(item?.roomId ?? '') === task.roomId);
    task.roomStatus = String(room?.status ?? '');
    task.status = task.roomStatus === 'error' ? 'error' : 'running';
    task.lastError = task.status === 'error' ? 'DyHub 房间采集异常' : '';
    task.lastCheckedAt = now();
  }

  // DyHub keeps subscriptions when the live server restarts. Only adopt an
  // unambiguous room-specific subscription to this server's callback address.
  function restoreTask() {
    if (!canRestore || !config.configured) return;
    if (restoring) return restoring;
    if (task.status !== 'idle' || now() < restoreAfter) return;

    restoreAfter = now() + RESTORE_RETRY_MS;
    restoring = readSubscriptions(AbortSignal.timeout(RESTORE_TIMEOUT_MS)).then(({ rooms, webhooks }) => {
      const targets = webhooks.filter(item => item?.url === config.callbackUrl &&
        String(item.id ?? '').trim() && ROOM_ID_RE.test(String(item.roomId ?? '')) &&
        (!item.types?.length || item.types.includes('chat')));
      if (targets.length !== 1) return;
      const [target] = targets;
      task.webhookId = String(target.id).trim();
      task.roomId = String(target.roomId);
      task.startedAt = now();
      updateRoomStatus(rooms);
    }).catch(() => {
      // A later signed callback can retry if DyHub was unavailable at startup.
    }).finally(() => { restoring = undefined; });
    return restoring;
  }

  async function takeTaskControl() {
    canRestore = false;
    await restoring;
  }

  async function startTask(roomIdValue) {
    ensureConfigured();
    const roomId = normalizeRoomId(roomIdValue);
    await takeTaskControl();

    if (task.webhookId) {
      const previousId = task.webhookId;
      try {
        await removeWebhook(previousId);
      } catch (error) {
        const wrapped = error instanceof DyhubError ? error : new DyhubError('移除旧的 DyHub Webhook 失败', 502);
        task.status = 'error';
        task.lastError = wrapped.message;
        throw wrapped;
      }
      task.webhookId = '';
    }

    task.status = 'starting';
    task.roomId = roomId;
    task.startedAt = 0;
    task.lastError = '';
    task.roomStatus = '';

    try {
      const { data } = await requestDyhub(`${config.baseUrl}/api/webhooks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          roomId,
          url: config.callbackUrl,
          secret: config.webhookSecret,
          types: ['chat', 'roomStatus', ...eventTypes()],
        }),
      });
      const webhookId = String(data?.webhook?.id ?? '').trim();
      if (!webhookId) {
        throw new DyhubError('DyHub 未返回 Webhook ID', 502);
      }
      task.webhookId = webhookId;
      task.status = 'running';
      task.startedAt = now();
      onSession();
      task.lastCheckedAt = task.startedAt;
      task.roomStatus = data?.connecting ? 'connecting' : '';
      return taskSnapshot();
    } catch (error) {
      const wrapped = error instanceof DyhubError ? error : new DyhubError('注册 DyHub Webhook 失败', 502);
      task.status = 'error';
      task.startedAt = 0;
      task.lastError = wrapped.message;
      throw wrapped;
    }
  }

  async function stopTask() {
    ensureConfigured();
    await takeTaskControl();
    if (!task.webhookId) {
      task.status = 'idle';
      task.roomId = '';
      task.startedAt = 0;
      task.lastError = '';
      task.roomStatus = '';
      task.lastCheckedAt = now();
      return taskSnapshot();
    }

    task.status = 'stopping';
    try {
      await removeWebhook(task.webhookId);
    } catch (error) {
      const wrapped = error instanceof DyhubError ? error : new DyhubError('移除 DyHub Webhook 失败', 502);
      task.status = 'error';
      task.lastError = wrapped.message;
      throw wrapped;
    }

    task.webhookId = '';
    onSession();
    task.roomId = '';
    task.status = 'idle';
    task.startedAt = 0;
    task.lastError = '';
    task.roomStatus = '';
    task.lastCheckedAt = now();
    return taskSnapshot();
  }

  async function refreshTask(roomIdValue) {
    ensureConfigured();
    await takeTaskControl();
    const roomId = normalizeRoomId(roomIdValue ?? task.roomId);

    try {
      const { rooms, webhooks } = await readSubscriptions();

      let target = task.webhookId
        ? webhooks.find((item) => String(item?.id ?? '') === task.webhookId)
        : null;

      if (!task.webhookId) {
        const adopted = webhooks.find(
          (item) =>
            String(item?.url ?? '') === config.callbackUrl &&
            (String(item?.roomId ?? '') === roomId || String(item?.roomId ?? '') === '*'),
        );
        if (adopted) {
          task.webhookId = String(adopted.id ?? '').trim();
          target = adopted;
          task.roomId = roomId;
          if (!task.startedAt) task.startedAt = now();
        }
      } else if (!target) {
        task.webhookId = '';
        task.roomId = '';
        task.status = 'idle';
        task.startedAt = 0;
        task.lastError = '';
        task.roomStatus = '';
        task.lastCheckedAt = now();
        return taskSnapshot();
      }

      task.lastCheckedAt = now();
      if (!target) {
        task.roomId = roomId;
        task.status = 'idle';
        task.startedAt = 0;
        task.lastError = '';
        task.roomStatus = '';
        return taskSnapshot();
      }

      task.roomId = task.roomId || roomId;
      updateRoomStatus(rooms);
      return taskSnapshot();
    } catch (error) {
      const wrapped = error instanceof DyhubError ? error : new DyhubError('同步 DyHub 状态失败', 502);
      task.status = 'error';
      task.lastError = wrapped.message;
      throw wrapped;
    }
  }

  async function handleCallback({ headers = {}, rawBody = '' } = {}) {
    if (!config.webhookSecret) {
      return { status: 503, body: { ok: false, reason: 'webhook-secret-not-configured' } };
    }
    if (!verifyDyhubSignature(headers, rawBody, config.webhookSecret)) {
      return { status: 401, body: { ok: false, reason: 'invalid-signature' } };
    }

    const empty = { ok: true, accepted: 0, duplicates: 0, ignored: 0, rejected: 0 };
    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { ok: false, reason: 'invalid-json' } };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { status: 400, body: { ok: false, reason: 'invalid-event' } };
    }

    const type = typeof payload.type === 'string' ? payload.type : '';
    if (type !== 'chat' && type !== 'roomStatus' && !(onInteraction && ['like', 'gift', 'follow', 'member'].includes(type))) {
      metrics.ignored += 1;
      return { status: 200, body: { ...empty, ignored: 1 } };
    }
    const callbackRoom = String(payload.roomId ?? '').trim();
    if (onInteraction && ROOM_ID_RE.test(callbackRoom)) {
      const pending = restoreTask();
      if (pending) await pending;
    }
    if (type === 'roomStatus') {
      const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
      const status = String(data.status ?? '').trim();
      if (status && (!task.roomId || !callbackRoom || callbackRoom === task.roomId)) {
        task.roomStatus = status;
        task.lastCheckedAt = now();
        if (callbackRoom && callbackRoom === task.roomId && ['closed', 'stopped'].includes(status)) onRoomEnd?.();
        if (status === 'error') {
          if (task.webhookId || task.roomId) {
            task.status = 'error';
            task.lastError = String(data.message ?? 'DyHub 房间采集异常');
          }
        } else if (task.status === 'error' && task.webhookId) {
          task.status = 'running';
          task.lastError = '';
        }
      }
      return { status: 200, body: { ...empty, roomStatus: status } };
    }

    const receivedAt = now();
    pruneSeen(receivedAt);

    if (task.status === 'running' && task.roomId && callbackRoom && callbackRoom !== task.roomId) {
      metrics.ignored += 1;
      return { status: 200, body: { ...empty, ignored: 1, staleRoom: true } };
    }

    const result = { ...empty };
    const eventId = String(payload.id ?? '').trim();
    if (eventId) {
      if (seenEvents.has(eventId)) {
        result.duplicates += 1;
        metrics.duplicates += 1;
        return { status: 200, body: result };
      }
      seenEvents.set(eventId, receivedAt);
    }

    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
    const user = payload.user && typeof payload.user === 'object' ? payload.user : {};
    const actor = String(user.id || user.secUid || '').trim();
    const attribution = { user: actor, nickname: user.nickname, source: 'dyhub', room: callbackRoom };
    if (type !== 'chat') {
      if (!eventId || !callbackRoom || task.status !== 'running' || callbackRoom !== task.roomId) {
        return { status: 200, body: { ...empty, ignored: 1 } };
      }
      if (type === 'member') {
        if (['closed', 'stopped'].includes(task.roomStatus)) {
          return { status: 200, body: { ...empty, ignored: 1 } };
        }
        const hit = onInteraction({ type, ...attribution });
        return { status: 200, body: { ...empty, interactions: hit ? 1 : 0 } };
      }
      if (type === 'follow' && (data.action !== 1 || !actor || actor === '0')) {
        return { status: 200, body: { ...empty, ignored: 1 } };
      }
      const group = String(data.groupId ?? '');
      if (data.combo && (!group || group === '0') && !data.repeatEnd) {
        return { status: 200, body: { ...empty, ignored: 1 } };
      }
      const hit = onInteraction({ type, ...attribution,
        following: type === 'follow' ? true : undefined,
        unit: 'diamond', price: Number.isSafeInteger(data.diamondCount) && data.diamondCount > 0 ? data.diamondCount : undefined,
        giftId: String(data.giftId ?? ''), name: data.giftName,
        group: group === '0' ? '' : group,
        count: type === 'follow' ? 1 : type === 'like' ? data.count : data.repeatCount || data.comboCount || data.groupCount });
      return { status: 200, body: { ...empty, interactions: hit ? 1 : 0 } };
    }
    const rawText = extractChatText(data);
    if (rawText && eventId && task.status === 'running' && callbackRoom === task.roomId && onInteraction?.({ type, text: rawText, ...attribution })) {
      return { status: 200, body: { ...empty, interactions: 1 } };
    }
    const text = replaceDouyinEmojiPlaceholders(rawText);
    const nickname = typeof user.nickname === 'string' ? user.nickname : '';
    const userId = actor ? `dyhub:${actor}` : '';
    metrics.lastCommentAt = receivedAt;

    let matched = false;
    if (text) {
      try {
        matched = Boolean(await matchesCommand(text, userId));
      } catch {
        matched = false;
      }
    }

    if (!matched) {
      result.ignored += 1;
    } else {
      let outcome;
      try {
        outcome = await onComment({ user: nickname, text, userId }, receivedAt, callbackRoom);
      } catch (error) {
        console.error('[dyhub] 弹幕入队异常', error);
        outcome = { ok: false, reason: '弹幕入队失败' };
      }
      if (outcome?.collectedOnly) {
        result.collectedOnly = (result.collectedOnly ?? 0) + 1;
      } else if (outcome?.ok) {
        result.accepted += 1;
        metrics.lastAcceptedAt = receivedAt;
      } else {
        result.rejected += 1;
        metrics.lastReason = String(outcome?.reason || '未能加入排队');
      }
    }

    pruneSeen(receivedAt);
    metrics.accepted += result.accepted;
    metrics.duplicates += result.duplicates;
    metrics.ignored += result.ignored;
    metrics.rejected += result.rejected;
    return { status: 200, body: result };
  }

  function status() {
    return {
      configured: config.configured,
      missing: [...config.missing],
      provider: 'dyhub',
      callbackPath: DYHUB_CALLBACK_PATH,
      callbackUrl: config.callbackUrl,
      dyhubUrl: config.baseUrl,
      task: taskSnapshot(),
      metrics: { ...metrics },
    };
  }

  return { status, startTask, stopTask, refreshTask, restoreTask, handleCallback };
}
