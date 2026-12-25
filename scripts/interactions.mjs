import { LIKE_SHELL_LIMIT, StyleBag } from '../shared/ambient.mjs';

// Rules are persisted. Counts, cooldowns and delivery buffers belong to one session.
export function validateRules(config, catalog, blocked) {
  if (!config || Object.keys(config).some(key => !['visible', 'rules', 'fanTrio', 'collect', 'guideIds'].includes(key)) || ('collect' in config && typeof config.collect !== 'boolean') || ('fanTrio' in config && typeof config.fanTrio !== 'boolean') || typeof config.visible !== 'boolean' || !Array.isArray(config.rules) || config.rules.length > 40) return false;
  if ('guideIds' in config && (!Array.isArray(config.guideIds) || config.guideIds.length > 43 ||
      new Set(config.guideIds).size !== config.guideIds.length || !config.guideIds.every(id =>
        typeof id === 'string' && /^(blessing|fan-blessing|gift-note|rule:[\w-]{1,64})$/.test(id)))) return false;
  const ids = new Set();
  let fallback = false;
  for (const r of config.rules) {
    if (!r || Object.keys(r).some(key => !['id', 'type', 'enabled', 'every', 'cooldown', 'action', 'mode', 'pool', 'match', 'words', 'audience', 'unit', 'min', 'max', 'copies'].includes(key)) ||
        typeof r.id !== 'string' || !/^[\w-]{1,64}$/.test(r.id) || ids.has(r.id) ||
        !['chat', 'like', 'gift', 'follow'].includes(r.type) || typeof r.enabled !== 'boolean' ||
        !Number.isInteger(r.every) || r.every < 1 || r.every > 1000000 ||
        !Number.isInteger(r.cooldown) || r.cooldown < 0 || r.cooldown > 3600 ||
        (!['ambient', 'show'].includes(r.action) && !(r.type === 'gift' && r.action === 'tribute' && catalog.tribute && r.pool?.length === 1)) || !['single', 'full'].includes(r.mode) ||
        !Array.isArray(r.pool) || !r.pool.length || new Set(r.pool).size !== r.pool.length ||
        !r.pool.every(id => catalog[r.action].some(item => item.id === id)) ||
        !['equals', 'contains', 'fallback', 'price'].includes(r.match) || !Array.isArray(r.words) ||
        r.words.length > 10 || !r.words.every(w => typeof w === 'string' && w.trim() === w &&
          w.length > 0 && w.length <= (r.type === 'gift' ? 128 : 40) && !blocked(w)) ||
        (r.type === 'gift' && r.words.length !== (['price', 'fallback'].includes(r.match) ? 0 : 1)) ||
        (r.type === 'chat' && (!r.words.length || r.every !== 1))) return false;
    if (r.audience !== undefined && !['all', 'fans', 'others'].includes(r.audience)) return false;
    if (r.type === 'follow' && (r.words.length || (r.audience && r.audience !== 'all'))) return false;
    if (r.match === 'price') {
      if (r.type !== 'gift' || r.every !== 1 || !['fen', 'diamond'].includes(r.unit) ||
          !Number.isSafeInteger(r.min) || r.min < 1 ||
          (r.max !== null && (!Number.isSafeInteger(r.max) || r.max < r.min)) ||
          !Number.isInteger(r.copies) || r.copies < 1 || r.copies > (r.action === 'ambient' ? 12 : 1)) return false;
      if (r.enabled && config.rules.some(o => o && o !== r && o.enabled && o.match === 'price' &&
          o.unit === r.unit && (o.audience ?? 'all') === (r.audience ?? 'all') &&
          o.min <= (r.max ?? Infinity) && r.min <= (o.max ?? Infinity))) return false;
    } else if (['unit', 'min', 'max', 'copies'].some(k => k in r)) return false;
    if (r.match === 'fallback') {
      if (fallback || r.type !== 'gift' || r.action === 'show' || r.every !== 1) return false;
      fallback = true;
    }
    ids.add(r.id);
  }
  return true;
}

function effectName(r, catalog) {
  return r.pool.length > 1 ? (r.action === 'show' ? '随机特效' : '随机小烟花')
    : catalog[r.action].find(item => item.id === r.pool[0]).name;
}

export function describeGuideRule(r, catalog) {
  const trigger = r.type === 'like' ? (r.every === 1 ? '点赞' : '满 ' + r.every + ' 赞')
    : r.type === 'follow' ? (r.every === 1 ? '关注主播' : '全场每新增 ' + r.every + ' 位关注')
    : r.type === 'gift' ? '送「' + r.words[0] + '」' + (r.every > 1 ? '（全场每满 ' + r.every + ' 份）' : '')
    : (r.match === 'contains' ? '弹幕包含' : '发') + r.words.map(word => '「' + word + '」').join(' 或 ');
  const audience = r.audience === 'fans' ? '已关注 · ' : r.audience === 'others' ? '未关注 · ' : '';
  const ambientName = r.action === 'ambient' && r.pool.length === 1
    ? { butterfly: '蝴蝶烟花', snow: '雪花烟花' }[r.pool[0]]
    : undefined;
  return { trigger: audience + trigger, effect: ambientName ?? effectName(r, catalog) };
}

