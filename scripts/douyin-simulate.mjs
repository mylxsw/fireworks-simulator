import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { DOUYIN_CALLBACK_PATH, DOUYIN_COMMENT_MSG_TYPE, douyinSignature } from './douyin.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const envFile = resolve(ROOT, '.env');
if (existsSync(envFile)) {
  try {
    for (const [key, value] of Object.entries(parseEnv(readFileSync(envFile, 'utf8')))) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    console.warn(`.env 读取失败，已忽略：${error.message}`);
  }
}

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value === undefined ? fallback : value;
}

const host = process.env.LIVE_HOST || '127.0.0.1';
const port = process.env.LIVE_PORT || '8787';
const url = argument('url', `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}${DOUYIN_CALLBACK_PATH}`);
const secret = argument('secret', process.env.DOUYIN_PUSH_SECRET || '');
if (!secret) {
  console.error('缺少 DOUYIN_PUSH_SECRET：请写入 .env，或通过 --secret 传入。');
  process.exit(1);
}

const roomId = argument('room', '7214015683695250235');
const user = argument('user', '模拟观众');
const openId = argument('openid', 'sim-user-1');
const text = argument('text', '烟花 新年快乐');
const payload = [
  {
    msg_id: argument('msg-id', `sim-${Date.now()}-${randomUUID().slice(0, 8)}`),
    sec_openid: openId,
    content: text,
    avatar_url: '',
    nickname: user,
    timestamp: Date.now(),
  },
];

const rawBody = JSON.stringify(payload);
const headers = {
  'x-nonce-str': randomUUID().replace(/-/g, ''),
  'x-timestamp': String(Date.now()),
  'x-roomid': roomId,
  'x-msg-type': DOUYIN_COMMENT_MSG_TYPE,
  'content-type': 'application/json',
};
headers['x-signature'] = douyinSignature(headers, rawBody, secret);

let response;
try {
  response = await fetch(url, { method: 'POST', headers, body: rawBody });
} catch (error) {
  console.error(`无法连接直播服务 ${url}：${error.message}`);
  process.exit(1);
}
const textBody = await response.text();
console.log(`POST ${url}`);
console.log(`HTTP ${response.status} ${textBody}`);
if (!response.ok) process.exitCode = 1;
