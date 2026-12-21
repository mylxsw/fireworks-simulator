import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewYear, program } from './new-year.mjs';

const config = { target: 4000000, lead: 4, count: 10, title: '新年快乐', closing: '都能在新的一年实现',
  year: true, crowd: true, limit: 100, minutes: 60, duration: 10 };

test('reservation, compensated zero, cancellation conflicts and isolation', () => {
  let time = 3960000;
  const show = createNewYear({ now: () => time, save() {} });
  assert.throws(() => show.configure(config, 22000));
  assert.throws(() => show.configure({ ...config, count: 31 }));
  show.configure(config);
  const event = show.snapshot(true);
  assert.equal(event.zero, 3996000);
  assert.equal(event.end - event.zero, 25000);
  assert.equal(show.reserved(20), false);
  assert.equal(show.reserved(21), true);
  assert.throws(() => show.configure(config));
  assert.throws(() => show.configure({ cancel: 'stale' }));
  const sample = program({ ...config, short: true, samples: 100 }, time, true);
  assert.equal(sample.people.length, 100);
  assert.equal(sample.zero, time + 5000);
  assert.equal(show.snapshot(true).people, null);
  show.configure({ cancel: event.id });
  assert.equal(show.snapshot(true), null);
  assert.throws(() => createNewYear({ save() { throw Error('disk'); }, now: () => time }).configure(config));
});

test('100 distinct people, priority by receipt, freeze, privacy, restart and expiry', () => {
  let time = 3960000, saved;
  const options = { now: () => time, save: data => { saved = structuredClone(data); }, blocked: () => false };
  const show = createNewYear(options);
  show.configure(config);
  const { zero, end } = show.snapshot(true);
  for (let i = 0; i < 600; i++) show.record({ user: '观众' + i, text: '平安' }, 'viewer-' + i, time + i);
  time = zero;
  assert.ok(show.collecting());
  show.record({ user: '优先', text: '新年好' }, 'same', zero - 3);
  show.record({ user: '改名', text: '过年好' }, 'same', zero + 1);
  show.record({ user: '晚到', text: '快乐' }, '', zero - 5);
  time += 6000;
  assert.ok(show.tick());
  assert.equal(show.collecting(), false);
  show.record({ user: '已截止', text: '迟到' }, 'later', zero - 2);
  show.flush();
  assert.equal(saved.history.length, 500);
  assert.ok(!JSON.stringify(saved).includes('viewer-'));
  const restart = createNewYear({ ...options, saved });
  const cast = restart.snapshot(true).people;
  assert.equal(cast.length, 100);
  assert.deepEqual(cast.slice(0, 3).map(p => p.user), ['优先', '晚到', '观众599']);
  assert.equal(restart.snapshot(false).people[0].user, '');
  assert.ok(!JSON.stringify(cast).includes('key'));
  time = end;
  assert.equal(restart.reserved(), false);
  restart.tick();
  assert.equal(restart.snapshot(true), null);
  time += 3600000;
  restart.tick();
  restart.flush();
  assert.equal(saved.history.length, 0);
});

test('no eligible participants, cutoff, shortened show and disabled crowd', () => {
  const show = createNewYear({ now: () => 3960000, save() {} });
  show.configure({ ...config, crowd: false });
  const event = show.snapshot(true);
  assert.equal(event.end - event.zero, 12000);
  assert.equal(event.people, null);
  assert.equal(program({ ...config, samples: 0 }, 0, true).people.length, 0);
});
