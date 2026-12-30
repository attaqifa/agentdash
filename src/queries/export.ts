import type { Db } from '../db/db.js';
import { PLAIN_FORMAT, type TableFormat } from '../win.js';
import type { Tables } from '../metrics/tables.js';
import { listSessions, type SessionFilter } from './session.js';
import { dayKey, usageView } from './usage.js';

type Cell = string | number | null;

/** One value. A text that a spreadsheet would run as a formula gets a ' in front: titles come from prompts. */
function cell(v: Cell, f: TableFormat): string {
  if (v === null) return '';
  if (typeof v === 'number') return String(v).replace('.', f.decimal);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /["\r\n]/.test(s) || s.includes(f.separator) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Text that Excel, LibreOffice and Google Sheets open as a table. The mark at the start tells Excel it is UTF-8. */
export const csv = (rows: Cell[][], f: TableFormat = PLAIN_FORMAT): Buffer => Buffer.from('\uFEFF' + rows.map((r) => r.map((v) => cell(v, f)).join(f.separator) + '\r\n').join(''), 'utf8');

const minutes = (ms: number) => Math.round(ms / 6000) / 10;
/** Local time, in a form every spreadsheet reads as a date. */
const when = (t: number | null) => {
  if (t === null) return null;
  const d = new Date(t);
  return `${dayKey(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Every session the filter lets through, in the order of the list. */
export function sessionsCsv(db: Db, f: SessionFilter, tables: Tables, format?: TableFormat): Buffer {
  const { sessions } = listSessions(db, { ...f, limit: -1, offset: 0 }, tables);
  return csv([
    ['Session', 'Agent', 'Title', 'Project', 'Branch', 'Model', 'Started', 'Last activity', 'Work (minutes)', 'Prompts', 'Steps', 'Steps failed', 'Tokens',
      'API value (USD)', 'Lines added', 'Lines removed', 'Test runs', 'Test runs failed'],
    ...sessions.map((s): Cell[] => [
      s.id.slice(s.id.indexOf(':') + 1), s.harness, s.title, s.project, s.branch, s.model, when(s.startMs), when(s.lastEventMs), minutes(s.activeMs),
      s.prompts, s.steps, s.stepsFailed, s.tokens, s.apiValueUsd.value === null ? null : Math.round(s.apiValueUsd.value * 100) / 100,
      s.linesAdded, s.linesRemoved, s.testsRun, s.testsFailed]),
  ], format);
}

/** One line per day, as on the Usage screen. */
export function daysCsv(db: Db, now: number, count: number, tables: Tables, format?: TableFormat): Buffer {
  return csv([
    ['Day', 'Claude work (minutes)', 'Codex work (minutes)', 'OpenCode work (minutes)', 'Claude tokens', 'Codex tokens', 'OpenCode tokens', 'Prompts', 'Lines added', 'Lines removed', 'Test runs', 'Test runs failed'],
    ...usageView(db, now, count, tables).days.map((d): Cell[] => [
      d.day, minutes(d.activeMs.claude), minutes(d.activeMs.codex), minutes(d.activeMs.opencode), d.tokens.claude, d.tokens.codex, d.tokens.opencode, d.prompts, d.linesAdded, d.linesRemoved, d.testsRun, d.testsFailed]),
  ], format);
}
