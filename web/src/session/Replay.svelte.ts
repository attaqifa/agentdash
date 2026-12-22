import { busyTimes, marksOf, type SessionData } from '../flow/model.js';
import { buildScale } from '../flow/scale.js';

/** Seconds of the session per second of replay. */
export const SPEEDS: Array<[seconds: number, name: string]> = [[10, '10 s per second'], [60, '1 min per second'], [300, '5 min per second'], [1200, '20 min per second']];
const GOAL_S = 40;

/** Where the replay stands. `at` is null while the page shows the whole session. */
export class Replay {
  at = $state<number | null>(null);
  playing = $state(false);
  private picked = $state<number | null>(null);
  private readonly data: () => SessionData | null;
  private readonly now: () => number;

  /** The slider's axis: the same folds as the flow, 1000 units long. */
  readonly scale = $derived.by(() => {
    const d = this.data();
    return buildScale(d ? busyTimes(d, marksOf(d.steps, this.now(), false), this.now()) : [], 1000);
  });

  /** Until someone picks a speed, the one that shows the session in about forty seconds. */
  readonly speed = $derived.by(() => {
    if (this.picked !== null) return this.picked;
    const busy = Math.max(1, this.scale.parts.reduce((n, p) => n + (p.fold ? 0 : p.to - p.from), 0) / 1000);
    const off = (s: number) => Math.abs(Math.log(busy / s / GOAL_S));
    return SPEEDS.reduce((a, b) => (off(b[0]) < off(a[0]) ? b : a))[0];
  });

  constructor(data: () => SessionData | null, now: () => number) {
    this.data = data;
    this.now = now;
    $effect(() => {
      if (!this.playing) return;
      let last = performance.now();
      let frame = 0;
      const tick = (t: number) => {
        // Thirty steps a second look the same here and cost half.
        if (t - last >= 30) {
          this.forward((t - last) * this.speed);
          last = t;
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    });
  }

  get from(): number { return this.scale.parts[0]?.from ?? 0; }
  get to(): number { return this.scale.parts.at(-1)?.to ?? 0; }

  setSpeed(v: number): void { this.picked = v; }
  toggle(): void {
    if (!this.playing && (this.at === null || this.at >= this.to)) this.at = this.from;
    this.playing = !this.playing;
  }
  seek(t: number): void { this.at = Math.min(this.to, Math.max(this.from, t)); }
  leave(): void {
    this.playing = false;
    this.at = null;
  }

  /** Moves on, and jumps over the parts where nothing happened. */
  private forward(ms: number): void {
    let t = (this.at ?? this.from) + ms;
    const fold = this.scale.parts.find((p) => p.fold && t > p.from && t < p.to);
    if (fold) t = fold.to;
    if (t >= this.to) {
      this.at = this.to;
      this.playing = false;
    } else this.at = t;
  }
}
