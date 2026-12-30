import fs from 'node:fs';
import path from 'node:path';
import { writeText } from './setup/json-file.js';
import { readSettings, writeSettings } from './settings.js';

/** Reference rates of the European Central Bank, new on every working day. Nothing about the user is sent along. */
const RATES_URL = 'https://api.frankfurter.dev/v1/latest?base=USD';
const EVERY_MS = 12 * 3_600_000;
const RETRY_MS = 3_600_000;
const LOOK_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

/** What one US dollar is worth, by currency code. */
interface Rates { date: string; fetchedAt: number; rates: Record<string, number> }

export interface CurrencyState {
  /** The currency that values are shown in. */
  code: string;
  /** What one US dollar is worth in it. */
  rate: number;
  /** The day the rates are from, as YYYY-MM-DD; null without rates. */
  date: string | null;
  online: boolean;
  /** Every currency that can be chosen. */
  codes: string[];
  problem: string | null;
}

export interface ExchangeRatesOptions { dataDir: string; now?: () => number; fetch?: typeof fetch }

/** The rates in a reply or in our own file, or null when it does not look like one. */
function parseRates(body: unknown): Omit<Rates, 'fetchedAt'> | null {
  const { base, date, rates } = (body ?? {}) as { base?: unknown; date?: unknown; rates?: unknown };
  if (base !== 'USD' || typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || typeof rates !== 'object' || rates === null) return null;
  const good = Object.entries(rates).filter((e): e is [string, number] => /^[A-Z]{3}$/.test(e[0]) && e[0] !== 'USD' && typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0);
  return good.length ? { date, rates: Object.fromEntries(good) } : null;
}

/** Exchange rates for showing US dollar values in another currency. Asks for new ones only while the user has that on; the last ones stay in use. */
export class ExchangeRates {
  private readonly now: () => number;
  private readonly fetch: typeof fetch;
  private readonly file: string;
  private known: Rates | null;
  private problem: string | null = null;
  private nextAt = 0;
  private asking: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly o: ExchangeRatesOptions) {
    this.now = o.now ?? Date.now;
    this.fetch = o.fetch ?? fetch;
    this.file = path.join(o.dataDir, 'rates.json');
    this.known = this.load();
  }

  state(): CurrencyState {
    const { code: wanted, online } = readSettings(this.o.dataDir).currency;
    const rate = this.known?.rates[wanted];
    return {
      code: rate === undefined ? 'USD' : wanted, rate: rate ?? 1, date: this.known?.date ?? null, online,
      codes: ['USD', ...Object.keys(this.known?.rates ?? {}).sort()], problem: online ? this.problem : null,
    };
  }

  /** False when there is no rate for that currency. */
  setCode(code: string): boolean {
    if (!this.state().codes.includes(code)) return false;
    writeSettings(this.o.dataDir, { currency: { ...readSettings(this.o.dataDir).currency, code } });
    return true;
  }

  /** Turning it on asks for the rates at once, and is done when they are there or could not be had. */
  async setOnline(online: boolean): Promise<void> {
    writeSettings(this.o.dataDir, { currency: { ...readSettings(this.o.dataDir).currency, online } });
    this.nextAt = 0;
    this.problem = null;
    await this.tick();
  }

  start(): void {
    void this.tick();
    this.timer = setInterval(() => { void this.tick(); }, LOOK_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** Asks for new rates when it is on and the last ones are old. Never throws. */
  tick(): Promise<void> {
    if (this.asking) return this.asking;
    const age = this.known ? this.now() - this.known.fetchedAt : Infinity;
    if (!this.online() || this.now() < this.nextAt || (age >= 0 && age < EVERY_MS)) return Promise.resolve();
    this.asking = this.ask()
      .catch(() => { this.failed('the rates could not be saved'); })
      .finally(() => { this.asking = null; });
    return this.asking;
  }

  private online(): boolean {
    return !this.stopped && readSettings(this.o.dataDir).currency.online;
  }

  private async ask(): Promise<void> {
    let body: unknown;
    try {
      const res = await this.fetch(RATES_URL, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
      if (res.status !== 200) return this.failed(`the rate service answered ${res.status}`);
      body = await res.json();
    } catch {
      return this.failed('the rate service could not be reached or read');
    }
    if (!this.online()) return;
    const found = parseRates(body);
    if (!found) return this.failed('the answer of the rate service was not understood');
    this.known = { ...found, fetchedAt: this.now() };
    this.problem = null;
    writeText(this.file, JSON.stringify({ base: 'USD', ...this.known }) + '\n');
  }

  private failed(problem: string): void {
    this.problem = problem;
    this.nextAt = this.now() + RETRY_MS;
  }

  private load(): Rates | null {
    try {
      const body = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { fetchedAt?: unknown } | null;
      const found = parseRates(body);
      return found && { ...found, fetchedAt: typeof body?.fetchedAt === 'number' ? body.fetchedAt : 0 };
    } catch {
      return null;
    }
  }
}
