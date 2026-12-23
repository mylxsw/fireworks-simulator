import { LIKE_SHELL_LIMIT, StyleBag } from '../shared/ambient.mjs';

// Rules are persisted. Counts, cooldowns and delivery buffers belong to one session.
export function validateRules(config, catalog, blocked) {
  if (!config || Object.keys(config).some(key => !['visible', 'rules'].includes(key)) || typeof config.visible !== 'boolean' || !Array.isArray(config.rules) || config.rules.length > 40) return false;
  const ids = new Set();
  let fallback = false;
  for (const r of config.rules) {
    if (!r || Object.keys(r).some(key => !['id', 'type', 'enabled', 'every', 'cooldown', 'action', 'mode', 'pool', 'match', 'words'].includes(key)) ||
        typeof r.id !== 'string' || !/^[\w-]{1,64}$/.test(r.id) || ids.has(r.id) ||
        !['chat', 'like', 'gift'].includes(r.type) || typeof r.enabled !== 'boolean' ||
        !Number.isInteger(r.every) || r.every < 1 || r.every > 1000000 ||
        !Number.isInteger(r.cooldown) || r.cooldown < 0 || r.cooldown > 3600 ||
        !['ambient', 'show'].includes(r.action) || !['single', 'full'].includes(r.mode) ||
        !Array.isArray(r.pool) || !r.pool.length || new Set(r.pool).size !== r.pool.length ||
        !r.pool.every(id => catalog[r.action].some(item => item.id === id)) ||
        !['equals', 'contains', 'fallback'].includes(r.match) || !Array.isArray(r.words) ||
        r.words.length > 10 || !r.words.every(w => typeof w === 'string' && w.trim() === w &&
          w.length > 0 && w.length <= (r.type === 'gift' ? 128 : 40) && !blocked(w)) ||
        (r.type === 'gift' && r.words.length !== (r.match === 'fallback' ? 0 : 1)) ||
        (r.type === 'chat' && (!r.words.length || r.every !== 1))) return false;
    if (r.match === 'fallback') {
      if (fallback || r.type !== 'gift' || r.action !== 'ambient' || r.every !== 1) return false;
      fallback = true;
    }
    ids.add(r.id);
  }
  return true;
}

export function describe(r, catalog, count = 0) {
  const trigger = r.type === 'like' ? (r.every === 1 ? '点赞' : '每累计 ' + r.every + ' 赞')
    : r.match === 'fallback' ? '其他礼物'
    : r.type === 'gift' ? '送出 ' + r.words[0] + ' × ' + r.every
    : (r.match === 'contains' ? '弹幕包含 ' : '发送 ') + r.words.join(' / ');
  const action = r.pool.length > 1 ? (r.action === 'show' ? '随机特效' : '随机小烟花')
    : catalog[r.action].find(item => item.id === r.pool[0]).name;
  return trigger + ' → ' + action + (r.every > 1 ? '  ' + count + '/' + r.every : '');
}

export function createSession() {
  const bags = new Map();
  const counts = new Map(), last = new Map(), groups = new Map();
  function delta(event, now) {
    if (!event.group || event.type !== 'gift') return event.count;
    const key = JSON.stringify([event.user, event.giftId, event.group]);
    const prev = groups.get(key);
    const old = prev && now - prev.at < 600000 ? prev.count : 0;
    if (event.count <= old) return 0;
    groups.delete(key);
    if (groups.size >= 4096) groups.delete(groups.keys().next().value);
    groups.set(key, { count: event.count, at: now });
    return event.count - old;
  }
  function process(rules, event, emit, now = Date.now()) {
    if (!Number.isSafeInteger(event.count) || event.count <= 0 || event.count > 1000000) return null;
    const gift = event.type === 'gift';
    if (gift && !event.giftId && !event.name) return null;
    const exact = r => r.enabled && r.type === 'gift' && r.match !== 'fallback' &&
      (r.words[0] === event.giftId || r.words[0] === event.name);
    // A threshold, cooldown or full queue never turns a known gift into a fallback.
    const specific = gift && rules.some(exact);
    const amount = delta(event, now);
    if (!amount) return null;
    let matched = 0, fired = 0;
    const notes = new Set();
    for (const r of rules) {
      if (!r.enabled || r.type !== event.type) continue;
      if (r.type === 'chat' && !r.words.some(w => r.match === 'equals' ? event.text === w : event.text.includes(w))) continue;
      if (gift && (specific ? !exact(r) : r.match !== 'fallback')) continue;
      matched++;
      const total = (counts.get(r.id) || 0) + amount;
      counts.set(r.id, total % r.every);
      const times = Math.floor(total / r.every);
      if (!times) { notes.add('累计 ' + total + '/' + r.every); continue; }
      if (now - (last.get(r.id) ?? -Infinity) < r.cooldown * 1000) { notes.add('冷却中'); continue; }
      const limit = r.action === 'show' ? 2 : r.type === 'like' ? LIKE_SHELL_LIMIT : 12;
      const n = Math.min(r.cooldown ? 1 : times, limit);
      if (r.action === 'ambient' && !bags.has(r.id)) bags.set(r.id, new StyleBag());
      const bag = bags.get(r.id);
      for (let i = 0; i < n; i++) {
        const failure = emit(r, bag?.peek(r.pool) ?? r.pool[Math.floor(Math.random() * r.pool.length)]);
        if (failure) { notes.add(failure); break; }
        bag?.take();
        last.set(r.id, now);
        fired++;
      }
      if (times > n) notes.add('密集触发已合并');
    }
    return matched ? { ok: true, interaction: true, matched, fired,
      message: ['命中 ' + matched + ' 条规则，触发 ' + fired + ' 次', ...notes].join(' · ') } : null;
  }
  return { counts, last, bags, process };
}
