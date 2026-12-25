import { LIKE_SHELL_LIMIT, StyleBag } from '../shared/ambient.mjs';
import { validateRules, createSession, describe, describeGuideRule } from './interactions.mjs';
import { countdownPresets, createNewYear, program } from './new-year.mjs';
import { planBlessings } from './blessing.mjs';
import { SEGMENTATION_TIMEOUT_MS, createBlessingSegmenter, displayText, localBlessingScreens } from './blessing-text.mjs';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, extname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { DOUYIN_CALLBACK_PATH, DouyinError, createDouyinService } from './douyin.mjs';
import { DYHUB_CALLBACK_PATH, DyhubError, createDyhubService } from './dyhub.mjs';
import { replaceDouyinEmojiPlaceholders, truncateGraphemes } from './emoji.mjs';
import { createFireworkIntentClassifier, extractFireworkContent } from './firework-intent.mjs';
import { openLiveAnalytics, reportFilters } from './live-analytics.mjs';
import { audioType, createLiveVoice, voiceDefaults, voiceSettings, voiceText } from './live-voice.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function loadDotEnv() {
  const file = resolve(ROOT, '.env');
  if (!existsSync(file)) return;
  try {
    const parsed = parseEnv(readFileSync(file, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    console.warn(`  .env 读取失败，已忽略：${error.message}`);
  }
}

loadDotEnv();

const DIST = resolve(ROOT, 'dist');
const PORT = Number(process.env.LIVE_PORT || 8787);
const HOST = process.env.LIVE_HOST || '127.0.0.1';
const TOKEN = process.env.LIVE_TOKEN || '';
const MAX_QUEUE = Number(process.env.LIVE_MAX_QUEUE || 30);
const MAX_TEXT = 12;
const STALE_SHOW_MS = 20_000;

const BLOCKLIST = (process.env.LIVE_BLOCKLIST || '')
  .split(',')
  .map((word) => word.trim())
  .filter(Boolean);
const blocked = text => BLOCKLIST.some(word => text.includes(word));

const CITIES = [
  { id: 'harbor', name: '夜海' },
  { id: 'harbor-v2', name: '夜海 V2' },
  { id: 'hongyadong', name: '重庆 · 洪崖洞' },
  { id: 'bund', name: '上海 · 外滩' },
  { id: 'victoria', name: '香港 · 维港' },
];

// Style metadata is shared with the client build in shared/firework-catalog.json.
const CATALOG_FILE = resolve(ROOT, 'shared', 'firework-catalog.json');
const FIREWORK_CATALOG = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
if (!Array.isArray(FIREWORK_CATALOG.ambient) || !Array.isArray(FIREWORK_CATALOG.shows) ||
    !Array.isArray(FIREWORK_CATALOG.sfx) || !Array.isArray(FIREWORK_CATALOG.fonts) ||
    !FIREWORK_CATALOG.ambient.length || !FIREWORK_CATALOG.shows.length ||
    !FIREWORK_CATALOG.sfx.length || !FIREWORK_CATALOG.fonts.length) {
  throw new Error('shared/firework-catalog.json 缺少 ambient、shows、sfx 或 fonts 配置');
}
const AMBIENT_STYLE_CATALOG = FIREWORK_CATALOG.ambient.map(({ id, name, hint }) => ({ id, name, hint }));
const AMBIENT_STYLE_IDS = AMBIENT_STYLE_CATALOG.map((item) => item.id);
const SFX_CATALOG = FIREWORK_CATALOG.sfx.map(({ id, name, hint }) => ({ id, name, hint }));
const SFX_IDS = SFX_CATALOG.map((item) => item.id);
const FONT_CATALOG = FIREWORK_CATALOG.fonts.map(({ id, name, hint, family }) => ({ id, name, hint, family }));
const FONT_IDS = FONT_CATALOG.map((item) => item.id);
// Staged shows the live page can play on demand; ids match src/firework/shows.ts.
const SHOWS = FIREWORK_CATALOG.shows.map(({ id, shapeName, showName, hint }) => ({
  id,
  name: shapeName,
  show: showName,
  hint: hint || '',
}));
const SHOW_MODES = new Set(['single', 'full']);
const MAX_SHOWS = 6;
const WELCOME_DURATION_MS = 4000;
const AUTO_FIREWORKS_IDLE_MIN = 5;
const AUTO_FIREWORKS_IDLE_MAX = 600;
const SHOW_IDS = SHOWS.map(item => item.id);
const DEFAULT_AUTO_FIREWORKS = { enabled: false, idleSeconds: 30, mode: 'full', pool: SHOW_IDS };
const autoFireworkStyles = new StyleBag();
let autoFireworksAt = null;
let autoFireworksReady = false;

const DATA_DIR = resolve(process.env.LIVE_DATA_DIR || resolve(ROOT, 'data'));
const WARMUP_FILE = resolve(DATA_DIR, 'warmup.json');
const libraryFile = resolve(DATA_DIR, 'gift-library.json');
const DISPLAY_FILE = resolve(DATA_DIR, 'display.json');
const OPERATOR_FILE = resolve(DATA_DIR, 'operator.json');
const VOICE_FILE = resolve(DATA_DIR, 'voice.json');
const configWarnings = new Set();
const DANMAKU_MODES = ['official', 'dyhub'];
let danmakuMode = normalizeDanmakuMode(process.env.LIVE_DANMAKU_MODE);
let savedMode;
let switchingMode = false;
let configRevision = 0;
const instanceId = randomUUID();
let analytics, analyticsError, analyticsRetryAt = 0;

function useAnalytics(operation) {
  if (Date.now() < analyticsRetryAt) return undefined;
  try {
    analytics ??= openLiveAnalytics(DATA_DIR);
    return operation(analytics);
  } catch (error) {
    analyticsError = Date.now();
    analyticsRetryAt = analyticsError + 5000;
    console.warn('[直播报表] 无法访问记录库', error.code || error.name);
    return undefined;
  }
}

function activeRoom() {
  const task = (danmakuMode === 'dyhub' ? dyhub : douyin).status().task;
  return task.status === 'running' ? task.roomId : '';
}

function effectRecord(id, effect, context, detail = '') {
  const { type, source, user, nickname, room, simulated } = context;
  const name = typeof nickname === 'string' && nickname.trim() ? sanitizeUser(nickname) : '';
  const viewer = blocked(name) ? '' : name;
  const actor = user && user !== '0' && !simulated
    ? createHash('sha256').update(JSON.stringify([source, user])).digest('hex').slice(0, 16) : '';
  return { id, effect, source: simulated || source === 'simulation' ? 'simulation' : type, viewer, actor,
    room: room === undefined ? activeRoom() : /^\d{6,25}$/.test(room) ? room : '',
    detail: truncateGraphemes(String(detail), 80), at: Date.now() };
}

function recordEffects(records) {
  if (records.length) useAnalytics(db => db.write(records));
}

function showEffect(id, mode) {
  const entry = SHOWS.find(item => item.id === id);
  return mode === 'single' ? entry.name : entry.show;
}

function warnConfig(name) {
  configWarnings.add(name);
  console.warn('配置无效，已回退：' + name);
}

function readConfig(file, label) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
  }
  warnConfig(label);
  return {};
}

const DISPLAY_SETTINGS = {
  idleCopy: {
    kind: 'idle-copy',
    max: 1200,
    defaultValue: { text: '发一句祝福，\n燃放你的烟花', align: 'center' },
    label: '待播文案',
  },
  textDensity: { min: 60, max: 400, step: 10, defaultValue: 140, label: '主烟花文字密度' },
  skyBrightness: { min: 0, max: 225, step: 5, defaultValue: 100, label: '夜空亮度' },
  skyTint: { kind: 'color', defaultValue: 'auto', label: '夜空色调' },
  skyGlowBrightness: { min: 0, max: 300, step: 5, defaultValue: 100, label: '烟花照亮天空的亮度' },
  skyGlowTint: { kind: 'color', defaultValue: 'auto', label: '烟花照亮天空的色调' },
  mainBrightness: { min: 25, max: 500, step: 5, defaultValue: 100, label: '主烟花亮度' },
  ambientBrightness: { min: 25, max: 500, step: 5, defaultValue: 100, label: '小烟花亮度' },
  ambientCount: { min: 1, max: 10, step: 1, defaultValue: 3, label: '小烟花数量' },
  ambientInterval: { min: 0.3, max: 3, step: 0.1, defaultValue: 0.6, label: '小烟花间隔' },
  ambientStyles: {
    kind: 'ids',
    ids: new Set(AMBIENT_STYLE_IDS),
    defaultValue: [...AMBIENT_STYLE_IDS],
    label: '小烟花样式',
  },
  sfx: {
    kind: 'id',
    ids: new Set(SFX_IDS),
    defaultValue: SFX_IDS[0],
    label: '烟花音效',
  },
  textFont: {
    kind: 'id',
    ids: new Set(FONT_IDS),
    defaultValue: FONT_IDS[0],
    label: '烟花文字字体',
  },
};
const WARMUP_MAX_EFFECTS = 20;
const WARMUP_IDLE_MIN = 5;
const WARMUP_IDLE_MAX = 120;
const WARMUP_IDLE_DEFAULT = 15;
const WARMUP_COLORS = new Set(['red', 'orange', 'yellow', 'green', 'blue', 'violet', 'white', 'gold']);
const WARMUP_DEFAULT_EFFECTS = ['新年快乐', '生日快乐', '平安喜乐', '心想事成'];

function defaultWarmup() {
  return {
    enabled: true,
    ambient: false,
    idleSeconds: WARMUP_IDLE_DEFAULT,
    effects: WARMUP_DEFAULT_EFFECTS.map((text) => ({ text, color: '' })),
  };
}

