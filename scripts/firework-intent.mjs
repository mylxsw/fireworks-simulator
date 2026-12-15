import { truncateGraphemes } from './emoji.mjs';

export const DEFAULT_TYPESAFE_API_URL = 'https://api.typesafe.ai';
export const DEFAULT_TYPESAFE_MODEL = 'jev-latest';
export const DEFAULT_TYPESAFE_THRESHOLD = 0.5;
export const DEFAULT_TYPESAFE_TIMEOUT_MS = 5000;

const SYSTEM_ONE_PATH = '/v1/systemone';
const MAX_STATE_LENGTH = 600;
const QUESTION_NAME = 'firework_request';

const QUESTION_INSTRUCTIONS =
  '判断这条直播间弹幕是否在明确请求主播燃放烟花，或请求把某段文字、祝福、名字、图案用烟花放出来。';
const QUESTION_CRITERIA = {
  true: '明确请求放烟花、看烟花、来一个烟花（如“放个烟花”“来一发烟花”“想看烟花”），或请求把具体内容做成烟花展示（如“放个新年快乐”“帮我放一个比心”“给小明放个生日烟花”）。',
  false: '普通聊天、问候、评价、提问、刷屏、广告、与烟花无关的内容；只是提到“烟花”但没有请求主播燃放或展示，也判为否。',
};

const REQUEST_PREFIX_RE =
  /^(?:(?:请你?|麻烦你?|求你?|主播|可以|能不能|可不可以|能|帮我|帮忙|替我|给我|给[^\s，。！？,.!?]{1,8}(?=(?:燃放|放|来|发射|喷|做|整))|我想看|想看|我想|想要|我要|把)\s*)*(?:(?:燃放|放|来|发射|喷|做|整)\s*)?(?:(?:一|两|几)?(?:个|发|场|次|束|朵|套|下|点)\s*)?(?:(?:烟花|礼花|烟火|花火|爆竹)\s*)?/u;
const REQUEST_SUFFIX_RE =
  /(?:\s*(?:吧|呗|呀|啊|嘛|哦|啦|了|吗|呢|谢谢|拜托|好吗|行吗|可以吗|好不好|可不可以|放出来|放上天))+$/u;
