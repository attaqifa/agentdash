import { createHmac, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const ID_KEYS = new Set([
  'uuid', 'parentUuid', 'logicalParentUuid', 'leafUuid', 'sessionId', 'session_id', 'promptId',
  'requestId', 'agentId', 'id', 'tool_use_id', 'sourceToolAssistantUUID', 'messageId', 'turn_id',
  'thread_id', 'agent_thread_id', 'parent_thread_id', 'call_id', 'process_id',
]);

const ENUM_KEYS = new Set([
  'type', 'subtype', 'role', 'stop_reason', 'entrypoint', 'model', 'requestedModel', 'error', 'status',
  'kind', 'trigger', 'rateLimitType', 'turnOrigin', 'promptSource', 'permissionMode', 'userType',
  'originator', 'source', 'phase', 'effort', 'approval_policy', 'service_tier', 'speed', 'severity',
  'group', 'overageStatus', 'version', 'cli_version', 'model_provider', 'timestamp', 'reason',
  'plan_type', 'limit_id', 'collaboration_mode_kind', 'server',
]);
const ENUM_VALUE = /^[\w.:<>-]{1,64}$/;
const NAME_KEYS = new Set(['name', 'tool']);
const NAME_VALUE = /^(mcp__[\w-]+__[\w-]+|[A-Z][A-Za-z]+|[a-z_]+)$/;
const ID_PREFIXES = ['toolu_', 'msg_', 'req_', 'call_', 'agent-'];

const COMMAND_WORDS = new Set(
  ('npm pnpm yarn bun npx test run vitest jest pytest python python3 go cargo dotnet mvn gradle ./gradlew ' +
    'rspec phpunit deno node --test git commit status diff log add push pull checkout bash sh pwsh powershell ' +
    '-lc -c -Command cat ls rg grep sed head tail echo cd && || |').split(' '),
);

/** Keys that look like identifiers stay; any other key is free text and is masked. */
const PLAIN_KEY = /^[A-Za-z_$][\w$.-]*$/;
const keyOf = (k: string): string => (PLAIN_KEY.test(k) ? k : maskText(k));

const TAG = /<\/?[a-z][a-z0-9_-]*>/g;
const EXT = /\.[A-Za-z0-9]{1,5}$/;
const BASE64 = /^[A-Za-z0-9+/=\s]+$/;

/** Maps letters and digits to x / X / 0; everything else stays. Non-ASCII letters are masked too. */
function maskChars(s: string): string {
  return s.replace(/\p{L}|\p{N}/gu, (c) => (/\p{N}/u.test(c) ? '0' : /\p{Lu}|\p{Lt}/u.test(c) ? 'X' : 'x'));
}

function maskSegment(seg: string): string {
  const ext = EXT.exec(seg);
  if (ext) return maskChars(seg.slice(0, ext.index)) + ext[0];
  return maskChars(seg);
}

function maskToken(tok: string): string {
  if (COMMAND_WORDS.has(tok)) return tok;
  let out = '';
  let last = 0;
  for (const m of tok.matchAll(TAG)) {
    out += maskSegment(tok.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + maskSegment(tok.slice(last));
}

function maskLine(line: string): string {
  if (line.startsWith('@@')) return line;
  let head = '';
  const exit = /^Exit code \d+/.exec(line) ?? /^\[Request interrupted by user[a-z ]*\]?/.exec(line);
  if (exit) {
    head = exit[0];
    line = line.slice(head.length);
  }
  return head + line.split(/(\s+)/).map((p, i) => (i % 2 === 1 ? p : maskToken(p))).join('');
}

export function maskText(s: string): string {
  if (s.length > 2000 && BASE64.test(s)) return 'AAAA';
  return s.split('\n').map(maskLine).join('\n');
}

export function createAnonymizer(salt: string = randomBytes(16).toString('hex')): { line(raw: string): string } {
  const ids = new Map<string, string>();

  function pseudonym(value: string): string {
    const known = ids.get(value);
    if (known) return known;
    const prefix = ID_PREFIXES.find((p) => value.startsWith(p)) ?? '';
    const rest = value.slice(prefix.length);
    let hex = '';
    let counter = 0;
    while (hex.length < rest.length) {
      hex += createHmac('sha256', salt).update(`${counter++}:${value}`).digest('hex');
    }
    let i = 0;
    const out = prefix + rest.replace(/[A-Za-z0-9]/g, () => hex[i++]!);
    ids.set(value, out);
    return out;
  }

  function walk(v: unknown, key: string | undefined): unknown {
    if (typeof v === 'string') {
      if (key !== undefined && ID_KEYS.has(key)) return pseudonym(v);
      if (key !== undefined && ENUM_KEYS.has(key) && ENUM_VALUE.test(v) && !/[\\/]/.test(v)) return v;
      if (key !== undefined && NAME_KEYS.has(key) && NAME_VALUE.test(v)) return v;
      return maskText(v);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, undefined));
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) out[keyOf(k)] = walk(val, k);
      return out;
    }
    return v;
  }

  function walkChanges(v: unknown): unknown {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return walk(v, 'changes');
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[maskText(k)] = walk(val, undefined);
    return out;
  }

  function walkTop(v: unknown, key: string | undefined): unknown {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) out[keyOf(k)] = k === 'changes' ? walkChanges(val) : walkTop(val, k);
      return out;
    }
    if (Array.isArray(v)) return v.map((x) => walkTop(x, undefined));
    return walk(v, key);
  }

  return {
    line(raw: string): string {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return maskText(raw);
      }
      return JSON.stringify(walkTop(parsed, undefined));
    },
  };
}

export async function anonymizeFile(inPath: string, outPath: string, anon = createAnonymizer()): Promise<{ lines: number }> {
  const out: string[] = [];
  const rl = createInterface({ input: createReadStream(inPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const raw of rl) {
    if (raw.trim() === '') continue;
    out.push(anon.line(raw));
  }
  await writeFile(outPath, out.length ? out.join('\n') + '\n' : '');
  return { lines: out.length };
}

/** Anonymizes several files with one salt, so an id keeps one pseudonym across them. */
export async function anonymizeFiles(pairs: [string, string][]): Promise<{ lines: number }> {
  const anon = createAnonymizer();
  let lines = 0;
  for (const [inPath, outPath] of pairs) lines += (await anonymizeFile(inPath, outPath, anon)).lines;
  return { lines };
}