const settings = {
  repeats: 3, scale: 2, smart: true, petals: true, finale: true,
  together: true, size: 5, batches: 2, target: 10, gap: 1.3,
  jevSize: 8, jevWindow: 120, aiSegmentation: false,
};
const limits = {
  repeats: [1, 3], scale: [1, 3],
  size: [1, 6], batches: [1, 10], target: [1, 120], gap: [0, 10],
  jevSize: [1, 16], jevWindow: [0, 500],
};
const batchSize = () => settings.together && settings.scale !== 3 ? settings.size : 1;
const capacity = () => Math.min(MAX_QUEUE, batchSize() * settings.batches);
const state = {
  settings,
  paused: false,
  showNickname: true,
  soundEnabled: true,
  framing: 'phone',
  city: CITIES[0].id,
  ...loadDisplaySettings(),
  nowPlaying: null,
  queue: [],
  shows: [],
  playedCount: 0,
  warmup: defaultWarmup(),
  welcome: { enabled: false, mode: 'ambient', ambient: ['peony', 'ring', 'willow'], show: ['heart-deluxe', 'sphere-bloom'] },
  autoFireworks: DEFAULT_AUTO_FIREWORKS,
};
const hasQueueSpace = () => state.queue.length < capacity();
const backgroundFile = id => resolve(DATA_DIR, `voice-background-${id}.audio`);
const voiceId = value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value);
const voiceClient = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
let voiceOptions = { ...voiceDefaults };
try {
  const savedVoice = readConfig(VOICE_FILE, '直播声音');
  voiceOptions = { ...voiceDefaults, ...voiceSettings({ ...voiceDefaults, ...savedVoice }) };
  const asset = savedVoice.background;
  if (asset && voiceId(asset.id) && ['audio/mpeg', 'audio/wav'].includes(asset.type) &&
      typeof asset.name === 'string' && existsSync(backgroundFile(asset.id))) {
    voiceOptions.background = { id: asset.id, type: asset.type, name: asset.name };
  }
} catch {
  warnConfig('直播声音');
}
const festivalFile = resolve(DATA_DIR, 'new-year.json');
let savedFestival = {};
if (existsSync(festivalFile)) {
  try {
    const data = JSON.parse(readFileSync(festivalFile, 'utf8'));
    if (!Array.isArray(data.history) || data.history.some(row => !Number.isFinite(row?.at) || typeof row.text !== 'string')) {
      throw new Error('invalid history');
    }
    savedFestival = data;
  } catch {
    console.warn('[倒计时] 预约文件无法读取');
  }
}
if (savedFestival.event?.end > Date.now() && savedFestival.waiting) {
  const { queue, shows, paused, playedCount, showNickname, soundEnabled, city, pending } = savedFestival.waiting;
  if (Array.isArray(queue) && Array.isArray(shows)) {
    Object.assign(state, { queue, shows, paused, playedCount, showNickname, soundEnabled, city, nowPlaying: pending ?? null });
  }
}
const festival = createNewYear({
  saved: savedFestival,
  blocked: text => BLOCKLIST.some(word => text.includes(word)),
  save: ({ event, history }) => {
    const { queue, shows, paused, playedCount, showNickname, soundEnabled, city, nowPlaying } = state;
    const pending = nowPlaying?.restartPending ? nowPlaying : undefined;
    const waiting = event ? { queue, shows: shows.filter(item => item.source !== 'welcome'),
      paused, playedCount, showNickname, soundEnabled, city, pending } : undefined;
    saveConfig(festivalFile, { event, history, waiting });
  },
});
festival.tick();
let storageError = false;
let screen = null;
let castChanged = false;
function persistFestival(force = false) {
  try {
    festival.flush(force);
    storageError = false;
  } catch {
    if (!storageError) console.warn('[倒计时] 无法保存预约和祝福');
    storageError = true;
  }
}
// Rehearsal uses the same model with a separate batch, cache and capacity.
const previewIntent = createFireworkIntentClassifier();
const fireworkIntent = createFireworkIntentClassifier({ canSend: () => hasQueueSpace() || festival.collecting() });
const blessingSegmenter = createBlessingSegmenter();
let pendingLayouts = new WeakMap();

const sseClients = new Set();

