import type { Db } from '../db/db.js';
import { sessionRows, type SessionRow, type StatusOf } from './session.js';
import { waitsOf, type Wait } from './marks.js';

const GAP_MS = 300_000;

export interface Lane {
  session: SessionRow;
  /** Stretches of work: events with no gap over 5 minutes, the same rule as active time. */
  work: Array<[number, number]>;
  prompts: number[];
  failures: number[];
  /** Permission and input requests, as far as they were observed. */
  waits: Wait[];
}

/** One lane per session with activity in [start, end), the most recent last event first. */
export function dayLanes(db: Db, start: number, end: number, now: number, statusOf: StatusOf): Lane[] {
  const ids = (db.prepare('SELECT id FROM session WHERE last_event_ms >= ? AND start_ms < ? ORDER BY last_event_ms DESC, id')
    .all(start, end) as Array<{ id: string }>).map((r) => r.id);
  const times = db.prepare(`
      SELECT start_ms AS t FROM prompt WHERE session_id = ?1 UNION SELECT end_ms FROM prompt WHERE session_id = ?1
      UNION SELECT start_ms FROM step WHERE session_id = ?1 UNION SELECT end_ms FROM step WHERE session_id = ?1
      UNION SELECT at_ms FROM usage WHERE session_id = ?1 ORDER BY t`);
  const prompts = db.prepare('SELECT start_ms AS t FROM prompt WHERE session_id = ? AND start_ms >= ? AND start_ms < ? ORDER BY start_ms');
  const failures = db.prepare("SELECT end_ms AS t FROM step WHERE session_id = ? AND result = 'failed' AND end_ms >= ? AND end_ms < ? ORDER BY end_ms");
  const list = (rows: unknown[]) => (rows as Array<{ t: number }>).map((r) => r.t);
  const lanes: Lane[] = [];
  for (const session of sessionRows(db, ids, statusOf)) {
    const work: Array<[number, number]> = [];
    for (const { t } of times.all(session.id) as Array<{ t: number | null }>) {
      if (t === null || t < start || t >= end) continue;
      const last = work.at(-1);
      if (last && t - last[1] <= GAP_MS) last[1] = t;
      else work.push([t, t]);
    }
    if (work.length === 0) continue; // it was open over the whole day, but did nothing
    lanes.push({
      session, work, prompts: list(prompts.all(session.id, start, end)), failures: list(failures.all(session.id, start, end)),
      waits: waitsOf(db, session.id, now, session.status).filter((w) => w.from < end && (w.to ?? now) >= start),
    });
  }
  return lanes;
}
