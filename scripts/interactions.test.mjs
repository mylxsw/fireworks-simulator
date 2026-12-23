import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createSession, validateRules } from './interactions.mjs';

const like = { id: 'a', type: 'like', enabled: true, every: 1, cooldown: 0, action: 'ambient',
  mode: 'full', match: 'equals', words: [], pool: ['ring'] };
const reward = { ...like, id: 'b', every: 100, action: 'show', pool: ['tree'] };
const catalog = { ambient: [{ id: 'ring' }], show: [{ id: 'tree' }] };

test('like milestones count all deltas while limiting bursts and keeping the remainder', () => {
  const run = createSession();
  const log = [];
  const emit = (_, id) => { log.push(id); };
  assert.equal(run.process([like, reward], { type: 'like', count: 99 }, emit).fired, 99);
  assert.equal(run.process([like, reward], { type: 'like', count: 204 }, emit).fired, 206);
  assert.equal(run.counts.get('b'), 3);
  assert.equal(log.filter(id => id === 'tree').length, 2);
  assert.equal(createSession().counts.size, 0);
});

test('gift combos count only increments and ignore repeats, regressions and zero', () => {
  const run = createSession();
  const gift = { ...like, type: 'gift', words: ['玫瑰'], every: 3 };
  let fired = 0;
  for (const count of [1, 2, 2, 3, 1, 3, 0]) {
    run.process([gift], { type: 'gift', group: 'g', name: '玫瑰', count }, () => { fired++; });
  }
  assert.equal(fired, 1);
  assert.equal(run.counts.get('a'), 0);
});

test('chat matching consumes cooldown hits, rejects invalid rules and honors switches', () => {
  const run = createSession();
  const rule = { ...like, type: 'chat', words: ['666', '平安'], cooldown: 3 };
  const chat = { type: 'chat', text: '祝平安', count: 1 };
  const match = (r, now) => run.process([r], chat, () => {}, now);
  assert.equal(match(rule, 0), null);
  rule.match = 'contains';
  assert.equal(match(rule, 0).fired, 1);
  assert.equal(match(rule, 100).fired, 0);
  assert.equal(match(rule, 3000).fired, 1);
  assert.equal(match({ ...rule, enabled: false }, 6000), null);
  const valid = rules => validateRules({ visible: true, rules }, catalog, w => w === '禁用');
  assert.ok(valid([rule, reward]));
  assert.ok(!valid([rule, like]));
  assert.ok(!valid([{ ...rule, words: ['禁用'] }]));
  assert.ok(!valid([{ ...rule, pool: ['tree'] }]));
});

test('like shells shuffle across events, cap at 500 and keep all milestone counts', () => {
  const pool = JSON.parse(readFileSync(new URL('../shared/firework-catalog.json', import.meta.url), 'utf8')).ambient.map(item => item.id);
  for (let size = 1; size <= pool.length; size++) {
    const run = createSession();
    const styles = pool.slice(0, size);
    const rules = [{ ...like, pool: styles }, reward];
    const log = [];
    const send = count => run.process(rules, { type: 'like', count }, (rule, id) => {
      if (rule.action === 'ambient') log.push(id);
    });
    send(1);
    send(9);
    assert.equal(send(500).fired, 502);
    assert.equal(send(1000000).fired, 502);
    assert.equal(run.counts.get('b'), 10);
    assert.equal(log.length, 1010);
    for (let i = 0; i < log.length; i += size) {
      const round = log.slice(i, i + size);
      assert.equal(new Set(round).size, round.length);
      assert.ok(round.every(id => styles.includes(id)));
    }
    const gap = Math.min(3, Math.floor(size / 2));
    for (let i = gap; i < log.length; i++) assert.ok(!log.slice(i - gap, i).includes(log[i]));
  }
});

