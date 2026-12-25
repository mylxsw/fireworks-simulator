import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveVoice } from './live-voice.mjs';

function harness() {
  let at = 100_000;
  let hold = false;
  const lines = [];
  const voice = createLiveVoice({
    now: () => at,
    holdWelcome: () => hold,
    env: { LIVE_VOICE_API_KEY: 'test-key', LIVE_VOICE_SPEAKER: 'test-voice' },
    fetchImpl: async (_url, init) => {
      lines.push(JSON.parse(init.body).req_params.text);
      return new Response('{"code":0,"data":"SUQz"}\n{"code":20000000}');
    },
  });
  return {
    voice, lines, advance: ms => { at += ms; }, hold: value => { hold = value; }, now: () => at,
  };
}

test('welcome waits once when idle and groups arrivals during the previous clip in order', async () => {
  const { voice, lines, advance } = harness();
  assert.equal(voice.enter('first', '小林'), true);
  assert.equal(voice.poll('display').clip, null);
  advance(999);
  assert.equal(voice.poll('display').clip, null);
  advance(1);
  const { clip: first } = voice.poll('display');
  await voice.playback('display', first.id);
  assert.equal(voice.poll('preview').owner, false);

  ['阿月', '小周', '阿南', '小雨', '北北', '小鱼'].forEach((name, id) => voice.enter(String(id), name));
  assert.equal(voice.enter('0', '阿月'), false);
  assert.equal(voice.poll('display').clip.id, first.id);
  const { clip: second } = voice.poll('display', { id: first.id });
  await voice.playback('display', second.id);
  const { clip: third } = voice.poll('display', { id: second.id });
  await voice.playback('display', third.id);
  assert.equal(voice.poll('display', { id: third.id }).clip, null);
  assert.deepEqual(lines, [
    '欢迎小林进入我们的直播间！',
    '欢迎阿月、小周、阿南、小雨、北北进入我们的直播间！',
    '欢迎小鱼进入我们的直播间！',
  ]);
});

test('arrivals early in a long recording are greeted after it ends and unsafe names are skipped', async () => {
  const { voice, lines, advance } = harness();
  voice.enqueue({ bytes: Buffer.from('test recording'), type: 'audio/mpeg' });
  const { clip: recording } = voice.poll('display');
  const result = await voice.playback('display', recording.id);
  assert.equal(result.type, 'audio/mpeg');
  voice.enter('first', '小林');
  voice.enter('second', '<speak>abc</speak>');
  for (let i = 0; i < 12; i++) {
    advance(4000);
    assert.equal(voice.poll('display').clip.id, recording.id);
  }
  const { clip: welcome } = voice.poll('display', { id: recording.id });
  await voice.playback('display', welcome.id);
  assert.deepEqual(lines, ['欢迎小林和刚进来的朋友进入我们的直播间！']);
});

test('countdown takes priority and a disconnected player does not replay current speech', async () => {
  const { voice, lines, advance, hold, now } = harness();
  voice.enter('first', '小林');
  advance(1000);
  voice.enqueue({ text: '这是一条普通插播。' });
  const { clip: manual } = voice.poll('display');
  hold(true);
  voice.announce('倒计时马上开始。', now() + 4000, { interrupt: true });
  const { clip: countdown } = voice.poll('display');
  assert.notEqual(countdown.id, manual.id);
  assert.equal(await voice.playback('display', manual.id), null);
  await voice.playback('display', countdown.id);
  advance(4501);
  assert.deepEqual(voice.poll('replacement'), { owner: true, clip: null });
  assert.deepEqual(lines, ['倒计时马上开始。']);
  hold(false);
  assert.ok(voice.poll('replacement').clip);
  voice.stop();
  assert.equal(voice.poll('replacement').clip, null);
});
