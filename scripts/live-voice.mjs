import { randomUUID } from 'node:crypto';

export const voiceDefaults = {
  welcome: false,
  voiceVolume: 100,
  backgroundVolume: 20,
  effectsVolume: 100,
  opening: '',
  show: '',
  countdown: '',
  background: null,
};

export function voiceText(value) {
  if (typeof value !== 'string' || value.length > 120) throw new Error('台词最多 120 字');
  return value.trim();
}

export function voiceSettings(input) {
  const { welcome, voiceVolume, backgroundVolume, effectsVolume, opening, show, countdown } = input ?? {};
  if (typeof welcome !== 'boolean' || ![voiceVolume, backgroundVolume, effectsVolume].every(
    value => Number.isInteger(value) && value >= 0 && value <= 100,
  )) throw new Error('请检查欢迎开关和音量');
  return { welcome, voiceVolume, backgroundVolume, effectsVolume,
    opening: voiceText(opening), show: voiceText(show), countdown: voiceText(countdown) };
}

export function audioType(bytes) {
  if (bytes.length < 12) return '';
  const riff = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
  if (riff) return 'audio/wav';
  return bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ? 'audio/mpeg' : '';
}

const WELCOME_LIFETIME = 25_000;
const LEASE = 4500;
const MAX_WELCOMES = 80;
const MANUAL_LIFETIME = 30_000;
const MAX_MANUAL = 4;

function spokenName(value, blocked) {
  if (typeof value !== 'string') return '';
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}\p{N} _·.-]{1,20}$/u.test(name) || /\d{7}/.test(name) ||
      !/[\p{L}\p{N}]/u.test(name) || blocked.some(word => name.includes(word))) return '';
  return name;
}

