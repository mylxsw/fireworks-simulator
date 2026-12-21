import { createHash, randomUUID } from 'node:crypto';

const hour = 3600_000;
const range = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const line = value => typeof value === 'string' && value.trim() && Array.from(value).length <= 18 && !/[\u0000-\u001f]/.test(value);

export function program(input, now, rehearsal = false) {
  const { target, lead, count, title, closing, year, crowd, limit, minutes, duration } = input;
  if (!range(count, 3, 30) || !range(lead, 0, 30) || !range(limit, 1, 100) ||
      !range(minutes, 1, 60) || !range(duration, 8, 20) || !line(title) || !line(closing) ||
      typeof year !== 'boolean' || typeof crowd !== 'boolean' || !range(target, 1, 8640000000000000)) {
    throw new Error('请检查跨年时间、文案与参数范围');
  }
  const zero = rehearsal ? now + (input.short ? 5 : count + 5) * 1000 : target - lead * 1000;
  const start = zero - (count + 5) * 1000;
  if (!rehearsal && start <= now) throw new Error('时间太近，请留出倒计时、提前量和 5 秒开场');
  const end = zero + (crowd ? 15 + duration : 12) * 1000;
  const event = { id: randomUUID(), target, lead, count, title: title.trim(), closing: closing.trim(),
    year, crowd, limit, minutes, duration, zero, start, end, people: null };
  if (rehearsal) {
    const samples = ['愿家人健康', '新的一年万事顺意', '平安喜乐', '所愿皆成', '我们毕业啦', '愿你一路有光'];
    event.people = Array.from({ length: crowd && [10, 50, 100].includes(input.samples) ? input.samples : 0 },
      (_, i) => ({ user: '彩排观众' + (i + 1), text: samples[i % samples.length] }));
  }
  return event;
}

export function selectPeople(history, event) {
  const seen = new Set();
  const people = [];
  const countdown = at => at >= event.zero - event.count * 1000 && at < event.zero;
  for (const priority of [true, false]) {
    for (const { key, at, user, text } of history) {
      if (at < event.zero - event.minutes * 60000 || at >= event.zero + 6000 ||
          seen.has(key) || countdown(at) !== priority) continue;
      seen.add(key);
      people.push({ user, text });
      if (people.length === event.limit) return people;
    }
  }
  return people;
}

export function createNewYear({ saved = {}, now = Date.now, save, blocked }) {
  let event = saved.event ?? null;
  let history = (saved.history ?? []).filter(item => !blocked(item.text));
  let dirty = history.length !== (saved.history?.length ?? 0);
  function prune() {
    const cutoff = now() - hour;
    // Keep the full lookback available through the six-second review grace period.
    const oldest = event && !event.people && event.zero <= now() ? event.zero - hour : cutoff;
    while (history.length && history.at(-1).at < oldest) {
      history.pop();
      dirty = true;
    }
  }
  function tick() {
    prune();
    if (!event) return false;
    if (now() >= event.end) event = null;
    else if (event.crowd && !event.people && now() >= event.zero + 6000) {
      event.people = selectPeople(history, event);
    } else return false;
    dirty = true;
    return true;
  }
  function collecting() {
    return Boolean(event?.crowd && now() >= event.start && now() < event.zero + 6000);
  }
  function reserved(seconds = 0) {
    return Boolean(event && now() < event.end && now() + seconds * 1000 >= event.start);
  }
  function flush(force = false) {
    if (dirty || force) {
      dirty = true;
      save({ event, history });
      dirty = false;
    }
  }
  function configure(input, remaining) {
    tick();
    if (input.cancel) {
      if (input.cancel !== event?.id) throw new Error('预约已变更，请刷新确认');
    } else if (event) throw new Error('已有预约，请先取消');
    const next = input.cancel ? null : program(input, now());
    if (next && next.start < now() + remaining) throw new Error('当前轮次尚未播完，请推迟预约');
    save({ event: next, history });
    event = next;
    dirty = false;
  }
  function record({ user, text }, userId, at) {
    const key = createHash('sha256').update(userId || 'name:' + user).digest('hex');
    history.unshift({ user, text, key, at });
    history.sort((a, b) => b.at - a.at);
    history.length = Math.min(history.length, 500);
    dirty = true;
  }
  function snapshot(nickname) {
    if (!event) return null;
    const people = event.people ?? (event.crowd && reserved() ? selectPeople(history, event) : null);
    return { ...event, locked: Boolean(event.people),
      people: nickname ? people : people?.map(({ text }) => ({ text, user: '' })) ?? null };
  }
  return { tick, flush, record, configure, reserved, collecting, snapshot, scheduled: () => Boolean(event) };
}
