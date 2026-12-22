/** Quiet stretches longer than this are folded, the same limit as active time. */
export const GAP_MS = 300_000;
const BREAK_PX = 30;
/** Folds never take more than this share of the width. */
const BREAK_SHARE = 0.3;
const MIN_STRETCH_PX = 4;

export type Interval = [from: number, to: number];
export interface Part { from: number; to: number; x0: number; x1: number; fold: boolean }

/** A time axis that folds the quiet parts, so an hour of waiting does not hide a minute of work. */
export interface Scale {
  width: number;
  parts: Part[];
  x(t: number): number;
  t(x: number): number;
}

/** Joins intervals that touch or lie less than `gap` apart. */
export function stretches(intervals: Interval[], gap = GAP_MS): Interval[] {
  const out: Interval[] = [];
  for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from - last[1] <= gap) last[1] = Math.max(last[1], to);
    else out.push([from, Math.max(from, to)]);
  }
  return out;
}

/** Pixels per stretch: by length, but never less than the minimum. */
function shareOut(lengths: number[], width: number): number[] {
  const px = lengths.map(() => 0);
  const open = new Set(lengths.keys());
  const least = Math.min(MIN_STRETCH_PX, width / Math.max(1, lengths.length));
  let left = width;
  for (;;) {
    const total = [...open].reduce((n, i) => n + lengths[i]!, 0);
    const small = [...open].filter((i) => (total === 0 ? 0 : (lengths[i]! / total) * left) < least);
    if (small.length === 0 || small.length === open.size) {
      for (const i of open) px[i] = total === 0 ? left / open.size : (lengths[i]! / total) * left;
      return px;
    }
    for (const i of small) { px[i] = least; left -= least; open.delete(i); }
  }
}

export function buildScale(intervals: Interval[], width: number): Scale {
  const work = stretches(intervals);
  const folds = Math.max(0, work.length - 1);
  const fold = folds === 0 ? 0 : Math.min(BREAK_PX, (width * BREAK_SHARE) / folds);
  const px = shareOut(work.map(([a, b]) => b - a), Math.max(1, width - fold * folds));
  const parts: Part[] = [];
  let x = 0;
  work.forEach(([from, to], i) => {
    if (i > 0) {
      parts.push({ from: work[i - 1]![1], to: from, x0: x, x1: x + fold, fold: true });
      x += fold;
    }
    parts.push({ from, to, x0: x, x1: x + px[i]!, fold: false });
    x += px[i]!;
  });
  const between = (v: number, a: number, b: number, c: number, d: number) => (b === a ? c : c + ((v - a) / (b - a)) * (d - c));
  /** The part that holds v; times and pixels both rise from part to part. */
  const find = (v: number, end: (p: Part) => number): Part | undefined => {
    let lo = 0;
    let hi = parts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (end(parts[mid]!) < v) lo = mid + 1; else hi = mid;
    }
    return parts[lo];
  };
  return {
    width, parts,
    x(t) {
      const p = find(t, (q) => q.to);
      return p ? between(Math.min(p.to, Math.max(p.from, t)), p.from, p.to, p.x0, p.x1) : 0;
    },
    t(at) {
      const p = find(at, (q) => q.x1);
      return p ? between(Math.min(p.x1, Math.max(p.x0, at)), p.x0, p.x1, p.from, p.to) : 0;
    },
  };
}

const STEPS_MIN = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360];

/** Round clock times to label, at least `room` pixels apart. Each stretch also gets its own start. */
export function ticks(scale: Scale, room = 72): Array<{ t: number; x: number }> {
  const out: Array<{ t: number; x: number }> = [];
  const free = (x: number) => out.every((o) => Math.abs(o.x - x) >= room);
  for (const p of scale.parts) if (!p.fold && free(p.x0) && p.x0 + room * 0.6 <= scale.width) out.push({ t: p.from, x: p.x0 });
  for (const p of scale.parts) {
    if (p.fold || p.to === p.from) continue;
    const perMinute = ((p.x1 - p.x0) / (p.to - p.from)) * 60_000;
    const step = (STEPS_MIN.find((m) => m * perMinute >= room) ?? 720) * 60_000;
    const zone = new Date(p.from).getTimezoneOffset() * 60_000;
    for (let t = Math.ceil((p.from - zone) / step) * step + zone; t <= p.to; t += step) {
      const x = scale.x(t);
      if (free(x) && x + room * 0.6 <= scale.width) out.push({ t, x });
    }
  }
  return out.sort((a, b) => a.x - b.x);
}