test('a refused shell stays available and a changed pool discards old selections', () => {
  const run = createSession();
  const rule = { ...like, pool: ['ring', 'palm'] };
  const attempts = [];
  for (const reason of ['暂停', null, null]) {
    run.process([rule], { type: 'like', count: 1 }, (_, id) => { attempts.push(id); return reason; });
  }
  assert.equal(attempts[0], attempts[1]);
  assert.notEqual(attempts[1], attempts[2]);
  run.process([{ ...rule, pool: ['willow'] }], { type: 'like', count: 1 }, (_, id) => assert.equal(id, 'willow'));
});

test('gift fallback only covers unmatched gifts, never thresholds, cooldowns or failed delivery', () => {
  const other = { ...like, type: 'gift', match: 'fallback' };
  const gift = { ...other, id: 'gift', words: ['仙女棒'], match: 'equals', every: 2, cooldown: 10 };
  const valid = rules => validateRules({ visible: true, rules }, catalog, () => false);
  assert.ok(valid([other, gift]));
  assert.ok(valid([{ ...gift, words: ['x'.repeat(60)] }]));
  assert.ok(!valid([other, { ...other, id: 'dup' }]));
  assert.ok(!valid([{ ...other, action: 'show', pool: ['tree'] }]));
  const session = createSession();
  const send = (name, count, rules = [other, gift], fail) =>
    session.process(rules, { type: 'gift', name, count }, () => fail, 1000);
  assert.equal(send('仙女棒', 1).fired, 0);
  assert.equal(send('仙女棒', 1, undefined, '满').fired, 0);
  assert.equal(send('仙女棒', 2).fired, 1);
  assert.equal(send('仙女棒', 2).fired, 0);
  assert.equal(send('其他', 1).fired, 1);
  assert.equal(send('其他', 1, [gift]), null);
  assert.equal(send('', 1), null);
});

test('gift tiers respect units, quantities, unknown values and exact precedence', () => {
  const run = createSession();
  const other = { ...like, type: 'gift', match: 'fallback' };
  const price = { ...other, id: 'tier', match: 'price', unit: 'diamond', min: 10, max: 99, copies: 3 };
  const exact = { ...other, id: 'star', match: 'equals', words: ['星星'] };
  const valid = rules => validateRules({ visible: true, rules }, catalog, () => false);
  assert.ok(valid([other, price, exact]));
  assert.ok(!valid([price, { ...price, id: 'overlap', min: 99, max: null }]));
  assert.ok(!valid([{ ...price, min: 0 }]));
  const send = (value, extra = {}) => {
    const log = [];
    run.process([other, price, exact], { type: 'gift', price: value, unit: 'diamond', count: 1, name: '雪', ...extra },
      r => { log.push(r.id); });
    return log;
  };
  for (const value of [undefined, 0, 9, 100]) assert.deepEqual(send(value), ['a']);
  assert.deepEqual(send(10, { unit: 'fen' }), ['a']);
  assert.deepEqual(send(10, { name: '星星' }), ['star']);
  assert.deepEqual(send(99, { count: 2 }), Array(6).fill('tier'));
  assert.deepEqual(send(10, { group: 'g' }), Array(3).fill('tier'));
  assert.deepEqual(send(10, { group: 'g' }), []);
});

test('follow reward once per session, unfollow updates eligibility, unknown is never negative', () => {
  const run = createSession();
  const rules = [{ ...like, type: 'follow' }, { ...like, id: 'ten', type: 'follow', every: 10 },
    { ...like, id: 'fans', audience: 'fans' }, { ...like, id: 'others', audience: 'others' }];
  const fire = (type, user, following) => {
    const log = [];
    run.process(rules, { type, user, count: 1, following }, r => { log.push(r.id); });
    return log;
  };
  assert.deepEqual(fire('like', 'viewer'), []);
  assert.deepEqual(fire('follow', 'viewer', true), ['a']);
  assert.deepEqual(fire('like', 'viewer'), ['fans']);
  assert.deepEqual(fire('follow', 'viewer', false), []);
  assert.deepEqual(fire('like', 'viewer'), ['others']);
  assert.deepEqual(fire('follow', 'viewer', true), []);
  for (let i = 2; i < 10; i++) fire('follow', String(i), true);
  assert.deepEqual(fire('follow', '10', true), ['a', 'ten']);
});
