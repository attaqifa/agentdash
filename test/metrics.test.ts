import { it, expect, describe } from 'vitest';
import { activeMs, apiValueUsd } from '../src/metrics/basic.js';
import { elapsedFraction, projectLimit, attributeQuota, hasReadingNear } from '../src/metrics/quota.js';
import { lookup } from '../src/metrics/tables.js';
import { B, testTables } from './helpers.js';

const P = testTables.prices;
it('sums active time over gaps of five minutes or less', () => {
  expect(activeMs([410_000, 0, 60_000, 400_000, 60_000])).toBe(70_000);
  expect(activeMs([0, 300_000])).toBe(300_000);
  expect(activeMs([0, 300_001])).toBe(0);
  expect(activeMs([])).toBe(0);
});
it('prices tokens by model and refuses to guess', () => {
  const main = { model: 'claude-test-1', input: 60, output: 495, cacheRead: 145900, cacheWrite5m: 800, cacheWrite1h: 200 };
  const sub = { model: 'claude-test-haiku', input: 5, output: 85, cacheRead: 10100, cacheWrite5m: 100, cacheWrite1h: 0 };
  expect(apiValueUsd([main], P).usd).toBeCloseTo(0.092625, 9);
  expect(apiValueUsd([main, sub], P).usd).toBeCloseTo(0.09419, 9);
  expect(apiValueUsd([{ ...main, model: 'claude-test-1-20261201' }], P).usd).toBeCloseTo(0.092625, 9);
  expect(apiValueUsd([main, { ...sub, model: 'mystery-model' }], P)).toEqual({ usd: null, unpriced: ['mystery-model'] });
});
it('measures the elapsed part of a window', () => {
  expect(elapsedFraction(Date.parse('2026-12-01T13:00:00Z'), 'five_hour', Date.parse('2026-12-01T10:30:00Z'))).toBe(0.5);
});
describe('projectLimit', () => {
  const now = B;
  it('projects at the 30-minute rate', () => {
    expect(projectLimit([{ at: now - 1_800_000, pct: 40, resetsAt: now + 18_000_000 }, { at: now, pct: 46, resetsAt: now + 18_000_000 }], now)).toBe(now + 16_200_000);
  });
  it('returns null when the limit falls after the reset, the rate is flat, or the data is old', () => {
    expect(projectLimit([{ at: now - 1_800_000, pct: 40, resetsAt: now + 7_200_000 }, { at: now, pct: 46, resetsAt: now + 7_200_000 }], now)).toBeNull();
    // The same reset time, reported to the second by one source and to the millisecond by another.
    expect(projectLimit([{ at: now - 1_800_000, pct: 40, resetsAt: now + 18_000_321 }, { at: now, pct: 46, resetsAt: now + 18_000_000 }], now)).toBe(now + 16_200_000);
    expect(projectLimit([{ at: now - 60_000, pct: 46, resetsAt: now + 9e6 }, { at: now, pct: 46, resetsAt: now + 9e6 }], now)).toBeNull();
    expect(projectLimit([{ at: now - 4e6, pct: 10, resetsAt: now + 9e6 }, { at: now - 3e6, pct: 20, resetsAt: now + 9e6 }], now)).toBeNull();
  });
});
describe('attributeQuota', () => {
  const R = B + 18_000_000;
  it('gives one session the whole increase', () => {
    const r = attributeQuota([{ at: B, pct: 10, resetsAt: R }, { at: B + 60_000, pct: 12, resetsAt: R }],
      [{ key: 'A', group: 'A', at: B + 30_000, tokens: 100 }], 'five_hour');
    expect(r.byKey.get('A')).toEqual({ pct: 2, splitAcross: 1 });
  });
  it('splits overlapping sessions by token share', () => {
    const r = attributeQuota([{ at: B, pct: 10, resetsAt: R }, { at: B + 60_000, pct: 14, resetsAt: R }],
      [{ key: 'A', group: 'A', at: B + 10_000, tokens: 300 }, { key: 'B', group: 'B', at: B + 20_000, tokens: 100 }], 'five_hour');
    expect(r.byKey.get('A')).toEqual({ pct: 3, splitAcross: 2 });
    expect(r.byKey.get('B')).toEqual({ pct: 1, splitAcross: 2 });
  });
  it('treats a reset between readings as a new window', () => {
    const r = attributeQuota([{ at: B, pct: 80, resetsAt: B + 1000 }, { at: B + 120_000, pct: 5, resetsAt: B + 1000 + 18_000_000 }],
      [{ key: 'A', group: 'A', at: B + 500, tokens: 50 }, { key: 'A', group: 'A', at: B + 60_000, tokens: 50 }], 'five_hour');
    expect(r.byKey.get('A')).toEqual({ pct: 5, splitAcross: 1 }); // only usage after the new window started counts, and all of it is A's
  });
  it('keeps increases without indexed tokens unattributed', () => {
    const r = attributeQuota([{ at: B, pct: 10, resetsAt: R }, { at: B + 60_000, pct: 13, resetsAt: R }], [], 'five_hour');
    expect(r).toEqual({ byKey: new Map(), unattributed: 3 });
  });
  it('finds readings near a span end', () => {
    const rs = [{ at: B - 120_000, pct: 1, resetsAt: R }];
    expect(hasReadingNear(rs, B)).toBe(true);
    expect(hasReadingNear(rs, B + 1_200_000)).toBe(false);
  });
});
it('looks up dated model ids by their longest prefix', () => {
  const t = { 'gpt-5': 1, 'gpt-5-mini': 2 };
  expect(lookup(t, 'gpt-5')).toBe(1);
  expect(lookup(t, 'gpt-5-mini-2026-01-01')).toBe(2);
  expect(lookup(t, 'gpt-50')).toBeUndefined();
});
it('prices the Codex models seen in real logs', async () => {
  const { bundledTables } = await import('../src/metrics/tables.js');
  const p = bundledTables().prices;
  expect(p['gpt-6.1-sol']).toMatchObject({ input: 2, output: 10, cacheRead: 0.1 });
  expect(p['gpt-6.2-astra']).toMatchObject({ input: 8, output: 40, cacheRead: 0.4 });
});