const TRAILING_FIREWORK_RE = /\s*(?:烟花|礼花|烟火|花火|爆竹)$/u;
const EDGE_PUNCTUATION_RE =
  /^[\s，。！？、：；,.!?:;'"“”‘’（）()【】\[\]《》<>·—…\-~]+|[\s，。！？、：；,.!?:;'"“”‘’（）()【】\[\]《》<>·—…\-~]+$/gu;

function trimTrailingSlash(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

function parseApiUrl(value) {
  const raw = trimTrailingSlash(value) || DEFAULT_TYPESAFE_API_URL;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { endpoint: '', apiUrl: '' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { endpoint: '', apiUrl: '' };
  }

  const search = parsed.search;
  parsed.hash = '';
  let path = parsed.pathname.replace(/\/+$/, '');
  if (path.toLowerCase().endsWith(SYSTEM_ONE_PATH)) {
    path = path.slice(0, -SYSTEM_ONE_PATH.length).replace(/\/+$/, '');
  }
  const basePath = path;
  parsed.pathname = `${basePath}${SYSTEM_ONE_PATH}`;
  const endpoint = parsed.toString();

  const display = new URL(parsed.origin);
  display.pathname = basePath || '/';
  return { endpoint, apiUrl: display.toString().replace(/\/+$/, '') };
}

function parseThreshold(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return DEFAULT_TYPESAFE_THRESHOLD;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : DEFAULT_TYPESAFE_THRESHOLD;
}

function parseTimeout(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return DEFAULT_TYPESAFE_TIMEOUT_MS;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 500 && parsed <= 30_000
    ? Math.round(parsed)
    : DEFAULT_TYPESAFE_TIMEOUT_MS;
}

export function loadTypeSafeConfig(env = process.env) {
  const apiKey = String(env.TYPESAFE_API_KEY ?? '').trim();
  const { endpoint, apiUrl } = parseApiUrl(env.TYPESAFE_API_URL);
  const model = String(env.TYPESAFE_MODEL ?? '').trim() || DEFAULT_TYPESAFE_MODEL;
  const threshold = parseThreshold(env.TYPESAFE_THRESHOLD);
  const timeoutMs = parseTimeout(env.TYPESAFE_TIMEOUT_MS);

  const missing = [];
  if (!apiKey) missing.push('TYPESAFE_API_KEY');
  if (!endpoint) missing.push('TYPESAFE_API_URL');

  return {
    configured: missing.length === 0,
    missing,
    apiKey,
    apiUrl,
    endpoint,
    model,
    threshold,
    timeoutMs,
  };
}

export function extractFireworkContent(rawInput) {
  const raw = String(rawInput ?? '').trim();
  if (!raw) return '';
  const extracted = raw
    .replace(REQUEST_PREFIX_RE, '')
    .replace(REQUEST_SUFFIX_RE, '')
    .replace(TRAILING_FIREWORK_RE, '')
    .replace(REQUEST_SUFFIX_RE, '')
    .replace(EDGE_PUNCTUATION_RE, '')
    .trim();
  return extracted;
}

export function createFireworkIntentClassifier({
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  const config = loadTypeSafeConfig(env);
  const metrics = {
    checked: 0,
    accepted: 0,
    rejected: 0,
    errors: 0,
    lastCheckedAt: 0,
    lastProbability: null,
    lastDecision: '',
    lastError: '',
  };

  function recordError(message) {
    const changed = metrics.lastError !== message;
    metrics.errors += 1;
    metrics.lastCheckedAt = now();
    metrics.lastProbability = null;
    metrics.lastDecision = 'error';
    metrics.lastError = message;
    if (changed) console.warn(`[intent] ${message}`);
    return { ok: false, accepted: false, probability: null, error: message };
  }

  async function classify(text) {
    const state = truncateGraphemes(String(text ?? '').trim(), MAX_STATE_LENGTH);
    if (!state || !config.configured) {
      return { ok: false, accepted: false, probability: null, skipped: true };
    }

    metrics.checked += 1;
    metrics.lastCheckedAt = now();

    let response;
    try {
      response = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          state,
          questions: {
            [QUESTION_NAME]: {
              type: 'noul',
              instructions: QUESTION_INSTRUCTIONS,
              criteria: QUESTION_CRITERIA,
            },
          },
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      const message =
        error?.name === 'TimeoutError' || error?.name === 'AbortError'
          ? 'TypeSafe Jev 请求超时'
          : `无法连接 TypeSafe Jev：${error?.message || error}`;
      return recordError(message);
    }

    if (!response.ok) {
      if (response.status === 429) {
        return recordError('TypeSafe Jev 请求过于频繁（HTTP 429）');
      }
      if (response.status === 401 || response.status === 403) {
        return recordError('TypeSafe Jev 鉴权失败，请检查 TYPESAFE_API_KEY');
      }
      return recordError(`TypeSafe Jev 返回错误（HTTP ${response.status}）`);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return recordError('TypeSafe Jev 返回了无法解析的响应');
    }

    const probability = data?.answers?.[QUESTION_NAME]?.noul;
    if (typeof probability !== 'number' || !Number.isFinite(probability) || probability < 0 || probability > 1) {
      return recordError('TypeSafe Jev 响应缺少有效的判定概率');
    }

    const accepted = probability >= config.threshold;
    metrics.lastCheckedAt = now();
    metrics.lastProbability = probability;
    metrics.lastDecision = accepted ? 'accepted' : 'rejected';
    metrics.lastError = '';
    if (accepted) metrics.accepted += 1;
    else metrics.rejected += 1;

    return { ok: true, accepted, probability, model: String(data?.model || config.model) };
  }

  function status() {
    return {
      configured: config.configured,
      missing: [...config.missing],
      provider: 'typesafe',
      model: config.model,
      threshold: config.threshold,
      timeoutMs: config.timeoutMs,
      apiUrl: config.apiUrl,
      metrics: { ...metrics },
    };
  }

  return { classify, status };
}
