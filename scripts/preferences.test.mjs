import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function startLiveServer(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'hanabi-prefs-'));
  const data = join(cwd, 'custom');
  const file = key => join(data, key + '.json');
  const write = (key, value) => writeFileSync(file(key), JSON.stringify(value));
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    await once(child, 'exit');
  }
  t.after(async () => { await stop(); rmSync(cwd, { recursive: true, force: true }); });
  // No deployment secrets or existing data in this temporary server.
  for (const dir of ['scripts', 'shared']) cpSync(join(import.meta.dirname, '..', dir), join(cwd, dir), { recursive: true });
  mkdirSync(data);
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  async function request(path, body) {
    const response = await fetch(`http://127.0.0.1:${port}/api/live/${path}`,
      body ? { method: 'POST', body: JSON.stringify(body) } : {});
    return response.status === 204 ? null : response.json();
  }
  const state = () => request('state');
  const control = (action, extra) => request('control', { action, ...extra });
  async function restart() {
    await stop();
    child = spawn(process.execPath, ['scripts/live-server.mjs'], {
      cwd, env: { LIVE_PORT: String(port), LIVE_DATA_DIR: data }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    await once(child.stdout, 'data');
    return state();
  }

  return { file, write, request, state, control, restart };
}

test('operator preferences survive restarts without replaying actions', { timeout: 15000 }, async t => {
  const { file, write, request, state, control, restart } = await startLiveServer(t);
  write('display', { textDensity: 110, mainBrightness: -5 });
  write('warmup', { enabled: false, idleSeconds: 10, effects: [{ text: '平安', color: 'gold' }] });
  const items = [{ id: '1', name: '星星', source: 'dyhub', price: 10, count: 3 }];
  write('gift-library', { items });
  write('interactions', { visible: true, rules: [
    { id: 'other', type: 'gift', match: 'fallback', words: [], every: 1, enabled: true,
      cooldown: 0, action: 'ambient', pool: ['peony'], mode: 'single' },
    ...['89999', '玫瑰'].map((name, index) => ({
      id: 'gift-' + index, type: 'gift', match: 'equals', words: [name], every: 1, enabled: true,
      cooldown: 0, action: 'tribute', pool: ['single'], mode: 'single',
    })),
    ...['fen', 'diamond'].map(unit => ({
      id: unit, type: 'gift', match: 'price', unit, min: 123, max: 456, copies: 1,
      words: [], every: 1, enabled: true, cooldown: 0, action: 'tribute', pool: ['double'], mode: 'single',
    })),
    { id: 'hundred', type: 'like', match: 'equals', words: [], every: 100, enabled: true,
      cooldown: 10, action: 'show', pool: ['sphere-bloom'], mode: 'single' },
  ] });
  const initial = await restart();
  assert.equal(initial.interactions.rules[0].action, 'tribute');
  const checkHints = snapshot => {
    assert.doesNotMatch(snapshot.hints.join(' '), /审核|单价|钻石|分|123|456|89999/);
    assert.ok(snapshot.hints.includes('先发「赠言 生日快乐」，再在 60 秒内送出礼物'));
    assert.match(snapshot.hints.join(' '), /送出 玫瑰/);
    assert.equal(snapshot.interactions.rules.filter(rule => rule.min === 123).length, 2);
    assert.deepEqual(snapshot.guideOptions.map(option => option.id), ['blessing', 'rule:gift-1', 'rule:hundred', 'gift-note']);
  };
  checkHints(initial);
  assert.deepEqual(initial.guide, [{ trigger: '发一句祝福', effect: '文字烟花（排队）' }]);
  assert.deepEqual(initial.idleCopy, { text: '发一句祝福，\n燃放你的烟花', align: 'center' });
  const guideIds = ['rule:gift-1', 'rule:hundred', 'gift-note'];
  const setGuide = async (changes, rules) => {
    const { interactions } = await state();
    return request('interactions', {
      config: { ...interactions, ...(rules && { rules }), ...changes },
      expected: JSON.stringify(interactions),
    });
  };
  assert.equal((await setGuide({ guideIds: ['gift-note', 'gift-note'] })).ok, false);
  assert.ok((await setGuide({ guideIds })).ok);
  const picked = [
    { trigger: '送「玫瑰」', effect: '大型单爆' },
    { trigger: '满 100 赞', effect: '球形礼花' },
    { trigger: '发「赠言 生日快乐」，60 秒内送礼', effect: '烟花展示赠言' },
  ];
  assert.deepEqual((await state()).guide, picked);
  assert.ok((await setGuide({ visible: false })).ok);
  assert.deepEqual((await state()).guide, []);
  assert.deepEqual((await state()).guideOptions.filter(option => option.selected).map(option => option.id), guideIds);
  assert.ok((await setGuide({ visible: true })).ok);
  const toggleRose = enabled => setGuide({}, initial.interactions.rules.map(rule =>
    rule.id === 'gift-1' ? { ...rule, enabled } : rule));
  assert.ok((await toggleRose(false)).ok);
  assert.deepEqual((await state()).guide, picked.slice(1));
  assert.ok((await toggleRose(true)).ok);
  assert.deepEqual((await state()).guide, picked);
  const idleCopy = { text: '今晚见！\n\n送一朵烟花给你', align: 'right' };
  assert.equal((await control('idleCopy', { value: { text: '无效', align: 'justify' } })).ok, false);
  assert.equal((await control('idleCopy', { value: { text: '字'.repeat(1201), align: 'left' } })).ok, false);
  assert.ok((await control('idleCopy', { value: idleCopy })).ok);
  assert.deepEqual((await state()).idleCopy, idleCopy);
  const htmlIdleCopy = {
    text: '<strong style="font-size: 48px; font-family: sans-serif; font-weight: 700">圣诞愿望，正在升空</strong>' +
      '<br><span style="font-size: 24px">留下心愿与祝福</span>',
    align: 'center',
  };
  assert.ok((await control('idleCopy', { value: htmlIdleCopy })).ok);
  assert.deepEqual((await state()).idleCopy, htmlIdleCopy);
  await control('pause');
  assert.equal((await request('trigger', { type: 'gift', name: '89999', count: 1 })).fired, 1);
  const [giftWithUnresolvedId] = (await state()).shows;
  assert.equal(giftWithUnresolvedId.gift.name, '礼物');
  await control('remove', { id: giftWithUnresolvedId.id });
  const sendGift = nickname => request('trigger', { type: 'gift', name: '纸飞机', count: 1, nickname });
  const batch = await Promise.all(Array.from({ length: 30 }, (_, i) => sendGift('观众' + i)));
  assert.ok(batch.every(result => result.fired === 1));
  assert.equal((await sendGift('观众0')).fired, 1);
  assert.match((await sendGift('下一位')).message, /队列已满/);
  const gifts = (await state()).shows;
  assert.equal(gifts.length, 30);
  assert.equal(gifts.find(g => g.user === '观众0').gift.count, 2);
  await control('remove', { id: gifts[0].id });
  assert.equal((await sendGift('下一位')).fired, 1);
  await control('resume');
  const single = await request('next', {});
  assert.deepEqual(single.timing.offsets, [0]);
  assert.equal(single.timing.scale, 3);
  await request('done', single);
  await control('clear');
  assert.equal(initial.framing, 'phone');
  assert.equal((await control('framing', { value: 'invalid' })).ok, false);
  assert.ok((await control('framing', { value: 'window' })).ok);
  assert.equal(initial.textDensity, 110);
  const trees = ['tree-classic', 'tree-ribbon', 'tree-frost'];
  for (const id of trees) {
    assert.ok(initial.ambientStyleCatalog.some(style => style.id === id));
    assert.ok(initial.ambientStyles.includes(id));
  }
  assert.equal(initial.mainBrightness, 100);
  assert.equal(initial.skyBrightness, 100);
  assert.equal(initial.skyTint, 'auto');
  assert.equal(initial.skyGlowBrightness, 100);
  assert.equal(initial.skyGlowTint, 'auto');
  assert.equal(initial.warmup.enabled, false);
  assert.equal(initial.warmup.effects[0].text, '平安');
  assert.equal(initial.autoFireworks.enabled, false);
  assert.equal(initial.settings.aiSegmentation, false);
  const settings = { repeats: 2, scale: 1, smart: false, petals: false, finale: false, together: false,
    size: 3, batches: 4, target: 16, gap: 2.5, jevSize: 4, jevWindow: 250, aiSegmentation: true };
  assert.equal((await control('textDensity', { value: 410 })).ok, false);
  for (const value of [-5, 230, 103, '100']) {
    assert.equal((await control('skyBrightness', { value })).ok, false);
  }
  assert.equal((await state()).skyBrightness, 100);
  for (const value of [0, 225]) {
    assert.ok((await control('skyBrightness', { value })).ok);
    const updated = await state();
    assert.equal(updated.skyBrightness, value);
    assert.equal(updated.textDensity, 110);
    assert.equal(updated.mainBrightness, 100);
  }
  for (const key of ['skyTint', 'skyGlowTint']) {
    for (const value of [null, '#abc', 'red', '#12345600', '#123456\n']) {
      assert.equal((await control(key, { value })).ok, false);
    }
    assert.ok((await control(key, { value: '#C54291' })).ok);
    assert.ok((await control(key, { value: 'auto' })).ok);
    assert.equal((await state())[key], 'auto');
  }
  for (const value of [-5, 305, 102, '100']) {
    assert.equal((await control('skyGlowBrightness', { value })).ok, false);
  }
  for (const value of [0, 300]) {
    assert.ok((await control('skyGlowBrightness', { value })).ok);
    const updated = await state();
    assert.equal(updated.skyGlowBrightness, value);
    assert.equal(updated.skyBrightness, 225);
  }
  const display = { textDensity: 400, skyBrightness: 65, skyTint: '#5262a3', skyGlowBrightness: 180, skyGlowTint: '#e6a47b',
    mainBrightness: 150, ambientBrightness: 80, ambientCount: 4,
    ambientInterval: 1.5, ambientStyles: ['willow', ...trees], sfx: 'boom', textFont: initial.fontCatalog[1].id };
  for (const result of await Promise.all(Object.entries(settings).map(([k, v]) => control('settings', { settings: { [k]: v } })))) assert.ok(result.ok);
  for (const [key, value] of Object.entries({ ...display, nickname: false, sound: false, warmup: true, warmupAmbient: true, warmupIdle: 30 })) {
    assert.ok((await control(key, { value })).ok, key);
  }
  const stale = await control('settings', { settings: { size: 2, gap: 1 }, expected: { size: 5, gap: 2.5 } });
  assert.deepEqual(stale.conflicts, ['size']);
  assert.deepEqual((await state()).settings, settings);
  assert.ok((await control('settings', { settings: { size: 3 }, expected: { size: 5 } })).ok);
  const effects = [{ text: '喜乐', color: 'red' }];
  const expected = JSON.stringify(initial.warmup.effects);
  assert.ok((await control('warmupEffects', { expected, effects })).ok);
  assert.ok((await control('warmupEffects', { expected, effects: [] })).conflict);
  assert.ok((await control('ambientStyles', { expected: '[]', value: ['ring'] })).conflict);
  const welcome = { ...initial.welcome, enabled: true, mode: 'show', show: ['sphere-bloom'] };
  const expectedWelcome = JSON.stringify(initial.welcome);
  assert.equal((await control('welcome', { expected: expectedWelcome, value: { ...welcome, show: [] } })).ok, false);
  assert.equal((await control('welcome', { expected: expectedWelcome, value: { ...welcome, ambient: ['unknown'] } })).ok, false);
  assert.ok((await control('welcome', { expected: expectedWelcome, value: welcome })).ok);
  assert.ok((await control('welcome', { expected: expectedWelcome, value: initial.welcome })).conflict);
  assert.ok((await control('city', { city: 'bund' })).ok);
  const autoFireworks = { enabled: true, idleSeconds: 45, mode: 'full', pool: ['phoenix', 'gold-falls'] };
  assert.ok((await control('autoFireworks', { value: autoFireworks })).ok);
  assert.ok((await request('danmaku/mode', { mode: 'dyhub' })).ok);
  assert.ok((await request('manual', { text: '不应重播' })).ok);
  assert.ok((await request('show', { show: 'tree' })).ok);
  const restored = await restart();
  checkHints(restored);
  assert.deepEqual(restored.guide, picked);
  assert.deepEqual(restored.idleCopy, htmlIdleCopy);
  assert.deepEqual((await request('gifts')).items, items);
  assert.deepEqual(restored.settings, settings);
  for (const [key, value] of Object.entries({ ...display, framing: 'window', city: 'bund', showNickname: false, soundEnabled: false })) assert.deepEqual(restored[key], value);
  assert.deepEqual(restored.warmup, { enabled: true, ambient: true, idleSeconds: 30, effects });
  assert.deepEqual(restored.welcome, welcome);
  assert.deepEqual(restored.autoFireworks, autoFireworks);
  assert.equal(restored.autoFireworksReady, false);
  assert.equal((await request('danmaku/status')).mode, 'dyhub');
  assert.deepEqual([restored.queue, restored.shows, restored.nowPlaying, restored.festival], [[], [], null, null]);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file('operator')))).sort(),
    ['autoFireworks', 'city', 'framing', 'mode', 'settings', 'showNickname', 'soundEnabled', 'welcome']);

  for (const [name, action, value] of [
    ['warmup', 'warmup', false], ['operator', 'sound', true],
    ['operator', 'autoFireworks', { ...autoFireworks, enabled: false }],
    ['display', 'mainBrightness', 200], ['display', 'skyBrightness', 200],
  ]) {
    const tmp = file(name) + '.tmp';
    mkdirSync(tmp);
    assert.equal((await control(action, { value })).ok, false);
    const unchanged = await state();
    assert.deepEqual(unchanged.warmup, restored.warmup);
    assert.equal(unchanged.soundEnabled, false);
    assert.equal(unchanged.mainBrightness, 150);
    assert.equal(unchanged.skyBrightness, 65);
    assert.deepEqual(unchanged.autoFireworks, autoFireworks);
    rmSync(tmp, { recursive: true });
  }
  assert.equal((await control('settings', { settings: { size: 99 } })).ok, false);
  assert.ok((await control('sound', { value: true })).ok);
  assert.equal((await restart()).soundEnabled, true);
  write('operator', { settings: { repeats: 1, size: 99 }, mode: 'invalid', soundEnabled: 'false' });
  writeFileSync(file('warmup'), '{');
  writeFileSync(file('display'), '{');
  const damaged = await restart();
  assert.equal(damaged.settings.repeats, 1);
  assert.equal(damaged.settings.size, 5);
  assert.equal(damaged.mainBrightness, 100);
  assert.equal(damaged.skyBrightness, 100);
  assert.equal(damaged.skyTint, 'auto');
  assert.equal(damaged.skyGlowBrightness, 100);
  assert.equal(damaged.skyGlowTint, 'auto');
  assert.ok(damaged.configWarnings.length >= 4);
  assert.equal((await request('danmaku/status')).mode, 'official');
});

