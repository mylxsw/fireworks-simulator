import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const PAGE_SIZE = 50;
const DAY = 86400_000;
const SOURCES = ['chat', 'like', 'gift', 'follow', 'member', 'operator', 'simulation', 'warmup', 'countdown'];

export function reportFilters(params, now = Date.now()) {
  const from = Number(params.get('from') ?? now - DAY);
  const to = Number(params.get('to') ?? now + 1);
  const page = Number(params.get('page') ?? 1);
  const source = params.get('source') || '';
  const room = params.get('room') || '';
  const viewer = (params.get('viewer') || '').trim().slice(0, 80);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || to - from > 31 * DAY ||
      !Number.isSafeInteger(page) || page < 1 || page > 100000 || (source && !SOURCES.includes(source)) ||
      (room && room !== 'local' && !/^\d{6,25}$/.test(room))) return null;
  return { from, to, page, source, room, viewer };
}

export function openLiveAnalytics(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o750 });
  const db = new DatabaseSync(join(directory, 'live-analytics.sqlite'));
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS effects (
        id TEXT PRIMARY KEY,
        effect TEXT NOT NULL,
        source TEXT NOT NULL,
        room TEXT NOT NULL,
        viewer TEXT NOT NULL,
        actor TEXT NOT NULL,
        detail TEXT NOT NULL,
        triggered_at INTEGER NOT NULL,
        played_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS effects_time ON effects (triggered_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS effects_room_time ON effects (room, triggered_at DESC, id DESC);
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  const insert = db.prepare(`
    INSERT INTO effects (id, effect, source, room, viewer, actor, detail, triggered_at, played_at)
    VALUES ($id, $effect, $source, $room, $viewer, $actor, $detail, $at, $played)
    ON CONFLICT(id) DO UPDATE SET effect = excluded.effect, viewer = excluded.viewer, detail = excluded.detail
    WHERE effects.played_at IS NULL AND excluded.played_at IS NULL
  `);
  const markPlayed = db.prepare('UPDATE effects SET played_at = ? WHERE id = ? AND played_at IS NULL');

  function write(records, receipts = []) {
    if (!records.length && !receipts.length) return;
    const now = Date.now();
    db.exec('BEGIN');
    try {
      for (const { id, effect, source, room, viewer = '', actor = '', detail = '', at, played = null } of records) {
        insert.run({ $id: id, $effect: effect, $source: source, $room: room, $viewer: viewer, $actor: actor,
          $detail: detail, $at: at, $played: played });
      }
      for (const id of receipts) markPlayed.run(now, id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function report({ from, to, page, source, room, viewer }) {
    const conditions = ['triggered_at >= ?', 'triggered_at < ?'];
    const values = [from, to];
    if (source) { conditions.push('source = ?'); values.push(source); }
    if (room) { conditions.push('room = ?'); values.push(room === 'local' ? '' : room); }
    if (viewer) {
      conditions.push('(instr(lower(viewer), lower(?)) > 0 OR instr(actor, lower(?)) > 0)');
      values.push(viewer, viewer);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const counts = 'COUNT(*) AS triggered, COUNT(played_at) AS played';
    const summary = db.prepare(`SELECT ${counts}, COUNT(DISTINCT NULLIF(actor, '')) AS viewers FROM effects ${where}`).get(...values);
    const effects = db.prepare(`SELECT effect, ${counts} FROM effects ${where}
      GROUP BY effect ORDER BY triggered DESC, effect LIMIT 10`).all(...values);
    const viewers = db.prepare(`
      WITH ranked AS (
        SELECT actor, viewer, COUNT(*) OVER (PARTITION BY actor) AS triggered,
          COUNT(played_at) OVER (PARTITION BY actor) AS played,
          ROW_NUMBER() OVER (PARTITION BY actor ORDER BY (viewer <> '') DESC, triggered_at DESC, id DESC) AS rank
        FROM effects ${where} AND actor <> ''
      ) SELECT actor, viewer, triggered, played FROM ranked WHERE rank = 1 ORDER BY triggered DESC, actor LIMIT 10
    `).all(...values);
    const pages = Math.max(1, Math.ceil(summary.triggered / PAGE_SIZE));
    const current = Math.min(page, pages);
    const records = db.prepare(`SELECT effect, source, room, viewer, actor, detail,
      triggered_at AS at, played_at AS playedAt FROM effects ${where}
      ORDER BY triggered_at DESC, id DESC LIMIT ? OFFSET ?`).all(...values, PAGE_SIZE, (current - 1) * PAGE_SIZE);
    return { summary, effects, viewers, records, page: current, pages };
  }

  return { write, report, close: () => db.close() };
}