export function createLiveVoice({
  now = Date.now, env = process.env, fetchImpl = (...args) => fetch(...args), blocked = [],
  canPlay = () => true, holdWelcome = () => false,
} = {}) {
  const apiKey = env.LIVE_VOICE_API_KEY?.trim();
  const speaker = env.LIVE_VOICE_SPEAKER?.trim();
  const configured = Boolean(apiKey && speaker);
  const welcomes = new Map();
  const manual = [];
  const cached = new Map();
  let cue;
  let owner;
  let active;
  let collectUntil = 0;
  let lastError = '';

  async function synthesize(text) {
    const response = await fetchImpl('https://openspeech.bytedance.com/api/v3/tts/unidirectional', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Api-Key': apiKey,
        'X-Api-Resource-Id': 'seed-tts-2.0',
        'X-Api-Request-Id': randomUUID(),
      },
      body: JSON.stringify({
        user: { uid: 'fireworks-live' },
        req_params: {
          text, speaker, audio_params: { format: 'mp3', sample_rate: 24000 },
          additions: JSON.stringify({ disable_markdown_filter: true }),
        },
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok || !response.body) throw new Error('语音服务请求失败');
    const chunks = [];
    let length = 0;
    let rest = '';
    // The HTTP API sends newline-delimited JSON, with base64 audio in each data field.
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      rest += chunk;
      if (rest.length > 2_000_000) throw new Error('语音服务响应过大');
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (line.trim() && append(JSON.parse(line))) return Buffer.concat(chunks, length);
      }
    }
    if (rest.trim() && append(JSON.parse(rest))) return Buffer.concat(chunks, length);
    throw new Error('语音服务返回的音频不完整');

    function append(part) {
      if (part.code === 20_000_000) {
        if (!length) throw new Error('语音服务未返回音频');
        return true;
      }
      if (part.code !== 0) throw new Error('语音服务合成失败');
      if (typeof part.data === 'string') {
        const bytes = Buffer.from(part.data, 'base64');
        length += bytes.length;
        if (length > 1_000_000) throw new Error('语音服务响应过大');
        chunks.push(bytes);
      }
      return false;
    }
  }

  function audio(text, fixed = false) {
    if (!configured) throw new Error('语音合成尚未配置');
    if (!fixed) return synthesize(text);
    let pending = cached.get(text);
    if (!pending) {
      pending = synthesize(text).catch(error => {
        if (cached.get(text) === pending) cached.delete(text);
        throw error;
      });
      cached.set(text, pending);
      if (cached.size > 10) cached.delete(cached.keys().next().value);
    }
    return pending;
  }

  function sweep(at) {
    if (owner && owner.until <= at) {
      owner = undefined;
      active = undefined;
    }
    while (manual[0]?.until <= at) manual.shift();
    if (!active) {
      for (const [id, entry] of welcomes) {
        if (entry.until > at) break;
        welcomes.delete(id);
      }
    }
    if (!welcomes.size) collectUntil = 0;
    if (cue?.until <= at) cue = undefined;
  }

  function enter(id, nickname) {
    if (!configured || !canPlay()) return false;
    const at = now();
    sweep(at);
    const name = spokenName(nickname, blocked);
    const key = id || (name ? 'name:' + name : 'anonymous');
    if (welcomes.has(key) || (active?.viewers?.includes(key)) || welcomes.size >= MAX_WELCOMES) return false;
    if (!welcomes.size && !active) collectUntil = at + 1000;
    welcomes.set(key, { name, until: at + WELCOME_LIFETIME });
    return true;
  }

  function takeWelcome() {
    const entries = [...welcomes].slice(0, 5);
    for (const [key] of entries) welcomes.delete(key);
    const names = [...new Set(entries.map(([, entry]) => entry.name).filter(Boolean))];
    const generic = entries.some(([, entry]) => !entry.name);
    return {
      kind: 'welcome',
      viewers: entries.map(([key]) => key),
      text: names.length
        ? `欢迎${names.join('、')}${generic ? '和刚进来的朋友' : ''}进入我们的直播间！`
        : '欢迎刚进来的朋友进入我们的直播间！',
    };
  }

  function poll(client, receipt) {
    const at = now();
    sweep(at);
    if (!canPlay() || (owner && owner.id !== client)) return { owner: false, clip: null };
    owner = { id: client, until: at + LEASE };
    if (active && receipt?.id === active.id) {
      if (receipt.failed && !active.failed) lastError = '直播页无法播放这段语音';
      // Arrivals during a long recording should still be welcome as soon as it ends.
      for (const entry of welcomes.values()) entry.until = at + WELCOME_LIFETIME;
      collectUntil = 0;
      active = undefined;
    }
    if (active && (active.deadline <= at || (holdWelcome() && active.kind === 'welcome'))) active = undefined;
    if (!active) {
      const next = cue ?? (!holdWelcome() && (manual.shift() ??
        (welcomes.size && at >= collectUntil ? takeWelcome() : null)));
      cue = undefined;
      if (next) active = { ...next, id: randomUUID(), deadline: at + 65_000 };
    }
    return { owner: true, clip: active ? { id: active.id } : null };
  }

  async function playback(client, id) {
    sweep(now());
    const clip = active;
    if (!canPlay() || owner?.id !== client || clip?.id !== id) return null;
    try {
      const result = clip.bytes ? { bytes: clip.bytes, type: clip.type } : {
        bytes: await (clip.audio ??= audio(clip.text, clip.fixed)), type: 'audio/mpeg',
      };
      if (active !== clip || !canPlay()) return null;
      lastError = '';
      return result;
    } catch {
      if (active === clip) {
        clip.failed = true;
        lastError = '语音合成失败或超时，请检查火山引擎配置和用量';
      }
      throw new Error(lastError || '语音已取消');
    }
  }

  return {
    configured,
    enter,
    poll,
    playback,
    preview: audio,
    warm(texts) {
      if (configured) for (const text of texts.filter(Boolean)) void audio(text, true).catch(() => {});
    },
    enqueue(item) {
      sweep(now());
      if (!canPlay()) throw new Error('请先开启直播声音');
      if (item.text && !configured) throw new Error('语音合成尚未配置');
      if (manual.length >= MAX_MANUAL) throw new Error('已有 4 条语音待播，请稍后再试');
      manual.push({ ...item, kind: 'manual', until: now() + MANUAL_LIFETIME });
    },
    announce(text, until, { interrupt = false } = {}) {
      if (!configured || !canPlay() || !text) return;
      if (interrupt) active = undefined;
      cue = { text, fixed: true, kind: 'cue', until };
    },
    clearWelcomes() {
      welcomes.clear();
      collectUntil = 0;
      if (active?.kind === 'welcome') active = undefined;
    },
    clearCue() {
      cue = undefined;
      if (active?.kind === 'cue') active = undefined;
    },
    stop() {
      this.clearWelcomes();
      active = owner = cue = undefined;
      manual.length = 0;
    },
    status() {
      sweep(now());
      return { configured, online: Boolean(owner), playing: active?.kind ?? null, waiting: welcomes.size, lastError };
    },
  };
}
