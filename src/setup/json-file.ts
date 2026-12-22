import fs from 'node:fs';

/** Where one JSON value sits in the text. A property's `start` is that of its key. */
interface Node { open: number; end: number; children: Array<{ key: string | number; start: number; node: Node }>; kind: 'object' | 'array' | 'scalar' }

/** Finds the position of every value. The text must already be valid JSON. */
function scan(text: string): Node {
  let i = 0;
  const space = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const string = () => { const from = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; return text.slice(from, i); };
  const value = (): Node => {
    space();
    const open = i;
    const c = text[i];
    if (c === '"') { string(); return { open, end: i, children: [], kind: 'scalar' }; }
    if (c !== '{' && c !== '[') { while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++; return { open, end: i, children: [], kind: 'scalar' }; }
    const close = c === '{' ? '}' : ']';
    const children: Node['children'] = [];
    i++;
    for (space(); text[i] !== close; space()) {
      if (text[i] === ',') { i++; continue; }
      const start = i;
      let key: string | number = children.length;
      if (c === '{') { key = JSON.parse(string()) as string; space(); i++; }
      children.push({ key, start, node: value() });
    }
    i++;
    return { open, end: i, children, kind: c === '{' ? 'object' : 'array' };
  };
  return value();
}

export type JsonPath = Array<string | number>;

/** A JSON file edited in place, so that formatting, BOM and line endings of everything else stay as they were. */
export class JsonText {
  private text: string;
  private readonly bom: string;
  private readonly eol: string;
  private readonly unit: string;

  /** Throws a SyntaxError when the text is not JSON. Empty text counts as an empty object. */
  constructor(raw: string) {
    this.bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = raw.slice(this.bom.length);
    this.eol = body.includes('\r\n') ? '\r\n' : '\n';
    this.unit = /\n([ \t]+)\S/.exec(body)?.[1] ?? '  ';
    this.text = body.trim() === '' ? `{}${this.eol}` : body;
    JSON.parse(this.text);
  }

  get value(): unknown {
    return JSON.parse(this.text);
  }

  toString(): string {
    return this.bom + this.text;
  }

  private find(path: JsonPath): Node {
    let node = scan(this.text);
    for (const key of path) {
      // With a repeated key the last one counts, as in JSON.parse.
      const child = node.children.findLast((c) => c.key === key);
      if (!child) throw new Error(`No ${path.join('.')} in this file`);
      node = child.node;
    }
    return node;
  }

  private write(from: number, to: number, s: string): void {
    this.text = this.text.slice(0, from) + s + this.text.slice(to);
  }

  private print(value: unknown, depth: number): string {
    return JSON.stringify(value, null, this.unit).split('\n').join(this.eol + this.unit.repeat(depth));
  }

  private insert(path: JsonPath, snippet: string): void {
    const node = this.find(path);
    const line = this.eol + this.unit.repeat(path.length + 1);
    const last = node.children.at(-1);
    if (last) this.write(last.node.end, last.node.end, `,${line}${snippet}`);
    else {
      const [open, close] = node.kind === 'object' ? ['{', '}'] : ['[', ']'];
      this.write(node.open, node.end, `${open}${line}${snippet}${this.eol}${this.unit.repeat(path.length)}${close}`);
    }
  }

  /** Adds an item at the end of the array at path. */
  append(path: JsonPath, value: unknown): void {
    this.insert(path, this.print(value, path.length + 1));
  }

  /** Replaces the value at path, or adds the property at the end of its object. */
  set(path: JsonPath, value: unknown): void {
    const parent = path.slice(0, -1);
    const key = path.at(-1)!;
    const child = this.find(parent).children.findLast((c) => c.key === key);
    if (child) this.write(child.node.open, child.node.end, this.print(value, path.length));
    else this.insert(parent, `${JSON.stringify(key)}: ${this.print(value, path.length)}`);
  }

  /** The text of the value at path, exactly as written. */
  raw(path: JsonPath): string {
    const node = this.find(path);
    return this.text.slice(node.open, node.end);
  }

  /** Puts back a value taken with raw(). */
  setRaw(path: JsonPath, raw: string): void {
    const node = this.find(path);
    this.write(node.open, node.end, raw);
    JSON.parse(this.text);
  }

  /** Cuts out the item or property at path, with the comma that joined it. */
  remove(path: JsonPath): void {
    const parent = this.find(path.slice(0, -1));
    const at = parent.children.findLastIndex((c) => c.key === path.at(-1));
    if (at < 0) return;
    const child = parent.children[at]!;
    const next = parent.children[at + 1];
    if (at > 0) this.write(parent.children[at - 1]!.node.end, child.node.end, '');
    else if (next) this.write(child.start, next.start, '');
    else this.write(parent.open + 1, parent.end - 1, '');
  }
}

/** The file's text, or null when there is no file. Throws when it is not UTF-8. */
export function readText(file: string): string | null {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

/** Replaces the file in one step: a crash leaves either the old text or the new one. Follows a symlink to its target. */
export function writeText(file: string, text: string): void {
  let target = file;
  let mode = 0o600;
  try {
    target = fs.realpathSync(file);
    mode = fs.statSync(target).mode;
  } catch { /* a new file */ }
  const temp = `${target}.agentdash-${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, text, { mode });
    fs.renameSync(temp, target);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}
