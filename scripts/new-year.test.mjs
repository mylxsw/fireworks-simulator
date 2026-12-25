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
  const attribution = { actor: '0123456789abcdef', room: '123456789', viewer: '优先' };
  show.record({ user: '优先', text: '新年好', attribution }, 'same', zero - 3);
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
  assert.equal('attribution' in cast[0], false);
  assert.deepEqual(restart.lockedPeople()[0].attribution, attribution);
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

test('countdown presets support arbitrary times, names, rehearsal and custom copy', () => {
  const { title, year, closing, ...timing } = config;
  timing.target = Date.parse('2027-06-03T18:32:14+08:00');
  const titles = {
    custom: '美好如约而至', birthday: '生日快乐', holiday: '节日快乐',
    christmas: '圣诞快乐', springFestival: '春节快乐', midAutumn: '中秋快乐', newYear: '新年快乐',
  };
  for (const [preset, expectedTitle] of Object.entries(titles)) {
    const options = { ...timing, preset, subtitle: '小满', samples: 10 };
    const event = program(options, 0);
    assert.equal(event.zero, timing.target - 4000);
    assert.equal(event.year, preset === 'newYear');
    assert.equal(event.subtitle, '小满');
    assert.equal(event.title, expectedTitle);
    const sample = program(options, 0, true);
    assert.equal(sample.title, event.title);
    for (const field of ['opening', 'invitation', 'ending', 'closing']) {
      assert.equal(sample[field], event[field]);
    }
    if (preset !== 'newYear') assert.doesNotMatch(JSON.stringify(sample), /新年|跨年|新的一年/);
  }
  const custom = { ...timing, preset: 'holiday', opening: '今夜月圆', title: '中秋快乐', closing: '千里共婵娟' };
  assert.equal(program(custom, 0).title, '中秋快乐');
  for (const bad of [{ preset: 'oops' }, { opening: '  ' }, { subtitle: '长'.repeat(19) }]) {
    assert.throws(() => program({ ...custom, ...bad }, 0));
  }
});

test('legacy bookings retain time and title, new bookings survive restart', () => {
  const legacy = { ...config, id: 'old', zero: config.target - 4000, end: config.target + 21000, title: '新春如意' };
  let saved = { event: legacy };
  const restore = () => createNewYear({ saved, now: () => 0, save: value => { saved = value; } });
  const show = restore();
  assert.equal(show.snapshot(true).preset, 'newYear');
  assert.equal(show.snapshot(true).title, legacy.title);
  assert.equal(show.snapshot(true).zero, legacy.zero);
  show.configure({ cancel: legacy.id });
  show.configure({ ...config, preset: 'birthday', year: false, title: '生日快乐', subtitle: '小满' });
  assert.deepEqual(restore().snapshot(true), show.snapshot(true));
});
