import test from 'node:test';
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
  assert.equal(run.process([like, reward], { type: 'like', count: 99 }, emit).fired, 12);
  assert.equal(run.process([like, reward], { type: 'like', count: 204 }, emit).fired, 14);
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
