/** Reads the part of TOML that settings files use. Dates stay text. Throws on what it does not understand. */
export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable { [key: string]: TomlValue }

const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
const table = (): TomlTable => Object.create(null) as TomlTable;
const isTable = (v: unknown): v is TomlTable => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseToml(text: string): TomlTable {
  const s = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  let i = 0;
  const fail = (): never => { throw new Error(`line ${s.slice(0, i).split('\n').length} is not understood`); };
  /** Skips blanks; with `lines` also comments and line ends. */
  function skip(lines: boolean): void {
    for (;;) {
      if (s[i] === ' ' || s[i] === '\t' || (lines && s[i] === '\n')) i++;
      else if (lines && s[i] === '#') while (i < s.length && s[i] !== '\n') i++;
      else return;
    }
  }
  function endOfLine(): void {
    skip(false);
    if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++;
    if (i < s.length && s[i] !== '\n') fail();
    i++;
  }
  function string(): string {
    const q = s[i]!;
    const long = s.startsWith(q.repeat(3), i);
    i += long ? 3 : 1;
    if (long && s[i] === '\n') i++;
    let out = '';
    for (;;) {
      if (i >= s.length || (!long && s[i] === '\n')) fail();
      if (long ? s.startsWith(q.repeat(3), i) : s[i] === q) {
        i += long ? 3 : 1;
        // Up to two quotes may stand right before the closing ones.
        while (long && s[i] === q) { out += q; i++; }
        return out;
      }
      if (q === '"' && s[i] === '\\') {
        const c = s[i + 1]!;
        const hex = c === 'x' ? 2 : c === 'u' ? 4 : c === 'U' ? 8 : 0;
        if (hex) {
          const code = Number.parseInt(s.slice(i + 2, i + 2 + hex), 16);
          if (!(code <= 0x10ffff)) fail();
          out += String.fromCodePoint(code);
          i += 2 + hex;
        } else if (c in ESCAPES) { out += ESCAPES[c]; i += 2; }
        else if (long && /^\\[ \t]*\n/.test(s.slice(i, i + 200))) { i++; while (/\s/.test(s[i] ?? '')) i++; }
        else fail();
      } else out += s[i++];
    }
  }
  function key(): string[] {
    const out: string[] = [];
    for (;;) {
      skip(false);
      if (s[i] === '"' || s[i] === "'") out.push(string());
      else {
        const bare = /^[A-Za-z0-9_-]+/.exec(s.slice(i, i + 300))?.[0] ?? fail();
        out.push(bare);
        i += bare.length;
      }
      skip(false);
      if (s[i] !== '.') return out;
      i++;
    }
  }
  /** The table at the path, made where it is missing. In a list of tables, the last one. */
  function at(from: TomlTable, path: string[]): TomlTable {
    let t = from;
    for (const k of path) {
      const next = (t[k] ??= table());
      const v = Array.isArray(next) ? next.at(-1) : next;
      if (!isTable(v)) return fail();
      t = v;
    }
    return t;
  }
  function pair(into: TomlTable): void {
    const k = key();
    if (s[i] !== '=') fail();
    i++;
    skip(false);
    at(into, k.slice(0, -1))[k.at(-1)!] = value();
  }
  function value(): TomlValue {
    const c = s[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') {
      i++;
      const out: TomlValue[] = [];
      for (;;) {
        skip(true);
        if (s[i] === ']') { i++; return out; }
        out.push(value());
        skip(true);
        if (s[i] === ',') i++;
        else if (s[i] !== ']') fail();
      }
    }
    if (c === '{') {
      i++;
      const out = table();
      for (;;) {
        skip(true);
        if (s[i] === '}') { i++; return out; }
        pair(out);
        skip(true);
        if (s[i] === ',') i++;
        else if (s[i] !== '}') fail();
      }
    }
    const word = /^[^\s,\]}#]+(?: \d\d:[^\s,\]}#]+)?/.exec(s.slice(i, i + 200))?.[0] ?? fail();
    i += word.length;
    if (word === 'true' || word === 'false') return word === 'true';
    const n = Number(word.replaceAll('_', '').replace(/^\+/, ''));
    if (Number.isFinite(n)) return n;
    if (!/^(?:\d{2,4}[-:]|[+-]?(?:inf|nan)$)/.test(word)) fail();
    return word;
  }

  const root = table();
  let here = root;
  for (;;) {
    skip(true);
    if (i >= s.length) return root;
    if (s[i] === '[') {
      const list = s[i + 1] === '[';
      i += list ? 2 : 1;
      const k = key();
      if (!s.startsWith(list ? ']]' : ']', i)) fail();
      i += list ? 2 : 1;
      if (list) {
        const parent = at(root, k.slice(0, -1));
        const all = (parent[k.at(-1)!] ??= []);
        if (!Array.isArray(all)) return fail();
        all.push(here = table());
      } else here = at(root, k);
    } else pair(here);
    endOfLine();
  }
}
