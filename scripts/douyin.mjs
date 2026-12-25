import { createHash, timingSafeEqual } from 'node:crypto';

export const DOUYIN_CALLBACK_PATH = '/api/live/douyin/callback';
export const DOUYIN_COMMENT_MSG_TYPE = 'live_comment';

const DEFAULT_API_BASE = 'https://developer.toutiao.com';
const DEFAULT_WEBCAST_BASE = 'https://webcast.bytedance.com';
const REQUEST_TIMEOUT_MS = 8000;
const SIGNED_HEADERS = ['x-nonce-str', 'x-timestamp', 'x-roomid', 'x-msg-type'];
const SEEN_TTL_MS = 10 * 60_000;
const MAX_SEEN_MESSAGES = 2000;
const TOKEN_REFRESH_MARGIN_S = 300;

export class DouyinError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'DouyinError';
    this.status = status;
  }
}

export function loadDouyinConfig(env = process.env) {
  const read = (key) => String(env[key] ?? '').trim();
  const readBase = (key, fallback) => (read(key).replace(/\/+$/, '') || fallback);
  return {
    appId: read('DOUYIN_APP_ID'),
    appSecret: read('DOUYIN_APP_SECRET'),
    pushSecret: read('DOUYIN_PUSH_SECRET'),
    publicUrl: read('LIVE_PUBLIC_URL').replace(/\/+$/, ''),
    apiBase: readBase('DOUYIN_API_BASE_URL', DEFAULT_API_BASE),
    webcastBase: readBase('DOUYIN_WEBCAST_BASE_URL', DEFAULT_WEBCAST_BASE),
  };
}

function missingConfigNames(config) {
  const missing = [];
  if (!config.appId) missing.push('DOUYIN_APP_ID');
  if (!config.appSecret) missing.push('DOUYIN_APP_SECRET');
  if (!config.pushSecret) missing.push('DOUYIN_PUSH_SECRET');
  return missing;
}

export function douyinSignature(headers, body, secret) {
  const parts = SIGNED_HEADERS
    .filter((key) => headers?.[key] !== undefined && headers?.[key] !== null)
    .sort()
    .map((key) => `${key}=${headers[key]}`);
  return createHash('md5')
    .update(`${parts.join('&')}${String(body ?? '')}${secret}`, 'utf8')
    .digest('base64');
}

