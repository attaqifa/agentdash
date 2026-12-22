const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "38s", "4m 12s", "1h 42m", "2d 4h". Under a second: "0.4s". */
export function duration(ms: number): string {
  if (ms < SECOND) return ms <= 0 ? '0s' : `${(Math.max(1, Math.round(ms / 100)) / 10).toFixed(1)}s`;
  if (ms < MINUTE) return `${Math.floor(ms / SECOND)}s`;
  if (ms < HOUR) return pair(ms, MINUTE, 'm', SECOND, 's');
  if (ms < DAY) return pair(ms, HOUR, 'h', MINUTE, 'm');
  return pair(ms, DAY, 'd', HOUR, 'h');
}

function pair(ms: number, big: number, bigName: string, small: number, smallName: string): string {
  const b = Math.floor(ms / big);
  const s = Math.floor((ms % big) / small);
  return s === 0 ? `${b}${bigName}` : `${b}${bigName} ${s}${smallName}`;
}

/** One unit only: "12m ago", "just now". */
export function ago(ms: number): string {
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ago`;
  return `${Math.floor(ms / DAY)}d ago`;
}

/** Large counts, short: 942, 12.4k, 3.1M. */
export function short(n: number): string {
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']] as const) {
    if (n >= size * 0.9995) {
      const v = n / size;
      return `${v >= 99.95 ? Math.round(v) : v.toFixed(1)}${unit}`;
    }
  }
  return String(Math.round(n));
}

const whole = new Intl.NumberFormat('en-US');
export const count = (n: number) => whole.format(n);
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export function usd(n: number): string {
  if (n > 0 && n < 0.01) return '<$0.01';
  return n < 1000 ? `$${n.toFixed(2)}` : `$${count(Math.round(n))}`;
}

export function percent(fraction: number): string {
  const p = fraction * 100;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const timeSeconds = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
export const clock = (ms: number) => time.format(ms);
export const clockSeconds = (ms: number) => timeSeconds.format(ms);

/** Local midnight before `ms`. */
export function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "Today", "Yesterday", "Friday 18 December", and the year when it is not this one. */
export function dayName(ms: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(ms)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (new Date(ms).getFullYear() !== new Date(now).getFullYear()) return dayMonthYear.format(ms);
  return `${weekday.format(ms)} ${dayMonth.format(ms)}`;
}

/** A moment, with only as much of the date as it needs: "14:02", "yesterday 14:02", "Friday 14:02", "18 December". */
export function moment(ms: number, now: number): string {
  const days = Math.round((dayStart(ms) - dayStart(now)) / DAY);
  if (days === 0) return clock(ms);
  if (days === -1) return `yesterday ${clock(ms)}`;
  if (days === 1) return `tomorrow ${clock(ms)}`;
  if (Math.abs(days) < 7) return `${weekday.format(ms)} ${clock(ms)}`;
  return new Date(ms).getFullYear() === new Date(now).getFullYear() ? dayMonth.format(ms) : dayMonthYear.format(ms);
}

const slashes = (p: string) => p.replaceAll('\\', '/');
export const baseName = (p: string) => slashes(p).replace(/\/+$/, '').split('/').at(-1) || p;
export const folderOf = (p: string) => slashes(p).split('/').slice(0, -1).join('/');

/** The path as seen from the project folder, or the whole path when it is somewhere else. */
export function within(path: string, root: string | null): string {
  const p = slashes(path);
  if (!root) return p;
  const r = slashes(root).replace(/\/+$/, '') + '/';
  const same = /^[a-z]:/i.test(r) ? p.toLowerCase().startsWith(r.toLowerCase()) : p.startsWith(r);
  return same ? p.slice(r.length) : p;
}