export function describe(r, catalog, count = 0) {
  const trigger = r.type === 'like' ? (r.every === 1 ? '点赞' : '每累计 ' + r.every + ' 赞')
    : r.type === 'follow' ? (r.every === 1 ? '关注主播' : '每新增 ' + r.every + ' 位关注')
    : r.match === 'price' ? '礼物单价 ' + r.min + (r.max === null ? ' 以上' : '–' + r.max) + (r.unit === 'fen' ? ' 分' : ' 钻石')
    : r.match === 'fallback' ? '其他礼物'
    : r.type === 'gift' ? '送出 ' + r.words[0] + ' × ' + r.every
    : (r.match === 'contains' ? '弹幕包含 ' : '发送 ') + r.words.join(' / ');
  const action = effectName(r, catalog);
  const audience = r.audience === 'fans' ? '已关注 · ' : r.audience === 'others' ? '未关注 · ' : '';
  return audience + trigger + ' → ' + action + (r.copies > 1 ? ' × ' + r.copies : '') + (r.every > 1 ? '  ' + count + '/' + r.every : '');
}

function matchesChatRule(rule, { text, keywordText }) {
  const candidates = keywordText && keywordText !== text ? [text, keywordText] : [text];
  return rule.words.some(word => {
    const keyword = word.replaceAll('[666]', '666');
    return candidates.some(candidate => rule.match === 'equals' ? candidate === keyword : candidate.includes(keyword));
  });
}

export function createSession(recordGift) {
  const rewarded = new Set();
  const followers = new Map();
  function status(user, reported) {
    return typeof reported === 'boolean' ? reported : followers.get(user);
  }
  const bags = new Map();
  const counts = new Map(), last = new Map(), groups = new Map();
  function delta(event, now) {
    if (!event.group || event.type !== 'gift') return event.count;
    const key = JSON.stringify([event.user, event.giftId || event.name, event.group]);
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
    if (event.type === 'follow') {
      if (!event.user || typeof event.following !== 'boolean') return null;
      if (followers.size >= 50000 && !followers.has(event.user)) return null;
      followers.set(event.user, event.following);
      if (!event.following || rewarded.has(event.user)) return null;
      rewarded.add(event.user);
    }
    const amount = delta(event, now);
    if (!amount) return null;
    if (gift && event.source) recordGift?.(event, amount);
    const following = status(event.user, event.following);
    const eligible = rules.filter(r => r.enabled && r.type === event.type &&
      (!r.audience || r.audience === 'all' || following === (r.audience === 'fans')));
    // Resolve before cooldown and queue admission. More specific audiences win ties.
    let selected;
    if (gift) {
      let best = 0;
      for (const r of eligible) {
        const rank = r.match === 'fallback' ? 1 : r.match === 'price'
          ? (r.unit === event.unit && event.price >= r.min && (r.max === null || event.price <= r.max) ? 2 : 0)
          : r.words[0] === event.giftId ? 4 : r.words[0] === event.name ? 3 : 0;
        const score = rank * 2 + (r.audience && r.audience !== 'all' ? 1 : 0);
        if (rank && score > best) { selected = r; best = score; }
      }
    }
    let matched = 0, fired = 0, attempted = false;
    const notes = new Set();
    for (const r of eligible) {
      if (r.type === 'chat' && !matchesChatRule(r, event)) continue;
      if (gift && r !== selected) continue;
      matched++;
      const total = (counts.get(r.id) || 0) + amount;
      counts.set(r.id, total % r.every);
      const times = Math.floor(total / r.every);
      if (!times) { notes.add('累计 ' + total + '/' + r.every); continue; }
      if (now - (last.get(r.id) ?? -Infinity) < r.cooldown * 1000) { notes.add('冷却中'); continue; }
      const limit = r.action === 'show' ? 2 : r.type === 'like' ? LIKE_SHELL_LIMIT : 12;
      const n = gift && r.action !== 'ambient' ? 1 : Math.min((r.cooldown ? 1 : times) * (r.copies ?? 1), limit);
      if (r.action === 'ambient' && !bags.has(r.id)) bags.set(r.id, new StyleBag());
      const bag = bags.get(r.id);
      for (let i = 0; i < n; i++) {
        attempted = true;
        const failure = emit(r, bag?.peek(r.pool) ?? r.pool[Math.floor(Math.random() * r.pool.length)], amount);
        if (failure) { notes.add(failure); break; }
        bag?.take();
        last.set(r.id, now);
        fired++;
      }
      if (times * (r.copies ?? 1) > n) notes.add(gift ? '连送合并致谢' : '密集触发已合并');
    }
    // A threshold or cooldown governs the upgrade, never the base thank-you.
    if (gift && !attempted && eligible.some(r => r.action !== 'ambient')) {
      const failure = emit({ action: 'tribute', minimum: true }, 'single', amount);
      if (failure) notes.add(failure);
      else fired++;
      notes.add('基础致谢');
    }
    return matched || notes.size ? { ok: true, interaction: true, matched, fired,
      message: ['命中 ' + matched + ' 条规则，触发 ' + fired + ' 次', ...notes].join(' · ') } : null;
  }
  return { counts, last, bags, process, status };
}