export function verifyDouyinSignature(headers, body, secret) {
  if (!secret) return false;
  const provided = String(headers?.['x-signature'] ?? '').trim();
  if (!provided) return false;
  const expected = douyinSignature(headers, body, secret);
  const left = Buffer.from(provided, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function quoteLargeRoomIds(text) {
  return text.replace(/("room_id"\s*:\s*)(\d{10,})/g, '$1"$2"');
}

function tokenErrorMessage(code) {
  if (code === 40015) return '抖音 AppID 无效，请检查 DOUYIN_APP_ID';
  if (code === 40017) return '抖音 AppSecret 无效，请检查 DOUYIN_APP_SECRET';
  if (code === 40020) return '抖音授权类型错误，请检查应用凭证';
  return `获取抖音 access_token 失败${code ? `（错误码 ${code}）` : ''}`;
}

function taskErrorMessage(code) {
  if (code === 5003019) return '无法启动评论推送：主播未开播、玩法未挂载，或评论互动能力尚未生效';
  if (code === 40022) return '抖音 access_token 无效，请稍后重试';
  if (code === 40023) return '启动评论推送失败：请求参数不完整';
  if (code === 40007) return '抖音接口调用过于频繁，请稍后再试';
  if (code === 10001) return '抖音平台服务异常，请稍后重试';
  return `抖音接口返回错误${code ? `（错误码 ${code}）` : ''}`;
}

function errorCodeOf(data) {
  return Number(data?.err_no ?? data?.errCode ?? data?.status_code ?? data?.data?.error_code ?? 0) || 0;
}

export function createDouyinService({
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  onComment,
  onInteraction, eventTypes = () => [], onSession = () => {},
  matchesCommand = () => true,
  now = () => Date.now(),
} = {}) {
  if (typeof onComment !== 'function') {
    throw new TypeError('createDouyinService requires onComment');
  }

  const config = loadDouyinConfig(env);
  const missing = missingConfigNames(config);
  const configured = missing.length === 0;

  let tokenCache = { value: '', expiresAt: 0 };
  let tokenRequest = null;

  const task = {
    roomId: '',
    status: 'idle',
    startedAt: 0,
    lastError: '',
    lastCheckedAt: 0,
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
  const seenMessages = new Map();

  function taskSnapshot() {
    return { ...task };
  }

  function ensureConfigured() {
    if (!configured) {
      throw new DouyinError(`抖音接入尚未配置：请在 .env 中补齐 ${missing.join('、')} 后重启服务`, 400);
    }
  }

  function normalizeRoomId(value) {
    const roomId = String(value ?? '').trim();
    if (!/^\d{6,25}$/.test(roomId)) {
      throw new DouyinError('直播间 ID 应为 6-25 位数字', 400);
    }
    return roomId;
  }

  async function requestJson(url, init = {}, { preserveLargeRoomId = false } = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new DouyinError('无法连接抖音开放平台，请检查网络后重试', 502);
    }

    let text = '';
    try {
      text = await response.text();
    } catch {
      throw new DouyinError('读取抖音开放平台响应失败', 502);
    }

    let data = {};
    if (text) {
      try {
        data = JSON.parse(preserveLargeRoomId ? quoteLargeRoomIds(text) : text);
      } catch {
        throw new DouyinError('抖音开放平台返回了无法解析的数据', 502);
      }
    }

    if (!response.ok && errorCodeOf(data) !== 40022) {
      const code = errorCodeOf(data);
      throw new DouyinError(
        `抖音开放平台请求失败${code ? `（错误码 ${code}）` : `（HTTP ${response.status}）`}`,
        502,
      );
    }
    return data;
  }

  async function requestNewToken() {
    const data = await requestJson(`${config.apiBase}/api/apps/v2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        appid: config.appId,
        secret: config.appSecret,
        grant_type: 'client_credential',
      }),
    });
    const code = errorCodeOf(data);
    const token = data?.data?.access_token;
    if (code !== 0 || !token) {
      throw new DouyinError(tokenErrorMessage(code), 502);
    }
    const expiresIn = Number(data?.data?.expires_in ?? 7200);
    const ttlSeconds = Math.max(30, (Number.isFinite(expiresIn) ? expiresIn : 7200) - TOKEN_REFRESH_MARGIN_S);
    tokenCache = { value: String(token), expiresAt: now() + ttlSeconds * 1000 };
    return tokenCache.value;
  }

  async function ensureAccessToken(force = false) {
    if (!force && tokenCache.value && now() < tokenCache.expiresAt) {
      return tokenCache.value;
    }
    if (!force && tokenRequest) return tokenRequest;
    if (force) {
      tokenCache = { value: '', expiresAt: 0 };
    }
    const pending = requestNewToken().finally(() => {
      if (tokenRequest === pending) tokenRequest = null;
    });
    tokenRequest = pending;
    return pending;
  }

  async function callWithAccessToken(perform) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await ensureAccessToken(attempt > 0);
      const data = await perform(token);
      if (errorCodeOf(data) === 40022 && attempt === 0) continue;
      return data;
    }
    throw new DouyinError('抖音 access_token 无效，请稍后重试', 502);
  }

  const subscriptions = new Set();
  async function sendStop(roomId) {
    for (const type of subscriptions) {
      const stopped = await taskRequest('stop', roomId, type);
      if (errorCodeOf(stopped)) throw new DouyinError(taskErrorMessage(errorCodeOf(stopped)), 502);
      subscriptions.delete(type);
    }
    return taskRequest('stop', roomId, DOUYIN_COMMENT_MSG_TYPE);
  }

  async function taskRequest(action, roomId, type) {
    return callWithAccessToken((token) =>
      requestJson(`${config.webcastBase}/api/live_data/task/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'access-token': token },
        body: JSON.stringify({
          appid: config.appId,
          msg_type: type,
          roomid: roomId,
        }),
      }),
    );
  }

  async function startTask(roomIdValue) {
    ensureConfigured();
    const roomId = normalizeRoomId(roomIdValue ?? task.roomId);
    const previousRoom = task.roomId;

    if (
      previousRoom &&
      previousRoom !== roomId &&
      (task.status === 'running' || task.status === 'pending')
    ) {
      try {
        await sendStop(previousRoom);
      } catch {
        // A stale task for another room must not block the new room.
      }
    }

    task.status = 'starting';
    task.roomId = roomId;
    task.lastError = '';

    try {
      const data = await taskRequest('start', roomId, DOUYIN_COMMENT_MSG_TYPE);
      const code = errorCodeOf(data);
      if (code !== 0) {
        throw new DouyinError(taskErrorMessage(code), 502);
      }
      // Optional permissions must never take down an otherwise working comment feed.
      const failed = [];
      for (const kind of eventTypes()) {
        const type = 'live_' + kind;
        try {
          const reply = await taskRequest('start', roomId, type);
          if (errorCodeOf(reply) !== 0) throw new Error();
          subscriptions.add(type);
        } catch { failed.push(kind); }
      }
      task.interactionError = failed.length ? failed.map(kind => kind === 'like' ? '点赞' : kind === 'follow' ? '关注' : '礼物').join('、') + '订阅失败，请检查权限' : '';
      task.status = 'running';
      task.startedAt = now();
      onSession(failed);
      task.lastCheckedAt = task.startedAt;
      task.lastError = '';
      return taskSnapshot();
    } catch (error) {
      const wrapped = error instanceof DouyinError ? error : new DouyinError('启动评论推送失败', 502);
      task.status = 'error';
      task.startedAt = 0;
      task.lastError = wrapped.message;
      throw wrapped;
    }
  }

  async function stopTask(roomIdValue) {
    ensureConfigured();
    const roomId = normalizeRoomId(roomIdValue ?? task.roomId);
    task.status = 'stopping';
    task.roomId = roomId;

    try {
      const data = await sendStop(roomId);
      const code = errorCodeOf(data);
      if (code !== 0) {
        throw new DouyinError(taskErrorMessage(code), 502);
      }
    } catch (error) {
      const wrapped = error instanceof DouyinError ? error : new DouyinError('停止评论推送失败', 502);
      task.status = 'error';
      task.lastError = wrapped.message;
      throw wrapped;
    }

    task.status = 'idle';
    onSession();
    task.startedAt = 0;
    task.lastError = '';
    task.lastCheckedAt = now();
    return taskSnapshot();
  }

  async function refreshTask(roomIdValue) {
    ensureConfigured();
    const roomId = normalizeRoomId(roomIdValue ?? task.roomId);
    const query = new URLSearchParams({
      appid: config.appId,
      msg_type: DOUYIN_COMMENT_MSG_TYPE,
      roomid: roomId,
    });

    try {
      const data = await callWithAccessToken((token) =>
        requestJson(`${config.webcastBase}/api/live_data/task/get?${query}`, {
          method: 'GET',
          headers: { 'content-type': 'application/json', 'access-token': token },
        }),
      );
      const code = errorCodeOf(data);
      if (code !== 0) {
        throw new DouyinError(taskErrorMessage(code), 502);
      }
      const statusCode = Number(data?.data?.status ?? 0);
      task.roomId = roomId;
      task.lastCheckedAt = now();
      task.lastError = '';
      if (statusCode === 3) {
        task.status = 'running';
        if (!task.startedAt) task.startedAt = task.lastCheckedAt;
      } else if (statusCode === 2) {
        task.status = 'pending';
        task.startedAt = 0;
      } else if (statusCode === 1) {
        task.status = 'idle';
        task.startedAt = 0;
      } else {
        throw new DouyinError('抖音返回了未知的任务状态', 502);
      }
      return taskSnapshot();
    } catch (error) {
      const wrapped = error instanceof DouyinError ? error : new DouyinError('同步任务状态失败', 502);
      task.status = 'error';
      task.lastError = wrapped.message;
      throw wrapped;
    }
  }

  async function launch(tokenValue) {
    ensureConfigured();
    const token = String(tokenValue ?? '').trim();
    if (token.length < 4 || token.length > 1024) {
      throw new DouyinError('启动凭证无效', 400);
    }

    const data = await callWithAccessToken((accessToken) =>
      requestJson(
        `${config.webcastBase}/api/webcastmate/info`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-token': accessToken },
          body: JSON.stringify({ token }),
        },
        { preserveLargeRoomId: true },
      ),
    );
    const code = errorCodeOf(data);
    const roomId = String(data?.data?.info?.room_id ?? '').trim();
    if (code !== 0 || !/^\d{6,25}$/.test(roomId)) {
      if (code === 40002) {
        throw new DouyinError('应用尚未开通「玩法客户端（exe）」能力，无法获取直播信息', 502);
      }
      if (code === 40007) throw new DouyinError('抖音接口调用过于频繁，请稍后再试', 502);
      if (code === 40001) {
        throw new DouyinError('启动凭证无效或已过期，请从直播伴侣重新启动玩法', 502);
      }
      throw new DouyinError('无法从启动凭证获取直播间信息，请从直播伴侣重新启动玩法', 502);
    }

    const started = await startTask(roomId);
    return { roomId, task: started };
  }

  function pruneSeen(currentTime) {
    for (const [id, seenAt] of seenMessages) {
      if (currentTime - seenAt <= SEEN_TTL_MS) break;
      seenMessages.delete(id);
    }
    while (seenMessages.size > MAX_SEEN_MESSAGES) {
      const oldest = seenMessages.keys().next().value;
      if (oldest === undefined) break;
      seenMessages.delete(oldest);
    }
  }

  async function handleCallback({ headers = {}, rawBody = '' } = {}) {
    if (!config.pushSecret) {
      return { status: 503, body: { ok: false, reason: 'push-secret-not-configured' } };
    }
    if (!verifyDouyinSignature(headers, rawBody, config.pushSecret)) {
      return { status: 401, body: { ok: false, reason: 'invalid-signature' } };
    }

    const empty = { ok: true, accepted: 0, duplicates: 0, ignored: 0, rejected: 0 };
    const type = String(headers['x-msg-type'] ?? '');
    if (type !== DOUYIN_COMMENT_MSG_TYPE && !(onInteraction && ['live_like', 'live_gift', 'live_follow'].includes(type))) {
      return { status: 200, body: { ...empty, ignored: 1 } };
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { ok: false, reason: 'invalid-json' } };
    }

    const items = Array.isArray(payload) ? payload : payload && typeof payload === 'object' ? [payload] : [];
    if (!items.length) return { status: 200, body: empty };

    const receivedAt = now();
    pruneSeen(receivedAt);

    const callbackRoom = String(headers['x-roomid'] ?? '').trim();
    if (task.status === 'running' && task.roomId && callbackRoom && callbackRoom !== task.roomId) {
      metrics.ignored += items.length;
      return { status: 200, body: { ...empty, ignored: items.length, staleRoom: true } };
    }

    const result = { ...empty };
    const pending = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') {
        result.ignored += 1;
        continue;
      }

      const id = String(item.msg_id ?? '').trim();
      const msgId = id && type + ':' + id;
      if (msgId) {
        if (seenMessages.has(msgId)) {
          result.duplicates += 1;
          continue;
        }
        seenMessages.set(msgId, receivedAt);
      }

      if (type !== DOUYIN_COMMENT_MSG_TYPE) {
        if (!msgId || item.test || !callbackRoom || task.status !== 'running' || task.roomId !== callbackRoom) {
          result.ignored++;
          continue;
        }
        const user = String(item.sec_openid ?? '').trim();
        const following = typeof item.is_follow_anchor === 'boolean' ? item.is_follow_anchor : undefined;
        const hit = onInteraction({ ...(type === 'live_follow'
          ? { type: 'follow', user, count: 1, following: [1, 2].includes(item.use_follow_action) ? item.use_follow_action === 1 : following }
          : type === 'live_like' ? { type: 'like', user, following, count: item.like_num }
          : { type: 'gift', user, following, unit: 'fen',
            price: Number.isSafeInteger(item.gift_value) && item.gift_value > 0 && item.gift_num > 0
              ? item.gift_value / item.gift_num : undefined,
            giftId: String(item.sec_gift_id ?? item.gift_id ?? ''), name: item.gift_name, count: item.gift_num }),
          nickname: item.nickname, source: 'official', room: callbackRoom });
        if (hit) result.interactions = (result.interactions || 0) + 1;
        else result.ignored++;
        continue;
      }
      const text = typeof item.content === 'string' ? item.content : '';
      const nickname = typeof item.nickname === 'string' ? item.nickname : '';
      const openId = typeof item.sec_openid === 'string' ? item.sec_openid.trim() : '';
      metrics.lastCommentAt = receivedAt;

      if (!text) {
        result.ignored += 1;
        continue;
      }
      if (msgId && task.status === 'running' && callbackRoom === task.roomId && onInteraction?.({
        type: 'chat', text, user: openId, nickname, following: item.is_follow_anchor, source: 'official', room: callbackRoom,
      })) {
        result.interactions = (result.interactions || 0) + 1;
        continue;
      }
      pending.push({ text, nickname, openId, following: item.is_follow_anchor });
    }

    const matches = await Promise.all(
      pending.map(async (item) => {
        try {
          return Boolean(await matchesCommand(item.text, item.openId ? `douyin:${item.openId}` : ''));
        } catch {
          return false;
        }
      }),
    );

    for (let index = 0; index < pending.length; index += 1) {
      if (!matches[index]) {
        result.ignored += 1;
        continue;
      }
      const { text, nickname, openId, following } = pending[index];
      let outcome;
      try {
        outcome = await onComment({ user: nickname, text, userId: openId ? `douyin:${openId}` : '', ...(typeof following === 'boolean' ? { following } : {}) }, receivedAt, callbackRoom);
      } catch (error) {
        console.error('[douyin] 弹幕入队异常', error);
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
    const callbackUrl = config.publicUrl ? `${config.publicUrl}${DOUYIN_CALLBACK_PATH}` : '';
    return {
      configured,
      missing: [...missing],
      callbackPath: DOUYIN_CALLBACK_PATH,
      callbackUrl,
      task: taskSnapshot(),
      metrics: { ...metrics },
    };
  }

  return { status, startTask, stopTask, refreshTask, launch, handleCallback };
}
