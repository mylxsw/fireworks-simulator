import { createHash, randomUUID } from 'node:crypto';

const hour = 3600_000;
const range = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const line = value => typeof value === 'string' && value.trim() && Array.from(value).length <= 18 && !/[\u0000-\u001f]/.test(value);

export const countdownPresets = {
  custom: { name: '自定义', opening: '这一刻，与你分享', invitation: '一起倒数吧', title: '美好如约而至',
    ending: '愿此刻的星光', closing: '照亮每一段旅程', year: false },
  birthday: { name: '生日', opening: '今天，你是主角', invitation: '闭上眼睛，许个愿吧', title: '生日快乐',
    ending: '愿你岁岁有欢喜', closing: '年年都自在', year: false },
  holiday: { name: '节日', opening: '今夜，烟花为你而开', invitation: '一起庆祝吧', title: '节日快乐',
    ending: '愿你与牵挂的人', closing: '常相聚，常欢喜', year: false },
  christmas: { name: '圣诞节', opening: '今晚，星光为你亮起', invitation: '一起点亮圣诞夜', title: '圣诞快乐',
    ending: '愿你心里有暖意', closing: '身边有想见的人', year: false },
  springFestival: { name: '春节', opening: '新春到，灯火暖', invitation: '一起迎新春', title: '春节快乐',
    ending: '愿家人平安', closing: '愿日子红火', year: false },
  midAutumn: { name: '中秋节', opening: '月亮圆了，想念近了', invitation: '一起看月亮，看烟花', title: '中秋快乐',
    ending: '愿所念的人都平安', closing: '愿下一次相聚如约而至', year: false },
  newYear: { name: '跨年', opening: '这一年，辛苦了。', invitation: '一起迎接新的一年', title: '新年快乐',
    ending: '愿我们所有人的愿望', closing: '都能在新的一年实现', year: true },
};

// Bookings made before scene selection existed were all New Year shows.
function countdownCopy(input) {
  const preset = input.preset === undefined ? 'newYear' : input.preset;
  if (typeof preset !== 'string' || !Object.hasOwn(countdownPresets, preset)) throw new Error('未知倒计时场景');
  const defaults = countdownPresets[preset];
  const result = { preset };
  for (const key of ['opening', 'invitation', 'title', 'ending', 'closing']) {
    const value = input[key] === undefined ? defaults[key] : input[key];
    if (!line(value)) throw new Error('每行祝福请填写 1–18 个字');
    result[key] = value.trim();
  }
  const subtitle = input.subtitle ?? '';
  if (subtitle !== '' && !line(subtitle)) throw new Error('副标题最多 18 个字');
  result.subtitle = subtitle.trim();
  return result;
}

export function program(input, now, rehearsal = false) {
  const copy = countdownCopy(input);
  const { target, lead, count, year = countdownPresets[copy.preset].year, crowd, limit, minutes, duration } = input;
  if (!range(count, 3, 30) || !range(lead, 0, 30) || !range(limit, 1, 100) ||
      !range(minutes, 1, 60) || !range(duration, 8, 20) ||
      typeof year !== 'boolean' || typeof crowd !== 'boolean' || !range(target, 1, 8640000000000000)) {
    throw new Error('请检查倒计时时间与参数范围');
  }
  const zero = rehearsal ? now + (input.short ? 5 : count + 5) * 1000 : target - lead * 1000;
  const start = zero - (count + 5) * 1000;
  if (!rehearsal && start <= now) throw new Error('时间太近，请留出倒计时、提前量和 5 秒开场');
  const end = zero + (crowd ? 15 + duration : 12) * 1000;
  const event = { id: randomUUID(), target, lead, count, ...copy,
    year, crowd, limit, minutes, duration, zero, start, end, people: null };
  if (rehearsal) {
    const samples = copy.preset === 'birthday'
      ? ['生日快乐', '永远开心', '愿你天天有惊喜', '所愿皆成', '健康快乐', '愿你一路有光']
      : ['愿家人健康', '万事顺意', '平安喜乐', '所愿皆成', '天天开心', '愿你一路有光'];
    event.people = Array.from({ length: crowd && [10, 50, 100].includes(input.samples) ? input.samples : 0 },
      (_, i) => ({ user: '彩排观众' + (i + 1), text: samples[i % samples.length] }));
  }
  return event;
}

export function selectPeople(history, event, includeAttribution = false) {
  const seen = new Set();
  const people = [];
  const countdown = at => at >= event.zero - event.count * 1000 && at < event.zero;
  for (const priority of [true, false]) {
    for (const { key, at, user, text, attribution } of history) {
      if (at < event.zero - event.minutes * 60000 || at >= event.zero + 6000 ||
          seen.has(key) || countdown(at) !== priority) continue;
      seen.add(key);
      people.push({ user, text, ...(includeAttribution && attribution ? { attribution } : {}) });
      if (people.length === event.limit) return people;
    }
  }
  return people;
}

export function createNewYear({ saved = {}, now = Date.now, save, blocked }) {
  let event = saved.event ?? null;
  if (event) {
    try {
      event = { ...event, ...countdownCopy(event) };
    } catch {
      console.warn('[倒计时] 预约文案无法读取，已停用该预约');
      event = null;
    }
  }
  let history = (saved.history ?? []).filter(item => !blocked(item.text));
  let dirty = Boolean(saved.event && !event) || history.length !== (saved.history?.length ?? 0);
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
      event.people = selectPeople(history, event, true);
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
  function record({ user, text, attribution }, userId, at) {
    const key = createHash('sha256').update(userId || 'name:' + user).digest('hex');
    history.unshift({ user, text, key, at, ...(attribution ? { attribution } : {}) });
    history.sort((a, b) => b.at - a.at);
    history.length = Math.min(history.length, 500);
    dirty = true;
  }
  function snapshot(nickname) {
    if (!event) return null;
    const people = event.people ?? (event.crowd && reserved() ? selectPeople(history, event) : null);
    return { ...event, locked: Boolean(event.people),
      people: people?.map(({ text, user }) => ({ text, user: nickname ? user : '' })) ?? null };
  }
  return { tick, flush, record, configure, reserved, collecting, snapshot,
    lockedPeople: () => event?.people ?? [], scheduled: () => Boolean(event) };
}