function sanitizeUser(value) {
  const raw = String(value ?? '')
    .normalize('NFKC')
    .replace(/^@+/, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateGraphemes(raw, 24) || '匿名观众';
}

const DANMAKU_COMMAND_RE = /^#?\s*烟花\s*[:：,，]?\s*(.*)$/u;
const CALLBACK_MAX_BYTES = 256 * 1024;

function normalizeDanmakuInput(value, options) {
  const normalized = String(value ?? '')
    .normalize('NFKC')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return replaceDouyinEmojiPlaceholders(normalized, options);
}

function chatInteractionEvent(event) {
  const text = normalizeDanmakuInput(event.text);
  const keywordText = normalizeDanmakuInput(event.text, { matchKeywords: true });
  if (!text || blocked(text) || blocked(keywordText) || Array.from(text).length > 600) return null;
  return { ...event, text, keywordText, count: 1 };
}

const QUEUE_FULL = '待播队列已满，稍后再来';
const REVIEW_FAILURES = {
  unconfigured: 'AI 未配置',
  timeout: 'AI 审核超时，请重试',
  full: QUEUE_FULL,
  unavailable: 'AI 审核异常，请稍后重试',
};

// Both platform callbacks and operator simulations use this gate. Only the
// operator needs a reason. Never forward raw provider errors to the browser.
async function reviewDanmaku(value, audience = false, preview = false) {
  const raw = normalizeDanmakuInput(value);
  if (!raw) return { ok: false, reason: '请写一句祝福' };
  if (BLOCKLIST.some(word => raw.includes(word))) return { ok: false, reason: '包含屏蔽词' };
  if (Array.from(raw).length > 600) return { ok: false, reason: '弹幕超过 600 字' };
  if (!preview && !hasQueueSpace() && !(audience && festival.collecting())) return { ok: false, reason: QUEUE_FULL };
  const parsed = parseDanmaku(raw, { loose: true });
  if (!parsed.ok) return parsed;
  const decision = await (preview ? previewIntent : fireworkIntent).classify(raw, danmakuMode === 'official' ? 1600 : undefined);
  if (!decision.ok) {
    return { ok: false, reason: REVIEW_FAILURES[decision.code] ?? 'AI 审核繁忙，请稍后重试' };
  }
  return decision.accepted ? { ok: true } : { ok: false, reason: '未通过 AI 祝福审核' };
}

// Bind an explicitly marked note once, to a verified account in this session only.
const notes = new Map();
async function matchesDanmaku(value, userId) {
  const note = normalizeDanmakuInput(value).match(/^赠言[：:\s]+(.+)$/u);
  if (note && interactions.rules.some(r => r.enabled && r.type === 'gift')) {
    if (!userId || userId.endsWith(':0')) return false;
    const slot = { expires: Date.now() + 60000 };
    notes.delete(userId);
    if (notes.size >= 512) notes.delete(notes.keys().next().value);
    notes.set(userId, slot);
    const review = await reviewDanmaku(note[1], true, true);
    if (review.ok) {
      slot.text = parseDanmaku(note[1], { loose: true }).content;
      if (slot.request && state.shows.includes(slot.request)) {
        slot.request.text = slot.text;
        broadcastState();
      }
    }
    return false;
  }
  return (await reviewDanmaku(value, true)).ok;
}

const DANMAKU_CONTENT_CLEAN_RE =
  /[^\p{Script=Han}\p{Script=Latin}\p{Nd}\p{Extended_Pictographic}\p{Emoji_Component}\p{Emoji_Modifier}\s，。！？、：；,.!?:;'"“”‘’（）()【】\[\]《》<>·—…\-~]/gu;
const DANMAKU_EDGE_PUNCTUATION_RE =
  /^[\s，。！？、：；,.!?:;'"“”‘’（）()【】\[\]《》<>·—…\-~]+|[\s，。！？、：；,.!?:;'"“”‘’（）()【】\[\]《》<>·—…\-~]+$/gu;

function finishDanmakuContent(content, paginate) {
  if (!content) return { ok: false, reason: '请写一句祝福' };
  if (BLOCKLIST.some((word) => content.includes(word))) {
    return { ok: false, reason: '这句话不适合在直播间放' };
  }

  const visible = paginate ? displayText(content) : truncateGraphemes(content, MAX_TEXT).trim();
  if (!visible) {
    return { ok: false, reason: '文字里没有可以放上天的字符' };
  }
  return { ok: true, content: visible, ...(paginate && visible !== content ? { truncated: true } : {}) };
}

function parseDanmaku(value, { loose = false, direct = false, paginate = false } = {}) {
  const raw = normalizeDanmakuInput(value);
  if (direct) {
    const legacy = raw.match(/^#?\s*烟花(?:\s+|[:：,，]\s*)(.+)$/u);
    const content = (legacy ? legacy[1] : raw)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(DANMAKU_CONTENT_CLEAN_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
    return finishDanmakuContent(content, paginate);
  }

  const match = raw.match(DANMAKU_COMMAND_RE);
  if (!match && !loose) {
    return { ok: false, reason: '格式不对，请发送「烟花 新年快乐」' };
  }

  const phrase = /放|烟花|礼花|花火/u.test(raw) ? extractFireworkContent(raw) : raw;
  let content = (match ? match[1] : phrase)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(DANMAKU_CONTENT_CLEAN_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (loose && !match) {
    content = content.replace(DANMAKU_EDGE_PUNCTUATION_RE, '').trim();
  }

  return finishDanmakuContent(content, paginate);
}

function normalizeWarmupEffects(value) {
  if (!Array.isArray(value)) return { ok: false, reason: '效果列表格式不对' };
  if (value.length > WARMUP_MAX_EFFECTS) {
    return { ok: false, reason: `最多 ${WARMUP_MAX_EFFECTS} 个效果` };
  }

  const effects = [];
  const seen = new Set();
  for (const [index, item] of value.entries()) {
    const parsed = parseDanmaku(`烟花 ${String(item?.text ?? '')}`);
    if (!parsed.ok) return { ok: false, reason: `第 ${index + 1} 个效果：${parsed.reason}` };
    const color = String(item?.color ?? '').trim();
    if (color && !WARMUP_COLORS.has(color)) {
      return { ok: false, reason: `第 ${index + 1} 个效果：未知颜色` };
    }
    const key = `${parsed.content}|${color}`;
    if (seen.has(key)) continue;
    seen.add(key);
    effects.push({ text: parsed.content, color });
  }
  return { ok: true, effects };
}

function loadWarmup() {
  if (!existsSync(WARMUP_FILE)) return defaultWarmup();
  try {
    const raw = JSON.parse(readFileSync(WARMUP_FILE, 'utf8'));
    const effects = normalizeWarmupEffects(raw.effects);
    if (!effects.ok) throw new Error(effects.reason);
    const idleSeconds = Number(raw.idleSeconds);
    if (['enabled', 'ambient'].some(k => k in raw && typeof raw[k] !== 'boolean') ||
        !Number.isInteger(idleSeconds) || idleSeconds < WARMUP_IDLE_MIN || idleSeconds > WARMUP_IDLE_MAX) warnConfig('暖场');
    return {
      enabled: raw.enabled !== false,
      ambient: raw.ambient === true,
      idleSeconds: Number.isFinite(idleSeconds)
        ? Math.min(WARMUP_IDLE_MAX, Math.max(WARMUP_IDLE_MIN, Math.round(idleSeconds)))
        : WARMUP_IDLE_DEFAULT,
      effects: effects.effects,
    };
  } catch (error) {
    warnConfig('暖场');
    return defaultWarmup();
  }
}

function validDisplayValue(value, setting) {
  if (setting.kind === 'idle-copy') {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 2 && typeof value.text === 'string' && value.text.length <= setting.max &&
      ['left', 'center', 'right'].includes(value.align);
  }
  if (setting.kind === 'ids') {
    return Array.isArray(value) && value.length > 0 &&
      value.every((id) => typeof id === 'string' && setting.ids.has(id)) &&
      new Set(value).size === value.length;
  }
  if (setting.kind === 'id') {
    return typeof value === 'string' && setting.ids.has(value);
  }
  if (setting.kind === 'color') {
    return typeof value === 'string' && (value === 'auto' || /^#[0-9a-f]{6}$/i.test(value));
  }
  const { min, max, step } = setting;
  if (!Number.isFinite(value) || value < min || value > max) return false;
  const steps = (value - min) / step;
  if (Math.abs(steps - Math.round(steps)) > 1e-9) return false;
  return Number.isInteger(step) ? Number.isInteger(value) : true;
}

function loadDisplaySettings() {
  const saved = readConfig(DISPLAY_FILE, '画面');
  return Object.fromEntries(Object.entries(DISPLAY_SETTINGS).map(([name, setting]) => {
    const value = saved?.[name];
    if (value !== undefined && !validDisplayValue(value, setting)) warnConfig(setting.label);
    const fallback = Array.isArray(setting.defaultValue) ? [...setting.defaultValue] : setting.defaultValue;
    return [name, validDisplayValue(value, setting) ? (Array.isArray(value) ? [...value] : value) : fallback];
  }));
}

function saveConfig(file, config) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`);
  renameSync(temp, file);
  if (file !== festivalFile && file !== libraryFile) configRevision++;
}

function validSetting(key, value) {
  if (!Object.hasOwn(settings, key)) return false;
  if (!Object.hasOwn(limits, key)) return typeof value === 'boolean';
  const [min, max] = limits[key];
  return Number.isFinite(value) && value >= min && value <= max && (key === 'gap' || Number.isInteger(value));
}

function validPool(pool, ids) {
  return Array.isArray(pool) && pool.length <= ids.length &&
    pool.every(id => ids.includes(id)) && new Set(pool).size === pool.length;
}

function validWelcome(config) {
  return config && typeof config.enabled === 'boolean' && ['notice', 'ambient', 'show'].includes(config.mode) &&
    validPool(config.ambient, AMBIENT_STYLE_IDS) && validPool(config.show, SHOW_IDS) &&
    (!config.enabled || config.mode === 'notice' || config[config.mode].length > 0);
}

const operatorChecks = {
  city: value => CITIES.some(city => city.id === value),
  showNickname: value => typeof value === 'boolean',
  soundEnabled: value => typeof value === 'boolean',
  framing: value => ['phone', 'window'].includes(value),
  welcome: validWelcome,
};

function validAutoFireworks(value) {
  return value && typeof value === 'object' && Object.keys(value).length === 4 &&
    typeof value.enabled === 'boolean' && SHOW_MODES.has(value.mode) &&
    Number.isInteger(value.idleSeconds) && value.idleSeconds >= AUTO_FIREWORKS_IDLE_MIN &&
    value.idleSeconds <= AUTO_FIREWORKS_IDLE_MAX &&
    validPool(value.pool, SHOW_IDS) && value.pool.length > 0;
}

function restoreOperator() {
  const saved = readConfig(OPERATOR_FILE, '控制台');
  for (const [key, check] of Object.entries(operatorChecks)) {
    if (check(saved[key])) state[key] = saved[key];
    else if (key in saved) warnConfig(key);
  }
  if (saved.settings !== undefined && (!saved.settings || typeof saved.settings !== 'object' || Array.isArray(saved.settings))) {
    warnConfig('播放参数');
  } else {
    for (const [key, value] of Object.entries(saved.settings ?? {})) {
      if (validSetting(key, value)) settings[key] = value;
      else warnConfig('播放参数');
    }
  }
  if (validAutoFireworks(saved.autoFireworks)) state.autoFireworks = saved.autoFireworks;
  else if ('autoFireworks' in saved) warnConfig('随机大烟花');
  if (DANMAKU_MODES.includes(saved.mode)) savedMode = danmakuMode = saved.mode;
  else if ('mode' in saved) warnConfig('弹幕来源');
  fireworkIntent.configure(settings.jevSize, settings.jevWindow);
}

// Commit only explicitly selected preferences. Never serialize the playback state.
function saveOperator(patch) {
  const { city, showNickname, soundEnabled, framing, welcome, autoFireworks } = state;
  saveConfig(OPERATOR_FILE, { settings, city, showNickname, soundEnabled, framing, welcome, autoFireworks, mode: savedMode, ...patch });
}

// Loaded here rather than in the state literal: validation reuses parseDanmaku,
// whose regex constants are only initialized at this point in the module.
state.warmup = loadWarmup();
restoreOperator();

const ruleFile = resolve(DATA_DIR, 'interactions.json');
const tribute = [
  { id: 'single', name: '大型单爆' }, { id: 'double', name: '双爆花群' },
  { id: 'triple', name: '三重奏 · 黄金天幕' }, { id: 'gala', name: '独享盛典 · 凤凰与爱心' },
];
const catalog = { ambient: AMBIENT_STYLE_CATALOG, show: SHOWS, tribute };
const isNumericGiftId = value => /^\d+$/.test(value);
// Official regular gifts only. DyHub has its own IDs and supplies giftName.
const giftNames = new Map(Object.entries(JSON.parse(readFileSync(resolve(ROOT, 'shared', 'douyin-gifts.json'), 'utf8'))));
const priceRules = [
  [1, 9, 'single'], [10, 99, 'double'], [100, 499, 'triple'],
  [500, 999, 'phoenix'], [1000, null, 'gala'],
].map(([min, max, style]) => ({
  id: 'diamond-' + min, type: 'gift', match: 'price', unit: 'diamond', min, max,
  action: style === 'phoenix' ? 'show' : 'tribute', pool: [style], copies: 1, mode: 'full',
}));
const starterRules = [
  { id: 'follow', type: 'follow', enabled: false, pool: ['heart-deluxe'] },
  { id: 'ten-follows', type: 'follow', enabled: false, every: 10, pool: ['phoenix'] },
  ...priceRules,
  { id: 'likes', type: 'like', action: 'ambient', pool: AMBIENT_STYLE_IDS },
  { id: 'hundred', type: 'like', every: 100, pool: ['sphere-bloom'], cooldown: 10 },
  { id: 'butterfly', type: 'chat', words: ['蝴蝶'], action: 'ambient', pool: ['butterfly'] },
  { id: 'snow', type: 'chat', words: ['下雪啦'], action: 'ambient', pool: ['snow'] },
  { id: 'wand', type: 'gift', words: ['仙女棒'], action: 'tribute', pool: ['single'] },
  { id: 'donut', type: 'gift', words: ['甜甜圈'], action: 'tribute', pool: ['double'] },
  { id: 'energy', type: 'gift', words: ['能量电池'], pool: ['phoenix'] },
  { id: 'love', type: 'gift', words: ['爱的爆炸'], pool: ['heart-deluxe'] },
  { id: 'other', type: 'gift', match: 'fallback', action: 'tribute', pool: ['single'] },
].map(rule => ({ enabled: rule.type !== 'gift', action: 'show', mode: 'single', every: 1,
  cooldown: 0, match: 'equals', words: [], ...rule })).filter(rule => !rule.words.some(blocked));
const savedRules = readConfig(ruleFile, '互动规则');
let interactions = { visible: true, rules: [] };
// Upgrade old gift-only ambient effects without changing subscriptions or thresholds.
function upgradeGift(rule) {
  if (rule.type !== 'gift') return rule;
  const preset = priceRules.find(item => item.id === rule.id && item.unit === rule.unit &&
    item.min === rule.min && item.max === rule.max);
  if (preset && (rule.action === 'ambient' || (rule.pool.length === 1 &&
      rule.pool[0] === ({ 100: 'sphere-bloom', 500: 'phoenix', 1000: 'heart-deluxe' })[rule.min]))) {
    return { ...rule, ...preset };
  }
  if (rule.action !== 'ambient') return rule;
  const style = rule.id === 'donut' || rule.copies > 1 ? 'double' : 'single';
  return { ...rule, action: 'tribute', pool: [style], ...(rule.match === 'price' ? { copies: 1 } : {}) };
}
if (validateRules(savedRules, catalog, blocked)) interactions = { ...savedRules, rules: savedRules.rules.map(upgradeGift) };
else if (existsSync(ruleFile)) warnConfig('互动规则');
else interactions.rules = starterRules;

// Only validated upstream gifts reach this bounded, identity-free catalogue.
const library = new Map();
const libraryKey = row => JSON.stringify([row.source, row.id || row.name]);
const savedLibrary = readConfig(libraryFile, '礼物库').items;
if (Array.isArray(savedLibrary)) {
  for (const row of savedLibrary.slice(-500)) {
    if (row && ['official', 'dyhub'].includes(row.source) && typeof row.name === 'string' &&
        typeof row.id === 'string' && row.id.length <= 128 && row.name.length <= 128 &&
        Number.isSafeInteger(row.count) && row.count > 0 && (row.id || row.name) &&
        !blocked(row.id) && !blocked(row.name)) {
      const { id, name, source, count, price } = row;
      library.set(libraryKey(row), { id, name, source, count, price: Number.isFinite(price) && price > 0 ? price : undefined });
    }
  }
}
let libraryTimer, libraryError = false;
function flushLibrary() {
  clearTimeout(libraryTimer);
  libraryTimer = undefined;
  try {
    saveConfig(libraryFile, { items: [...library.values()] });
    libraryError = false;
  } catch {
    libraryError = true;
    libraryTimer = setTimeout(flushLibrary, 30000);
  }
}
function recordGift(event, amount) {
  const id = String(event.giftId || '').trim();
  const name = typeof event.name === 'string' ? event.name.trim() : '';
  if ((!id && !name) || id.length > 128 || name.length > 128 || blocked(name) || blocked(id)) return;
  const key = libraryKey({ source: event.source, id, name });
  const old = library.get(key);
  library.delete(key);
  library.set(key, { id, name: name || old?.name || '', source: event.source, price: event.price,
    count: (old?.count ?? 0) + amount });
  if (library.size > 500) library.delete(library.keys().next().value);
  libraryTimer ??= setTimeout(flushLibrary, 750);
}
let session = createSession(recordGift);
let lastInteraction = false;
let unavailable = new Set();
const shells = [];
let pulseGeneration = 0;
function clearPulses() {
  shells.length = 0;
  pulseGeneration++;
}
let pendingPulse;
let nextWelcomeAt = 0;
const eventTypes = () => ['like', 'gift', 'follow'].filter(type =>
  (type === 'gift' && interactions.collect) || (type === 'follow' && interactions.fanTrio) || interactions.rules.some(r => r.enabled &&
    (r.type === type || (type === 'follow' && r.audience && r.audience !== 'all'))));
function guideRules() {
  return interactions.rules.filter(r => r.enabled && !unavailable.has(r.type) &&
    r.match !== 'fallback' && r.match !== 'price' &&
    !(r.type === 'gift' && (r.words[0].length > 40 || isNumericGiftId(r.words[0])) && !giftNames.has(r.words[0])))
    .map(r => r.type === 'gift' && giftNames.has(r.words[0]) ? { ...r, words: [giftNames.get(r.words[0])] } : r);
}

function showGiftNote() {
  return !unavailable.has('gift') &&
    interactions.rules.some(r => r.type === 'gift' && r.enabled && (!r.audience || r.audience === 'all'));
}

function hints(rules = guideRules()) {
  if (!interactions.visible) return [];
  const messages = rules.map(r => describe(r, catalog, session.counts.get(r.id)));
  if (showGiftNote()) {
    messages.push('先发「赠言 生日快乐」，再在 60 秒内送出礼物');
  }
  return messages;
}

function guideOptions(rules = guideRules()) {
  const entries = [{ id: 'blessing', trigger: '发一句祝福', effect: '文字烟花（排队）' }];
  if (interactions.fanTrio && !unavailable.has('follow')) {
    entries.push({ id: 'fan-blessing', trigger: '已关注 · 发祝福', effect: '三爆烟花' });
  }
  entries.push(...rules.map(r => ({ id: 'rule:' + r.id, ...describeGuideRule(r, catalog) })));
  if (showGiftNote()) {
    entries.push({ id: 'gift-note', trigger: '发「赠言 生日快乐」，60 秒内送礼', effect: '烟花展示赠言' });
  }
  const selected = new Set(interactions.guideIds ?? ['blessing']);
  return entries.map(entry => ({ ...entry, selected: selected.has(entry.id) }));
}
function resetSession(failed = []) {
  unavailable = new Set(failed);
  lastInteraction = false;
  notes.clear();
  session = createSession(recordGift);
  clearPulses();
  nextWelcomeAt = 0;
  voice.clearWelcomes();
  state.shows = state.shows.filter(item => !['interaction', 'welcome'].includes(item.source) && !item.gift);
  broadcastState();
}
function flushPulse() {
  pendingPulse = undefined;
  const effects = shells.splice(0);
  if (state.paused || festival.reserved(0)) effects.length = 0;
  broadcast({ type: 'pulse', styles: effects.map(item => item.style), effectIds: effects.map(item => item.id), hints: hints() });
}
// A rehearsal has its own counts and cooldowns. It cannot call the live emitter.
const rehearsals = new Map();
const demoRules = [
  { id: 'demo-other', type: 'gift', match: 'fallback', action: 'tribute', pool: ['single'] },
  { id: 'demo-follow', type: 'follow', pool: ['heart-deluxe'] },
  ...priceRules,
  { id: 'spark', type: 'like', every: 1, action: 'ambient', pool: AMBIENT_STYLE_IDS },
  { id: 'milestone', type: 'like', every: 20, pool: ['sphere-bloom'] },
  { id: 'rose', type: 'gift', words: ['玫瑰'], every: 1, pool: ['heart-deluxe'] },
  { id: 'star', type: 'gift', words: ['星星'], every: 10, pool: ['phoenix'] },
  { id: 'tree', type: 'chat', words: ['圣诞快乐', '666'], every: 1, pool: ['tree'] },
].map(rule => ({ enabled: true, action: 'show', mode: 'full', every: 1, cooldown: 0, match: 'equals', words: [], ...rule }));

async function simulate(body) {
  const event = body.test;
  const key = body.run ?? 'legacy';
  if (typeof key !== 'string' || !/^[\w-]{1,64}$/.test(key) || !['like', 'gift', 'chat'].includes(event.type)) {
    return { ok: false, reason: '模拟请求无效' };
  }
  const demo = body.demo === true;
  const rules = demo ? demoRules : interactions.rules;
  const id = (demo ? 'demo:' : 'custom:') + key;
  const run = sessionFor(id);
  const sample = { type: event.type, count: event.count, text: event.text, name: event.name, giftId: event.giftId };
  const input = sample.type === 'chat' ? chatInteractionEvent(sample) : sample;
  if (!input) {
    return { ok: false, reason: '弹幕为空、过长或包含屏蔽词' };
  }
  const samples = [];
  const result = run.process(rules, input, (rule, id) => {
    if (samples.filter(item => item.action === rule.action).length >= (rule.action === 'ambient' ? 10 : 2)) {
      return '密集触发已合并';
    }
    const name = catalog[rule.action].find(item => item.id === id).name;
    samples.push({ action: rule.action, id, mode: rule.mode, name });
  });
  if (!result && event.type === 'chat') {
    previewIntent.configure(settings.jevSize, settings.jevWindow);
    const review = await reviewDanmaku(input.text, false, true);
    if (!review.ok) return review;
    const parsed = parseDanmaku(input.text, { loose: true, paginate: true });
    if (!parsed.ok) return parsed;
    const ai = settings.aiSegmentation ? await blessingSegmenter.segment(parsed.content) : null;
    const screens = ai ?? localBlessingScreens(parsed.content);
    samples.push({ action: 'blessing', user: sanitizeUser(event.user), text: parsed.content, screens,
      timing: planBlessings(settings, 1, [screens.length]), textDensity: state.textDensity, textFont: state.textFont,
      showNickname: state.showNickname });
  }
  const progress = rules.filter(r => r.enabled && r.every > 1)
    .map(r => describe(r, catalog, run.counts.get(r.id)));
  return { ...(result ?? { ok: true, message: samples.length ? 'AI 审核通过 · 仅预览' : '未命中规则' }), samples, progress };
}

function sessionFor(id) {
  const run = rehearsals.get(id) ?? createSession();
  rehearsals.delete(id);
  if (rehearsals.size >= 64) rehearsals.delete(rehearsals.keys().next().value);
  rehearsals.set(id, run);
  return run;
}

function playbackRules(demoRun) {
  if (demoRun === undefined) return { rules: interactions.rules, run: session };
  if (typeof demoRun !== 'string' || !/^[\w-]{1,64}$/.test(demoRun)) throw new Error('模拟请求无效');
  return { rules: demoRules, run: sessionFor('play:' + demoRun) };
}

const giftOwners = new WeakMap();
function queueGift(event, rule, id, amount) {
  const owner = event.user && event.user !== '0'
    ? (event.source === 'official' ? 'douyin' : event.source ?? 'simulation') + ':' + event.user : '';
  const key = owner && JSON.stringify([owner, event.giftId || event.name, event.group || '']);
  const existing = key && state.shows.find(item => giftOwners.get(item) === key);
  if (!existing && state.shows.filter(item => item.gift).length >= 30) return '礼物队列已满';
  const label = event.name === event.giftId && isNumericGiftId(event.giftId) ? '' : event.name;
  const name = sanitizeUser(label || '礼物');
  const user = sanitizeUser(event.nickname);
  const style = rule.action === 'show' ? 'special' : id;
  const request = existing || {
    id: randomUUID(), user: blocked(user) ? '匿名观众' : user, text: '谢谢你',
    source: 'gift', createdAt: Date.now(), index: 0,
    gift: { name: blocked(name) ? '礼物' : truncateGraphemes(name, 12), style, count: 0 },
    ...(style === 'special' ? { show: id, mode: rule.mode } : {}),
    ...(style === 'gala' ? { show: 'phoenix', mode: 'full' } : {}),
  };
  if (existing && !rule.minimum) {
    request.gift.style = style;
    if (style === 'special' || style === 'gala') {
      request.show = style === 'gala' ? 'phoenix' : id;
      request.mode = style === 'gala' ? 'full' : rule.mode;
    } else {
      delete request.show;
      delete request.mode;
    }
  }
  request.gift.count += amount;
  const slot = notes.get(owner);
  notes.delete(owner);
  if (slot && slot.expires > Date.now()) {
    slot.request = request;
    if (slot.text) request.text = slot.text;
  }
  if (event.note) request.text = event.note;
  if (!existing) {
    if (key) giftOwners.set(request, key);
    const pos = state.shows.findIndex(item => !item.gift && !item.immediate);
    state.shows.splice(pos < 0 ? state.shows.length : pos, 0, request);
  }
  const effect = request.gift.style === 'special' ? showEffect(request.show, request.mode)
    : tribute.find(item => item.id === request.gift.style).name;
  recordEffects([effectRecord(request.id, effect, event, `${request.gift.name} × ${request.gift.count}`)]);
  broadcastState();
}

function stagedShowTiming(id) {
  const show = FIREWORK_CATALOG.shows.find(item => item.id === id);
  const ascent = show?.burstTime ?? FIREWORK_CATALOG.timing.defaultAscent;
  return { ascent, seconds: show?.displaySeconds === undefined ? 6.85 : ascent + show.displaySeconds };
}

function welcomeViewer(event) {
  const { nickname } = event;
  const { enabled, mode, ambient, show } = state.welcome;
  const now = Date.now();
  if (!enabled || state.paused || festival.reserved() || now < nextWelcomeAt) return false;
  nextWelcomeAt = now + WELCOME_DURATION_MS;

  const name = typeof nickname === 'string' && nickname.trim() ? sanitizeUser(nickname) : '';
  const user = state.showNickname && name && !blocked(name) ? name : null;
  const style = mode === 'ambient' && !festival.reserved(9) ? ambient[Math.floor(Math.random() * ambient.length)] : undefined;
  const effectId = randomUUID();
  const styleId = style ? randomUUID() : undefined;
  const records = [effectRecord(effectId, '进房欢迎', event)];
  if (styleId) records.push(effectRecord(styleId, AMBIENT_STYLE_CATALOG.find(item => item.id === style).name, event));
  recordEffects(records);
  broadcast({ type: 'welcome', user, style, effectId, styleId, durationMs: WELCOME_DURATION_MS });

  if (mode === 'show' && !state.nowPlaying && !state.queue.length && !state.shows.length) {
    const selected = show[Math.floor(Math.random() * show.length)];
    if (!festival.reserved(stagedShowTiming(selected).seconds + 2)) {
      const { request } = enqueueShow({ show: selected, mode: 'single', source: 'welcome' }, event);
      // A welcome only makes sense while its banner is on screen.
      setTimeout(() => {
        const index = state.shows.findIndex(item => item.id === request.id);
        if (index < 0) return;
        state.shows.splice(index, 1);
        broadcastState();
      }, WELCOME_DURATION_MS).unref();
    }
  }
  return true;
}

function showTiming(request) {
  if (request.show) {
    const { ascent, seconds } = stagedShowTiming(request.show);
    const encore = request.gift?.style === 'gala' ? stagedShowTiming('heart-deluxe').seconds : 0;
    return { bursts: [ascent], seconds: seconds + encore };
  }
  const repeats = { single: 1, double: 2, triple: 3 }[request.gift.style];
  return planBlessings({ ...settings, scale: 3, smart: false, repeats, petals: repeats >= 2, finale: repeats === 3 }, 1);
}

function interact(event, { rules, run } = playbackRules()) {
  if (run === session && unavailable.has(event.type) && !event.simulated) return null;
  if (event.type === 'chat') {
    event = chatInteractionEvent(event);
    if (!event) return null;
  }
  const ambientRecords = [];
  const result = run.process(rules, event, (rule, id, amount) => {
    if (event.type === 'gift') return queueGift(event, rule, id, amount);
    if (state.paused || festival.reserved(9)) return '暂停或倒计时留场';
    if (rule.action === 'ambient') {
      if (shells.length >= (rule.type === 'like' ? LIKE_SHELL_LIMIT : 12)) return '密集触发已合并';
      const effect = AMBIENT_STYLE_CATALOG.find(item => item.id === id).name;
      const record = effectRecord(randomUUID(), effect, event, event.text || (event.type === 'like' ? `${amount} 赞` : ''));
      ambientRecords.push(record);
      shells.push({ style: id, id: record.id });
    } else {
      if (state.shows.filter(item => item.source === 'interaction').length >= 2) return '互动特效已满';
      const queued = enqueueShow({ show: id, mode: rule.mode, user: '观众互动', source: 'interaction' }, event);
      if (!queued.ok) return queued.reason;
    }
  });
  recordEffects(ambientRecords);
  if (result && !pendingPulse) pendingPulse = setTimeout(flushPulse, 100);
  return result;
}

function publicRequest(request) {
  if (!request) return null;
  const { id, user, text, createdAt, index, startedAt } = request;
  return {
    id, user, text, createdAt, index,
    ...(request.screens ? { screens: request.screens } : {}),
    ...(request.gift ? { gift: request.gift, source: request.source } : {}),
    ...(request.show ? { show: request.show, mode: request.mode, source: request.source } : {}),
    ...(request.automatic ? { automatic: true } : {}),
    ...(request.members ? { members: request.members.map(publicRequest) } : {}),
    ...(startedAt ? { startedAt, timing: request.timing, textDensity: request.textDensity, textFont: request.textFont } : {}),
    ...(request.restartPending ? { restartPending: true } : {}),
  };
}

// Keep the queue in arrival order. A fan trio gets its own round.
function queuePlan(waiting) {
  const index = state.queue.length - waiting;
  const members = state.queue.slice(index, index + batchSize());
  const screens = members.map(item => item.screens?.length ?? 1);
  const split = members.findIndex(item => item.trio);
  if (split === 0) return planBlessings({ ...settings, repeats: 3, smart: false, petals: true, finale: true }, 1, screens);
  return planBlessings(split > 0 ? { ...settings, size: split } : settings, waiting, screens);
}

function lastLaunchDelay() {
  if (!state.queue.length) return 0;
  let delay = 0;
  const gifts = state.shows.filter(item => item.gift);
  let alternate = lastInteraction;
  let waiting = state.queue.length;
  while (waiting > 0) {
    if (gifts.length && !alternate) delay += showTiming(gifts.shift()).seconds + settings.gap;
    alternate = false;
    const plan = queuePlan(waiting);
    waiting -= plan.bursts.length;
    if (!waiting) return delay + plan.bursts.at(-1) - plan.bursts[0];
    delay += plan.seconds + settings.gap;
  }
}

function statePayload() {
  const rules = guideRules();
  const options = guideOptions(rules);
  return {
    type: 'state', segmentation: blessingSegmenter.status,
    countdownPresets,
    configWarnings: [...configWarnings], configRevision, instanceId,
    festival: festival.snapshot(state.showNickname),
    storageError,
    ...(festival.scheduled() ? {
      serverNow: Date.now(),
      nextRoundSeconds: queuePlan(state.queue.length || 1).seconds,
    } : {}),
    ...state,
    autoFireworksReady,
    voice: voiceOptions,
    batchSize: Math.min(MAX_QUEUE, batchSize()),
    capacity: capacity(),
    fullShowSeconds: planBlessings(settings, Math.min(MAX_QUEUE, batchSize())).seconds,
    lastLaunchDelay: lastLaunchDelay(),
    nowPlaying: publicRequest(state.nowPlaying),
    queue: state.queue.map(publicRequest),
    shows: state.shows.map(publicRequest),
    interactions, demoRules, starterRules, giftOptions: [...giftNames.values()], pulseGeneration,
    hints: hints(rules), guideOptions: options,
    guide: interactions.visible ? options.filter(option => option.selected).map(({ trigger, effect }) => ({ trigger, effect })) : [],
    showCatalog: SHOWS, tributeCatalog: tribute,
    ambientStyleCatalog: AMBIENT_STYLE_CATALOG,
    sfxCatalog: SFX_CATALOG,
    fontCatalog: FONT_CATALOG,
    cities: CITIES,
  };
}

function broadcast(payload) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastState() {
  syncAutoFireworks();
  if (festival.scheduled()) persistFestival(true);
  broadcast(statePayload());
}

function addMessage(userValue, textValue, options) {
  const parsed = parseDanmaku(textValue, { ...options, paginate: true });
  if (!parsed.ok) return parsed;
  const queued = hasQueueSpace();
  if (!queued && !(options.audience && festival.collecting())) return { ok: false, reason: QUEUE_FULL };
  const request = {
    id: randomUUID(),
    user: sanitizeUser(userValue),
    trio: !!interactions.fanTrio && options.following === true,
    text: parsed.content,
    createdAt: Date.now(),
    index: 0,
  };
  if (options.audience) {
    festival.tick();
    const { actor, room, viewer } = effectRecord(request.id, '文字烟花', options.attribution);
    festival.record({ user: request.user, text: truncateGraphemes(request.text, MAX_TEXT).trim(),
      attribution: { actor, room, viewer } }, options.userId, options.receivedAt);
  }
  if (!queued) {
    castChanged = true;
    return { ok: true, collectedOnly: true };
  }
  request.screens = localBlessingScreens(request.text);
  state.queue.push(request);
  recordEffects([effectRecord(request.id, request.trio ? '粉丝三连文字烟花' : '文字烟花', options.attribution, request.text)]);
  const layout = settings.aiSegmentation && blessingSegmenter.segment(request.text);
  if (layout) {
    pendingLayouts.set(request, layout);
    void layout.then(screens => {
      if (pendingLayouts.get(request) !== layout) return;
      pendingLayouts.delete(request);
      if (!state.queue.includes(request)) return;
      if (screens) request.screens = screens;
      broadcastState();
    });
  }
  broadcastState();
  return { ok: true, request: publicRequest(request), ...(parsed.truncated ? { truncated: true } : {}) };
}

// Entry point for every staged show: the operator console and any later external
// trigger (gifts, commands) both land here.
function enqueueShow(body, attribution = { type: 'operator', nickname: '操作台' }) {
  const show = String(body.show || '');
  if (!SHOWS.some((item) => item.id === show)) return { ok: false, reason: '未知特效' };
  const mode = body.mode === undefined ? 'full' : String(body.mode);
  if (!SHOW_MODES.has(mode)) return { ok: false, reason: '未知形态' };
  if (state.shows.filter(item => !item.gift).length >= MAX_SHOWS) return { ok: false, reason: '特效队列已满，稍后再来' };
  const request = {
    id: randomUUID(),
    show,
    mode,
    user: sanitizeUser(body.user || '操作台'),
    source: String(body.source || 'operator').slice(0, 24),
    createdAt: Date.now(),
    index: 0,
  };
  if (body.when === 'now') {
    if (festival.reserved(Math.max(9, stagedShowTiming(show).seconds + 2))) {
      return { ok: false, reason: '倒计时演出已留场，请加入特效队列' };
    }
    // Playing now also lifts a pause, otherwise no display could claim the show.
    state.paused = false;
    skipShow();
    request.immediate = true;
    state.shows.unshift(request);
    broadcast({ type: 'show' });
  } else {
    state.shows.push(request);
  }
  recordEffects([effectRecord(request.id, showEffect(show, mode), attribution, attribution.text)]);
  broadcastState();
  return { ok: true, request: publicRequest(request) };
}

// A due warm-up never occupies a queue slot. A display can claim it only while the stage is still idle.
function syncAutoFireworks() {
  const { enabled, idleSeconds, pool } = state.autoFireworks;
  const now = Date.now();
  if (!enabled || state.paused || state.nowPlaying || state.queue.length || state.shows.length ||
      festival.reserved(stagedShowTiming(autoFireworkStyles.peek(pool)).seconds + 2)) {
    autoFireworksAt = null;
  } else {
    autoFireworksAt ??= now + idleSeconds * 1000;
  }
  const ready = autoFireworksAt !== null && now >= autoFireworksAt;
  const changed = ready !== autoFireworksReady;
  autoFireworksReady = ready;
  return changed;
}

function startStagedShow(request, timing) {
  if (!request.automatic) {
    lastInteraction = !!request.gift || request.source === 'interaction';
    request.index = ++state.playedCount;
  } else {
    recordEffects([effectRecord(request.id, showEffect(request.show, request.mode), { type: 'warmup' }, '随机大烟花')]);
  }
  state.nowPlaying = {
    ...request, startedAt: Date.now(), timing, textDensity: state.textDensity, textFont: state.textFont,
  };
  if (request.source !== 'welcome') announceShow();
  broadcastState();
  return state.nowPlaying;
}

function claimNext() {
  if (state.paused || festival.reserved()) return null;

  if (state.nowPlaying) {
    if (state.nowPlaying.restartPending) {
      if (festival.reserved(state.nowPlaying.timing.seconds + 2)) return null;
      // Start the clock when a display claims the round, even after a long pause.
      state.nowPlaying.startedAt = Math.max(Date.now(), state.nowPlaying.startedAt + 1);
      delete state.nowPlaying.restartPending;
      broadcastState();
      return { ...state.nowPlaying, resumed: true };
    }
    const age = Date.now() - (state.nowPlaying.startedAt || 0);
    if (age < Math.max(STALE_SHOW_MS, state.nowPlaying.timing.seconds * 1000 + 5000)) {
      return { ...state.nowPlaying, resumed: true, elapsed: age / 1000 };
    }
    state.nowPlaying = null;
    broadcastState();
  }

  const welcomeIndex = state.shows.findIndex(item => item.source === 'welcome');
  if (welcomeIndex >= 0 && (state.queue.length || state.shows.length > 1 ||
      Date.now() - state.shows[welcomeIndex].createdAt >= WELCOME_DURATION_MS)) {
    state.shows.splice(welcomeIndex, 1);
    broadcastState();
  }
  // Staged shows play alone and jump ahead of the danmaku queue.
  if (state.shows.length && !(state.queue.length && lastInteraction && (state.shows[0].gift || state.shows[0].source === 'interaction'))) {
    const timing = showTiming(state.shows[0]);
    if (festival.reserved(timing.seconds + 2)) return null;
    return startStagedShow(state.shows.shift(), timing);
  }

  if (!state.queue.length) {
    const changed = syncAutoFireworks();
    if (!autoFireworksReady) {
      if (changed) broadcast(statePayload());
      return null;
    }
    const show = autoFireworkStyles.take();
    return startStagedShow({
      id: randomUUID(), show, mode: state.autoFireworks.mode, automatic: true,
      user: '', createdAt: Date.now(), index: 0,
    }, stagedShowTiming(show));
  }
  const timing = queuePlan(state.queue.length);
  if (festival.reserved(timing.seconds + 2)) return null;
  // New arrivals must not keep extending the first viewer's wait for segmentation.
  if (Date.now() - state.queue[0].createdAt < SEGMENTATION_TIMEOUT_MS &&
      state.queue.slice(0, timing.bursts.length).some(item => pendingLayouts.has(item))) return null;
  lastInteraction = false;
  const members = state.queue.splice(0, timing.bursts.length);
  const request = members[0];

  const startedAt = Date.now();
  state.playedCount += 1;
  state.nowPlaying = {
    ...request,
    index: state.playedCount,
    members, startedAt, timing, textDensity: state.textDensity,
    textFont: state.textFont,
  };
  announceShow();
  broadcastState();
  return state.nowPlaying;
}

function completeShow(id, startedAt) {
  if (state.paused || !state.nowPlaying || state.nowPlaying.id !== id || state.nowPlaying.restartPending) return false;
  if (startedAt !== undefined && state.nowPlaying.startedAt !== startedAt) return false;
  state.nowPlaying = null;
  broadcastState();
  return true;
}

function skipShow() {
  if (!state.nowPlaying) return null;
  const id = state.nowPlaying.id;
  state.nowPlaying = null;
  broadcast({ type: 'skip', id });
  broadcastState();
  return id;
}

function applyControl(body) {
  const action = String(body.action || '');
  if (action === 'warmupEffects' || action === 'ambientStyles') {
    const current = action === 'warmupEffects' ? state.warmup.effects : state.ambientStyles;
    if (body.expected !== undefined && JSON.stringify(current) !== body.expected) {
      return { ok: false, conflict: true, reason: '其他窗口已修改列表，请核对最新内容后重试' };
    }
  }
  const warmup = { ...state.warmup };
  switch (action) {
    case 'settings': {
      if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings)) {
        return { ok: false, reason: '播放参数格式错误' };
      }
      // Older clients may still send cooldown alongside current playback settings.
      const { cooldown: _cooldown, ...updates } = body.settings ?? {};
      if (!Object.entries(updates).every(([key, value]) => validSetting(key, value))) {
        return { ok: false, reason: '播放参数超出范围' };
      }
      if (body.expected) {
        const conflicts = Object.keys(updates).filter(key =>
          settings[key] !== body.expected[key] && settings[key] !== updates[key]);
        if (conflicts.length) {
          return { ok: false, conflicts, reason: '其他窗口已修改相同设置，请核对最新值后重新编辑' };
        }
      }
      const next = { ...settings, ...updates };
      saveOperator({ settings: next });
      if (settings.aiSegmentation && !next.aiSegmentation) pendingLayouts = new WeakMap();
      Object.assign(settings, next);
      fireworkIntent.configure(settings.jevSize, settings.jevWindow);
      break;
    }
    case 'play':
      if (festival.reserved(queuePlan(state.queue.length || 1).seconds + 2)) return { ok: false, reason: '倒计时演出已留场' };
      if (state.nowPlaying || !state.queue.length) return { ok: false, reason: '只能在空闲时立即开播待播批次' };
      state.paused = false;
      broadcast({ type: 'play' });
      break;
    case 'pause':
      clearPulses();
      state.paused = true;
      voice.stop();
      state.shows = state.shows.filter(item => item.source !== 'welcome');
      if (state.nowPlaying?.source === 'welcome' || state.nowPlaying?.automatic) state.nowPlaying = null;
      else if (state.nowPlaying) state.nowPlaying.restartPending = true;
      break;
    case 'resume':
      state.paused = false;
      break;
    case 'skip':
      skipShow();
      return { ok: true };
    case 'clear':
      clearPulses();
      state.queue = [];
      state.shows = [];
      break;
    case 'remove': {
      const id = String(body.id || '');
      state.queue = state.queue.filter((item) => item.id !== id);
      state.shows = state.shows.filter((item) => item.id !== id);
      break;
    }
    case 'nickname':
    case 'sound': {
      if (typeof body.value !== 'boolean') return { ok: false, reason: '开关值无效' };
      const key = action === 'nickname' ? 'showNickname' : 'soundEnabled';
      saveOperator({ [key]: body.value });
      state[key] = body.value;
      if (action === 'sound' && !body.value) voice.stop();
      if (action === 'nickname' && !body.value) voice.clearWelcomes();
      break;
    }
    case 'framing':
      if (!operatorChecks.framing(body.value)) return { ok: false, reason: '未知直播画幅' };
      saveOperator({ framing: body.value });
      state.framing = body.value;
      break;
    case 'city': {
      const city = String(body.city || '');
      if (!CITIES.some((item) => item.id === city)) {
        return { ok: false, reason: '未知城市' };
      }
      saveOperator({ city });
      state.city = city;
      break;
    }
    case 'idleCopy':
    case 'textDensity':
    case 'skyBrightness':
    case 'skyTint':
    case 'skyGlowBrightness':
    case 'skyGlowTint':
    case 'mainBrightness':
    case 'ambientBrightness':
    case 'ambientCount':
    case 'ambientInterval':
    case 'ambientStyles':
    case 'sfx':
    case 'textFont': {
      const setting = DISPLAY_SETTINGS[action];
      if (!validDisplayValue(body.value, setting)) {
        return {
          ok: false,
          reason: setting.kind === 'idle-copy'
            ? `待播文案最多 ${setting.max} 字，请选择有效的对齐方式`
            : setting.kind === 'ids'
            ? `${setting.label}不可用，请至少保留一种`
            : setting.kind === 'id' || setting.kind === 'color'
              ? `${setting.label}不可用`
              : `${setting.label}超出滑动范围`,
        };
      }
      const value = Array.isArray(body.value) ? [...body.value] : body.value;
      const display = Object.fromEntries(Object.keys(DISPLAY_SETTINGS).map((key) => [key, state[key]]));
      display[action] = value;
      try {
        saveConfig(DISPLAY_FILE, display);
      } catch (error) {
        console.warn(`  直播画面设置保存失败：${error.message}`);
        return { ok: false, reason: `${setting.label}保存失败，请重试` };
      }
      state[action] = value;
      break;
    }
    case 'reset':
      state.playedCount = 0;
      break;
    case 'autoFireworks': {
      const config = body.value;
      if (!validAutoFireworks(config)) {
        return { ok: false, reason: `请选择至少一种烟花和有效的播放形态，空闲时间为 ${AUTO_FIREWORKS_IDLE_MIN}–${AUTO_FIREWORKS_IDLE_MAX} 秒` };
      }
      const current = JSON.stringify(state.autoFireworks);
      if (JSON.stringify(config) === current) return { ok: true };
      if (body.expected !== undefined && body.expected !== current) {
        return { ok: false, reason: '其他窗口已修改随机大烟花设置，请重新加载后再保存' };
      }
      saveOperator({ autoFireworks: config });
      state.autoFireworks = config;
      autoFireworksAt = null;
      break;
    }
    case 'warmup':
      if (typeof body.value !== 'boolean') return { ok: false, reason: '开关值无效' };
      warmup.enabled = body.value;
      break;
    case 'warmupAmbient':
      if (typeof body.value !== 'boolean') return { ok: false, reason: '请选择是否开启连续小烟花' };
      warmup.ambient = body.value;
      break;
    case 'warmupIdle': {
      const seconds = Number(body.value);
      if (!Number.isFinite(seconds) || seconds < WARMUP_IDLE_MIN || seconds > WARMUP_IDLE_MAX) {
        return { ok: false, reason: `空闲秒数需在 ${WARMUP_IDLE_MIN}-${WARMUP_IDLE_MAX} 之间` };
      }
      warmup.idleSeconds = Math.round(seconds);
      break;
    }
    case 'warmupEffects': {
      const result = normalizeWarmupEffects(body.effects);
      if (!result.ok) return result;
      warmup.effects = result.effects;
      break;
    }
    case 'welcome': {
      if (body.expected !== JSON.stringify(state.welcome)) {
        return { ok: false, conflict: true, reason: '其他窗口已修改进房欢迎，请核对最新设置后重试' };
      }
      if (!validWelcome(body.value)) return { ok: false, reason: '请选择有效的欢迎方式，并至少勾选一款要播放的烟花' };
      const { enabled, mode, ambient, show } = body.value;
      const welcome = { enabled, mode, ambient, show };
      saveOperator({ welcome });
      state.welcome = welcome;
      state.shows = state.shows.filter(item => item.source !== 'welcome');
      break;
    }
    default:
      return { ok: false, reason: '未知操作' };
  }
  if (['warmup', 'warmupAmbient', 'warmupIdle', 'warmupEffects'].includes(action)) {
    saveConfig(WARMUP_FILE, warmup);
    state.warmup = warmup;
  }
  broadcastState();
  return action === 'warmupEffects' ? { ok: true, effects: warmup.effects } : { ok: true };
}

function admitAudience({ user, text, userId, following }, receivedAt, room, source) {
  const actor = userId?.replace(/^(douyin|dyhub):/, '');
  return addMessage(user, text, { loose: true, audience: true, userId, following: session.status(actor, following), receivedAt,
    attribution: { type: 'chat', source, user: actor, nickname: user, room } });
}

const voice = createLiveVoice({
  blocked: BLOCKLIST,
  canPlay: () => state.soundEnabled && !state.paused,
  holdWelcome: () => festival.reserved(7),
});
let lastShowCue = 0;
let lastCountdownCue;

function announceShow() {
  const now = Date.now();
  if (!voiceOptions.show || now - lastShowCue < 45_000) return;
  lastShowCue = now;
  voice.announce(voiceOptions.show, now + 3500);
}

function saveVoice(next) {
  saveConfig(VOICE_FILE, next);
  if (voiceOptions.welcome && !next.welcome) voice.clearWelcomes();
  voiceOptions = next;
  broadcastState();
}

function warmVoice() {
  voice.warm([voiceOptions.opening, voiceOptions.show, voiceOptions.countdown]);
}

const douyin = createDouyinService({
  env: process.env,
  onComment: (comment, at, room) => admitAudience(comment, at, room, 'official'),
  onInteraction: event => interact(event.type === 'gift'
    ? { ...event, name: giftNames.get(event.giftId) ?? event.name } : event),
  eventTypes, onSession: resetSession,
  matchesCommand: matchesDanmaku,
});

const dyhub = createDyhubService({
  env: process.env,
  onComment: (comment, at, room) => admitAudience(comment, at, room, 'dyhub'),
  onInteraction: event => {
    if (event.type !== 'member') return interact(event);
    const shown = welcomeViewer(event);
    const queued = voiceOptions.welcome &&
      voice.enter(event.user === '0' ? '' : event.user, state.showNickname ? event.nickname : '');
    return shown || queued;
  },
  eventTypes: () => [...eventTypes(), ...(state.welcome.enabled || voiceOptions.welcome ? ['member'] : [])],
  onSession: resetSession,
  onRoomEnd: () => voice.clearWelcomes(),
  matchesCommand: matchesDanmaku,
});

function normalizeDanmakuMode(value) {
  const mode = String(value ?? '').trim().toLowerCase();
  return mode === 'dyhub' ? 'dyhub' : 'official';
}

function danmakuStatus() {
  return {
    mode: danmakuMode,
    official: douyin.status(),
    dyhub: dyhub.status(),
    intent: fireworkIntent.status(),
  };
}

function authorized(req, url) {
  if (!TOKEN) return true;
  const header = req.headers['x-live-token'];
  return header === TOKEN || url.searchParams.get('token') === TOKEN;
}

function respondJson(res, status, data) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

const receiptId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?::(?:0|[1-9]\d?))?$/;
let automaticScreen, automaticScreenUntil = 0;

function recordPlayback(display, receipts) {
  const now = Date.now();
  const automatic = display === automaticScreen || now >= automaticScreenUntil;
  const records = [], played = [];
  const scheduled = festival.snapshot(false);
  for (const { id, kind, style } of receipts) {
    if (kind === 'ambient' || kind === 'warmup') {
      if (!automatic) continue;
      const label = kind === 'ambient' ? AMBIENT_STYLE_CATALOG.find(item => item.id === style)?.name : '暖场文字烟花';
      if (!label) continue;
      const detail = kind === 'warmup' ? state.warmup.effects.find(item => item.text === style)?.text : '';
      records.push({ ...effectRecord(id, label, { type: 'warmup' }, detail), played: now });
    } else {
      if (id === scheduled?.id && now >= scheduled.start) {
        records.push({ ...effectRecord(id, '倒计时演出', { type: 'countdown' }, scheduled.title), played: now });
      }
      if (scheduled?.locked && now >= scheduled.zero + 8500 && id.startsWith(scheduled.id + ':')) {
        const index = Number(id.split(':')[1]);
        const people = festival.lockedPeople();
        const person = people[index];
        if (person) {
          const effect = index < Math.ceil(people.length / 2) ? '合燃文字烟花' : '合燃小烟花';
          records.push({ ...effectRecord(id, effect, { type: 'countdown', nickname: person.user }, person.text),
            ...person.attribution, played: now });
        }
      }
      played.push(id);
    }
  }
  const stored = useAnalytics(db => { db.write(records, played); return true; });
  if (stored && records.some(row => row.source === 'warmup')) {
    automaticScreen = display;
    automaticScreenUntil = now + 12000;
  }
  return stored;
}

async function readRawBody(req, limit) {
  return (await readBytes(req, limit)).toString('utf8');
}

function readBytes(req, limit) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(new Error('body-too-large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function readJson(req, limit = 8192) {
  return new Promise((resolvePromise, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error('body-too-large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolvePromise(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}

function respondIntegrationError(res, error) {
  if (error instanceof DouyinError || error instanceof DyhubError) {
    respondJson(res, error.status || 502, { ok: false, reason: error.message });
    return;
  }
  console.error('[danmaku] 未预期的错误', error);
  respondJson(res, 500, { ok: false, reason: '弹幕接入发生内部错误' });
}

async function handleVoice(req, res, url) {
  const action = url.pathname.slice('/api/live/voice'.length);
  const ok = fields => respondJson(res, 200, { ok: true, ...fields });
  const fail = (status, reason) => respondJson(res, status, { ok: false, reason });
  const sendAudio = ({ bytes, type }) => res.writeHead(200, {
    'content-type': type, 'content-length': bytes.length, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }).end(bytes);
  if (req.method === 'GET') {
    if (!action) return ok({ ...voice.status(), options: voiceOptions });
    const asset = voiceOptions.background;
    if (action !== '/background' || !asset || asset.id !== url.searchParams.get('id')) {
      return fail(404, '背景音不存在');
    }
    const path = backgroundFile(asset.id);
    const file = await stat(path).catch(() => null);
    if (!file || asset !== voiceOptions.background) return fail(404, '背景音已更换或移除');
    const stream = createReadStream(path);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    res.writeHead(200, { 'content-type': asset.type, 'content-length': file.size,
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    return stream.pipe(res);
  }
  if (req.method !== 'POST') return fail(405, '请求方式错误');
  try {
    if (action === '/background' || action === '/recording') {
      const bytes = await readBytes(req, action === '/background' ? 20 * 1024 * 1024 : 4 * 1024 * 1024);
      const type = audioType(bytes);
      if (!type) return fail(400, '请选择 MP3 或 WAV 音频');
      if (action === '/recording') {
        voice.enqueue({ bytes, type });
        return ok();
      }
      const previous = voiceOptions.background;
      const name = String(url.searchParams.get('name') || '背景音').slice(0, 100);
      const asset = { id: randomUUID(), name, type };
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(backgroundFile(asset.id), bytes, { flag: 'wx' });
      try {
        saveVoice({ ...voiceOptions, background: asset });
      } catch (error) {
        rmSync(backgroundFile(asset.id), { force: true });
        throw error;
      }
      if (previous) removeBackground(previous);
      return ok({ options: voiceOptions });
    }
    const body = await readJson(req);
    switch (action) {
      case '/settings':
        saveVoice({ ...voiceOptions, ...voiceSettings(body) });
        warmVoice();
        return ok({ options: voiceOptions });
      case '/remove-background': {
        const previous = voiceOptions.background;
        saveVoice({ ...voiceOptions, background: null });
        if (previous) removeBackground(previous);
        return ok({ options: voiceOptions });
      }
      case '/poll':
        if (!voiceClient(body?.client)) return fail(400, '播放端标识无效');
        return ok(voice.poll(body.client, body.receipt));
      case '/playback': {
        if (!voiceClient(body?.client) || !voiceId(body.id)) return fail(400, '播报标识无效');
        const clip = await voice.playback(body.client, body.id).catch(() => null);
        return clip ? sendAudio(clip) : fail(409, '播报已取消或音频不可用');
      }
      case '/speak': {
        const fixed = body?.opening === true;
        const line = fixed ? voiceOptions.opening : voiceText(body?.text);
        if (!line) return fail(400, '请先填写要播报的台词');
        voice.enqueue({ text: line, fixed });
        return ok();
      }
      case '/preview': {
        const line = voiceText(body?.text);
        if (!line) return fail(400, '请先填写要试听的台词');
        if (!voice.configured) return fail(503, '语音合成尚未配置');
        const bytes = await voice.preview(line).catch(() => null);
        return bytes ? sendAudio({ bytes, type: 'audio/mpeg' }) : fail(502, '语音合成失败，请检查火山引擎配置和用量');
      }
      case '/simulate':
        if (!voice.configured) return fail(503, '请先配置语音合成');
        if (!state.soundEnabled || state.paused) return fail(409, '请先开启直播声音并恢复播放');
        if (!Array.isArray(body?.names) || body.names.length < 1 || body.names.length > 20 ||
            body.names.some(name => typeof name !== 'string' || !name.trim() || name.length > 40)) {
          return fail(400, '请填写 1–20 个测试昵称，每个最多 40 字');
        }
        return ok({ accepted: body.names.filter(name => voice.enter('simulation:' + name, name)).length });
      default:
        return fail(404, '未知语音操作');
    }
  } catch (error) {
    if (error.message === 'body-too-large') return fail(413, '音频文件过大');
    if (error.code) return fail(500, '无法保存直播声音，请检查磁盘空间和写入权限');
    return fail(400, error.message === 'bad-json' ? '请求内容无法解析' : error.message);
  }
}

function removeBackground(asset) {
  try { rmSync(backgroundFile(asset.id), { force: true }); }
  catch (error) { console.warn('[直播声音] 无法移除旧的背景音', error.code); }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Method Not Allowed');
    return;
  }

  if (!existsSync(DIST)) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('dist/ 不存在，请先运行 npm run build。');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }

  const relative = pathname === '/' ? '/index.html' : pathname;
  let filePath = resolve(DIST, `.${relative}`);
  if (filePath !== DIST && !filePath.startsWith(`${DIST}${sep}`)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    let info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = resolve(filePath, 'index.html');
      info = await stat(filePath);
    }
    if (!info.isFile()) throw new Error('not-file');
    res.writeHead(200, {
      'content-type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'content-length': info.size,
      'cache-control': filePath.endsWith('.html') ? 'no-cache' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (!['/api/live/analytics', '/api/live/playback'].includes(pathname)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-live-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  if (pathname === DOUYIN_CALLBACK_PATH && req.method === 'POST') {
    let rawBody;
    try {
      rawBody = await readRawBody(req, CALLBACK_MAX_BYTES);
    } catch {
      respondJson(res, 400, { ok: false, reason: 'invalid-body' });
      return;
    }
    if (danmakuMode !== 'official') {
      respondJson(res, 200, { ok: true, accepted: 0, duplicates: 0, ignored: 0, rejected: 0, inactiveMode: true });
      return;
    }
    const result = await douyin.handleCallback({ headers: req.headers, rawBody });
    if (result.body?.accepted > 0) {
      const { accepted, ignored = 0, duplicates = 0, rejected = 0 } = result.body;
      console.log(`[douyin] 弹幕入队 ${accepted} 条（忽略 ${ignored}，重复 ${duplicates}，未入队 ${rejected}）`);
    }
    respondJson(res, result.status, result.body);
    return;
  }

  if (pathname === DYHUB_CALLBACK_PATH && req.method === 'POST') {
    let rawBody;
    try {
      rawBody = await readRawBody(req, CALLBACK_MAX_BYTES);
    } catch {
      respondJson(res, 400, { ok: false, reason: 'invalid-body' });
      return;
    }
    if (danmakuMode !== 'dyhub') {
      respondJson(res, 200, { ok: true, accepted: 0, duplicates: 0, ignored: 0, rejected: 0, inactiveMode: true });
      return;
    }
    const result = await dyhub.handleCallback({ headers: req.headers, rawBody });
    if (result.body?.accepted > 0) {
      const { accepted, ignored = 0, duplicates = 0, rejected = 0 } = result.body;
      console.log(`[dyhub] 弹幕入队 ${accepted} 条（忽略 ${ignored}，重复 ${duplicates}，未入队 ${rejected}）`);
    }
    respondJson(res, result.status, result.body);
    return;
  }

  if (!authorized(req, url)) {
    respondJson(res, 401, { ok: false, reason: 'unauthorized' });
    return;
  }
  if (pathname === '/api/live/voice' || pathname.startsWith('/api/live/voice/')) {
    return handleVoice(req, res, url);
  }

  if (pathname === '/api/live/analytics' && req.method === 'GET') {
    const filters = reportFilters(url.searchParams);
    if (!filters) return respondJson(res, 400, { ok: false, reason: '请检查筛选条件，时间范围最长为 31 天' });
    const report = useAnalytics(db => db.report(filters));
    if (!report) return respondJson(res, 503, { ok: false, reason: '直播记录库暂时不可用，请稍后刷新' });
    return respondJson(res, 200, { ok: true, ...report, recordingErrorAt: analyticsError ?? null });
  }

  if (pathname === '/api/live/playback' && req.method === 'POST') {
    const { display, receipts } = await readJson(req, 48 * 1024) ?? {};
    if (typeof display !== 'string' || !receiptId.test(display) || !Array.isArray(receipts) || receipts.length > 200 ||
        !receipts.every(row => typeof row?.id === 'string' && receiptId.test(row.id) &&
          (row.kind === undefined || (['warmup', 'ambient'].includes(row.kind) && typeof row.style === 'string' && row.style.length <= 100)))) {
      return respondJson(res, 400, { ok: false, reason: '播放回执无效' });
    }
    const stored = recordPlayback(display, receipts);
    return respondJson(res, stored ? 200 : 503, { ok: Boolean(stored) });
  }

  if (pathname === '/api/live/gifts' && req.method === 'GET') {
    return respondJson(res, 200, { error: libraryError, items: [...library.values()].reverse() });
  }

  // Separate endpoint: preview requests cannot be promoted by a mode flag.
  if (pathname === '/api/live/trigger' && req.method === 'POST') {
    try {
      const { type, count, name, demoRun, price, unit, following, actor, nickname, note } = await readJson(req);
      if (!['like', 'gift', 'follow'].includes(type) ||
          (price != null && (!Number.isSafeInteger(price) || price < 1 || !['fen','diamond'].includes(unit))) ||
          (type === 'follow' && (count !== 1 || typeof actor !== 'string' || !actor.trim() || actor.length > 64)) ||
          !Number.isSafeInteger(count) || count < 1 || count > 1000000 ||
          (type === 'gift' && (typeof name !== 'string' || !name.trim() || name.length > 128))) {
        return respondJson(res, 400, { ok: false, reason: '请检查互动类型、数量或礼物' });
      }
      const event = { type, count, simulated: true, name: giftNames.get(name) ?? name, giftId: name, price, unit,
        user: type === 'follow' ? 'sim:' + actor.trim() : undefined, following: type === 'follow' ? true : following,
        nickname: type === 'follow' ? actor : nickname };
      let noteWarning = '';
      if (type === 'gift') {
        event.nickname = sanitizeUser(nickname);
        event.user = JSON.stringify([demoRun, event.nickname, price, unit]);
        if (typeof note === 'string' && note.trim()) {
          const review = await reviewDanmaku(note, false, true);
          if (review.ok) event.note = parseDanmaku(note, { loose: true }).content;
          else noteWarning = ' · 赠言未展示：' + review.reason;
        }
      }
      const playback = playbackRules(demoRun);
      const repeated = type === 'follow' && playback.run.status(event.user) === true;
      const result = interact(event, playback);
      if (result && type === 'gift') {
        result.message = (result.fired ? '已排入礼物演出' : result.message) + noteWarning;
      }
      const message = repeated ? '本场已关注，不重复计数' : '未命中可用规则';
      return respondJson(res, 200, { ...(result ?? { ok: true, message }),
        progress: playback.rules.filter(r => r.enabled && r.every > 1)
          .map(r => describe(r, catalog, playback.run.counts.get(r.id))) });
    } catch {
      return respondJson(res, 400, { ok: false, reason: '互动请求无效' });
    }
  }

  if (pathname === '/api/live/interactions' && req.method === 'POST') {
    try {
      const body = await readJson(req, 128 * 1024);
      if (body.test) {
        return respondJson(res, 200, await simulate(body));
      }
      const next = body.config;
      if (!validateRules(next, catalog, blocked) || next.rules.some(r => r.type === 'gift' && r.action === 'ambient')) {
        return respondJson(res, 400, { ok: false, reason: '请检查规则和烟花选择，同一受众的单价区间不能重叠' });
      }
      if (body.expected !== JSON.stringify(interactions)) {
        return respondJson(res, 409, { ok: false, reason: '其他窗口已修改规则，请刷新后重试' });
      }
      if (next.guideIds) {
        next.guideIds = next.guideIds.filter(id => !id.startsWith('rule:') || next.rules.some(rule => 'rule:' + rule.id === id));
      }
      try { saveConfig(ruleFile, next); }
      catch { return respondJson(res, 500, { ok: false, reason: '保存失败，请检查磁盘后重试' }); }
      for (const old of interactions.rules) {
        if (next.rules.some(r => JSON.stringify(r) === JSON.stringify(old))) continue;
        session.counts.delete(old.id);
        session.last.delete(old.id);
        session.bags.delete(old.id);
      }
      if (JSON.stringify(next.rules) !== JSON.stringify(interactions.rules)) rehearsals.clear();
      interactions = next;
      broadcastState();
      return respondJson(res, 200, { ok: true, config: interactions });
    } catch {
      return respondJson(res, 400, { ok: false, reason: '规则格式无效' });
    }
  }

  if (pathname === '/api/live/danmaku/status' && req.method === 'GET') {
    respondJson(res, 200, { ok: true, ...danmakuStatus() });
    return;
  }

  if (pathname === '/api/live/danmaku/mode' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const nextMode = String(body.mode || '').trim().toLowerCase();
      if (!DANMAKU_MODES.includes(nextMode)) {
        respondJson(res, 400, { ok: false, reason: '未知弹幕来源' });
        return;
      }
      if (switchingMode) return respondJson(res, 409, { ok: false, reason: '来源切换中，请稍后重试' });
      if (nextMode !== danmakuMode) {
        switchingMode = true;
        try {
          if (danmakuMode === 'official' && nextMode === 'dyhub') {
            const task = douyin.status().task;
            if (['running', 'pending', 'starting'].includes(task.status)) {
              try {
                await douyin.stopTask();
              } catch (error) {
                throw new DouyinError(`切换来源前停止官方任务失败：${error?.message || error}`, 502);
              }
            }
          } else if (danmakuMode === 'dyhub' && nextMode === 'official') {
            await dyhub.restoreTask();
            const task = dyhub.status().task;
            if (task.webhookId && ['running', 'starting', 'stopping', 'error'].includes(task.status)) {
              try {
                await dyhub.stopTask();
              } catch (error) {
                throw new DyhubError(`切换来源前移除 DyHub Webhook 失败：${error?.message || error}`, 502);
              }
            }
          }
          try {
            saveOperator({ mode: nextMode });
          } catch {
            return respondJson(res, 500, { ok: false, reason: '来源未保存，请检查磁盘及原采集任务状态' });
          }
          savedMode = danmakuMode = nextMode;
          if (nextMode === 'dyhub') void dyhub.restoreTask();
          resetSession();
          broadcastState();
          console.log(`[danmaku] 弹幕来源已切换为 ${nextMode === 'dyhub' ? 'DyHub 中台' : '抖音开放平台官方'}`);
        } finally {
          switchingMode = false;
        }
      }
      respondJson(res, 200, { ok: true, ...danmakuStatus() });
    } catch (error) {
      respondIntegrationError(res, error);
    }
    return;
  }

  if (pathname === '/api/live/douyin/status' && req.method === 'GET') {
    respondJson(res, 200, { ok: true, ...douyin.status() });
    return;
  }

  if (pathname === '/api/live/douyin/task' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const action = String(body.action || '');
      if (action !== 'stop' && danmakuMode !== 'official') {
        respondJson(res, 409, { ok: false, reason: '当前弹幕来源不是官方开放平台，请先在弹幕接入中切换来源' });
        return;
      }
      if (action === 'start') {
        await douyin.startTask(body.roomId);
      } else if (action === 'stop') {
        await douyin.stopTask(body.roomId);
      } else if (action === 'refresh') {
        await douyin.refreshTask(body.roomId);
      } else {
        respondJson(res, 400, { ok: false, reason: '未知操作' });
        return;
      }
      respondJson(res, 200, { ok: true, ...douyin.status() });
    } catch (error) {
      respondIntegrationError(res, error);
    }
    return;
  }

  if (pathname === '/api/live/douyin/launch' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      if (danmakuMode !== 'official') {
        respondJson(res, 409, { ok: false, reason: '当前弹幕来源不是官方开放平台，请先在弹幕接入中切换来源' });
        return;
      }
      const launched = await douyin.launch(body.token);
      respondJson(res, 200, { ok: true, ...launched, status: douyin.status() });
    } catch (error) {
      respondIntegrationError(res, error);
    }
    return;
  }

  if (pathname === '/api/live/dyhub/status' && req.method === 'GET') {
    respondJson(res, 200, { ok: true, ...dyhub.status() });
    return;
  }

  if (pathname === '/api/live/dyhub/task' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const action = String(body.action || '');
      if (action !== 'stop' && danmakuMode !== 'dyhub') {
        respondJson(res, 409, { ok: false, reason: '当前弹幕来源不是 DyHub 中台，请先在弹幕接入中切换来源' });
        return;
      }
      if (action === 'start') {
        await dyhub.startTask(body.roomId);
      } else if (action === 'stop') {
        await dyhub.stopTask();
      } else if (action === 'refresh') {
        await dyhub.refreshTask(body.roomId);
      } else {
        respondJson(res, 400, { ok: false, reason: '未知操作' });
        return;
      }
      respondJson(res, 200, { ok: true, ...dyhub.status() });
    } catch (error) {
      respondIntegrationError(res, error);
    }
    return;
  }

  if (['/api/live/countdown', '/api/live/new-year'].includes(pathname) && req.method === 'POST') {
    try {
      const body = await readJson(req);
      if (body.preview) {
        return respondJson(res, 200, { ok: true, festival: program(body, Date.now(), true) });
      }
      const current = state.nowPlaying;
      const remaining = current && !current.restartPending
        ? current.startedAt + current.timing.seconds * 1000 + 2000 - Date.now() : 0;
      festival.configure(body, remaining);
      if (body.cancel) voice.clearCue();
      broadcastState();
      respondJson(res, 200, { ok: true });
    } catch (error) {
      respondJson(res, 400, { ok: false, reason: error.code ? '无法保存预约' : error.message });
    }
    return;
  }

  if (pathname === '/api/live/screen' && req.method === 'POST') {
    const { audio, ready, width, height } = await readJson(req);
    screen = { at: Date.now(), audio: audio === true, ready: ready === true };
    if (Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0) {
      Object.assign(screen, { width, height });
    }
    return respondJson(res, 200, { ok: true });
  }

  if (pathname === '/api/live/health' && req.method === 'GET') {
    respondJson(res, 200, { ok: true, now: Date.now(), screen: screen && Date.now() - screen.at < 12000 ? screen : null });
    return;
  }

  if (pathname === '/api/live/state' && req.method === 'GET') {
    respondJson(res, 200, statePayload());
    return;
  }

  if (pathname === '/api/live/events' && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(`data: ${JSON.stringify(statePayload())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (pathname === '/api/live/preview' && req.method === 'GET') {
    respondJson(res, 200, {
      id: 'preview', user: '预览', text: '平安喜乐', index: 1, createdAt: Date.now(),
      timing: planBlessings(settings, 1),
    });
    return;
  }

  if (['/api/live/messages', '/api/live/manual'].includes(pathname) && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const manual = pathname === '/api/live/manual';
      if (!manual) {
        const hit = interact({ type: 'chat', text: body.text, following: body.following, source: 'simulation', nickname: body.user }, playbackRules(body.demoRun));
        if (hit) return respondJson(res, 200, hit);
        const review = await reviewDanmaku(body.text);
        if (!review.ok) return respondJson(res, 200, review);
      }
      // Queue capacity can change while AI is running. Only addMessage confirms admission.
      const attribution = manual ? { type: 'operator', nickname: '操作台' }
        : { type: 'chat', simulated: true, nickname: body.user };
      const result = addMessage(body.user, body.text, { direct: manual, loose: !manual, following: manual ? undefined : body.following, attribution });
      respondJson(res, 200, result);
    } catch {
      respondJson(res, 400, { ok: false, reason: '请求内容无法解析' });
    }
    return;
  }

  if (pathname === '/api/live/show' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      respondJson(res, 200, enqueueShow(body));
    } catch {
      respondJson(res, 400, { ok: false, reason: '请求内容无法解析' });
    }
    return;
  }

  if (pathname === '/api/live/next' && req.method === 'POST') {
    const request = claimNext();
    if (!request) {
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
      return;
    }
    respondJson(res, 200, { ...publicRequest(request), resumed: request.resumed, elapsed: request.elapsed });
    return;
  }

  if (pathname === '/api/live/done' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const id = String(body.id || '');
      respondJson(res, 200, { ok: completeShow(id, body.startedAt) });
    } catch {
      respondJson(res, 400, { ok: false, reason: '请求内容无法解析' });
    }
    return;
  }

  if (pathname === '/api/live/control' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      try {
        respondJson(res, 200, applyControl(body));
      } catch (error) {
        console.warn('控制台设置保存失败', error.code);
        respondJson(res, 500, { ok: false, reason: '设置未保存，请检查磁盘空间和写入权限后重试' });
      }
    } catch {
      respondJson(res, 400, { ok: false, reason: '请求内容无法解析' });
    }
    return;
  }

  respondJson(res, 404, { ok: false, reason: 'not-found' });
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  })().catch((error) => {
    console.error(error);
    if (!res.headersSent) {
      respondJson(res, 500, { ok: false, reason: 'server-error' });
    } else {
      res.end();
    }
  });
});