test('random warm-up claims only idle playback and yields to live requests', { timeout: 35000 }, async t => {
  const { request, state, control, restart } = await startLiveServer(t);
  const initial = await restart();
  const next = () => request('next', {});
  const save = (value, expected) => control('autoFireworks', { value, expected });
  const waitUntilReady = async () => {
    const until = Date.now() + 7500;
    while (Date.now() < until) {
      const snapshot = await state();
      if (snapshot.autoFireworksReady) return snapshot;
      await delay(100);
    }
    assert.fail('warm-up did not become ready after the configured delay');
  };

  const config = { enabled: true, idleSeconds: 5, mode: 'single', pool: ['phoenix', 'gold-falls'] };
  for (const invalid of [{ pool: [] }, { pool: ['unknown'] }, { pool: ['phoenix', 'phoenix'] },
    { idleSeconds: 4 }, { idleSeconds: 601 }, { mode: 'other' }, { enabled: 1 }]) {
    assert.equal((await save({ ...config, ...invalid })).ok, false);
  }
  assert.ok((await save(config, JSON.stringify(initial.autoFireworks))).ok);
  assert.equal((await save({ ...config, mode: 'full' }, JSON.stringify(initial.autoFireworks))).ok, false);
  assert.equal(await next(), null);

  const booking = { target: Date.now() + 11000, count: 3, lead: 0, crowd: false, limit: 10, minutes: 5, duration: 10 };
  assert.ok((await request('countdown', booking)).ok);
  await delay(5200);
  const reserved = await state();
  assert.equal(reserved.autoFireworksReady, false);
  assert.equal(await next(), null);
  assert.ok((await request('countdown', { cancel: reserved.festival.id })).ok);

  const ready = await waitUntilReady();
  assert.deepEqual([ready.shows, ready.queue, ready.nowPlaying], [[], [], null]);
  assert.equal((await request('trigger', { type: 'gift', name: '仙女棒', count: 1, demoRun: 'auto-warmup' })).fired, 1);
  const gift = await next();
  assert.equal(gift.gift.name, '仙女棒');
  assert.ok((await request('done', gift)).ok);
  assert.equal(await next(), null);

  await waitUntilReady();
  const [first, secondDisplay] = await Promise.all([next(), next()]);
  assert.ok(first.automatic);
  assert.equal(secondDisplay.id, first.id);
  assert.ok(config.pool.includes(first.show));
  assert.equal(first.mode, 'single');
  assert.equal((await state()).playedCount, 1);
  assert.ok((await request('playback', { display: 'fedcba9876543210fedcba9876543210', receipts: [{ id: first.id }] })).ok);
  const warmupReport = await request('analytics?source=warmup');
  assert.deepEqual(warmupReport.summary, { triggered: 1, played: 1, viewers: 0 });
  assert.equal(warmupReport.records[0].detail, '随机大烟花');
  assert.ok((await request('manual', { text: '平安喜乐' })).ok);
  assert.ok((await control('pause')).ok);
  assert.equal((await state()).nowPlaying, null);
  assert.equal(await next(), null);
  assert.ok((await control('resume')).ok);
  const blessing = await next();
  assert.equal(blessing.text, '平安喜乐');
  assert.ok((await request('done', blessing)).ok);

  await waitUntilReady();
  const second = await next();
  assert.ok(second.automatic);
  assert.equal(second.show, config.pool.find(show => show !== first.show));
  assert.equal((await state()).playedCount, 2);
  assert.ok((await save({ ...config, enabled: false })).ok);
  assert.ok((await request('done', second)).ok);
  assert.equal(await next(), null);
});