let festivalActive = false;
// Send provisional lists at most twice a second, then freeze the cast once.
setInterval(() => {
  const changed = festival.tick();
  persistFestival();
  const active = festival.reserved();
  if (active && voiceOptions.countdown) {
    const event = festival.snapshot(false);
    if (event.id !== lastCountdownCue && Date.now() < event.start + 4500) {
      lastCountdownCue = event.id;
      voice.announce(voiceOptions.countdown, event.start + 4500, { interrupt: true });
    }
  }
  const autoChanged = syncAutoFireworks();
  if (changed || active !== festivalActive || castChanged || autoChanged) broadcast(statePayload());
  castChanged = false;
  festivalActive = active;
}, 500).unref();

setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 20_000).unref();

server.listen(PORT, HOST, () => {
  if (danmakuMode === 'dyhub') void dyhub.restoreTask();
  warmVoice();
  const base = `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`;
  console.log('');
  console.log('  花火实验室 · 直播服务');
  console.log(`  直播画面  ${base}/live.html`);
  console.log(`  操作台    ${base}/operator.html`);
  console.log(`  OBS 浏览器源使用上面的直播画面地址，建议 1920×1080。`);
  console.log(
    `  弹幕来源  ${danmakuMode === 'dyhub' ? 'DyHub 中台 Webhook' : '抖音开放平台官方回调'}（可在 .env 的 LIVE_DANMAKU_MODE 或操作台切换）`,
  );
  console.log(
    state.warmup.enabled
      ? `  无人暖场  已开启，队列空闲 ${state.warmup.idleSeconds} 秒后开始，${state.warmup.effects.length} 个效果（可在操作台调整）`
      : '  无人暖场  已关闭（可在操作台开启）',
  );
  if (TOKEN) {
    console.log(`  已启用访问令牌：请在地址后追加 ?token=...`);
  } else {
    console.log(`  当前仅监听本机；如需局域网接入，设置 LIVE_HOST=0.0.0.0 并配置 LIVE_TOKEN。`);
  }
  const douyinStatus = douyin.status();
  if (douyinStatus.configured) {
    console.log(`  抖音弹幕  官方凭证已配置，回调路径 ${DOUYIN_CALLBACK_PATH}`);
    if (douyinStatus.callbackUrl) {
      console.log(`  回调地址  ${douyinStatus.callbackUrl}`);
    } else {
      console.log(`  提示：设置 LIVE_PUBLIC_URL 后可得到完整回调地址。`);
    }
  } else {
    console.log(`  抖音弹幕  未配置（在 .env 中补齐 ${douyinStatus.missing.join('、')} 后重启即可启用官方回调）。`);
  }
  const dyhubStatus = dyhub.status();
  if (dyhubStatus.configured) {
    console.log(`  DyHub     ${dyhubStatus.dyhubUrl}，回调路径 ${DYHUB_CALLBACK_PATH}`);
    console.log(`  DyHub 回调  ${dyhubStatus.callbackUrl}`);
  } else {
    console.log(`  DyHub     未配置（在 .env 中补齐 ${dyhubStatus.missing.join('、')} 后重启即可启用快速验证模式）。`);
  }
  const intentStatus = fireworkIntent.status();
  if (intentStatus.configured) {
    console.log(
      `  Jev 意图  已配置（模型 ${intentStatus.model}，阈值 ${intentStatus.threshold}，接口 ${intentStatus.apiUrl}），支持自然语言祝福。`,
    );
  } else {
    console.log(
      `  Jev 意图  未配置（在 .env 中补齐 ${intentStatus.missing.join('、')} 后重启即可识别自然语言祝福；当前暂停观众弹幕入队）。`,
    );
  }
  console.log('');
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) {
    process.exit(0);
    return;
  }
  shuttingDown = true;
  if (libraryTimer) flushLibrary();
  persistFestival();
  console.log('\n  正在关闭直播服务…');
  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // ignore already-closed streams
    }
  }
  sseClients.clear();
  analytics?.close();
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
