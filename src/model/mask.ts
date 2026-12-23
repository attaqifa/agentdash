/** A private key: up to its last line, or as far as its lines go when the end was cut off. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,20000}?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|(?:(?:\s|\\[rn])*(?:\d+[\u2192\t:])?[+\- ]?[A-Za-z0-9+/=]{16,})*)/g;
const PATTERNS: Array<[RegExp, string]> = [
  [PRIVATE_KEY, '[masked]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[masked]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[masked]'],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '[masked]'],
  [/\bAIza[A-Za-z0-9_-]{35}/g, '[masked]'],
  [/\bBearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer [masked]'],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '[masked]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[masked]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[masked]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[masked]'],
  [/\bBasic\s+[A-Za-z0-9+\/=]{8,}/g, 'Basic [masked]'],
  [/(:\/\/[^\s:@\/]+:)[^\s@\/]+@/g, '$1[masked]@'],
  [/(\s-u\s+[^\s:]+:)\S+/g, '$1[masked]'],
  [/(--?[A-Za-z0-9_-]*(?:key|token|secret|password|passwd|pwd)(?:=|\s+))("[^"]*"|'[^']*'|[^\s&"'-][^\s&"']*)/gi, '$1[masked]'],
  [/\b([A-Za-z0-9_.-]*(?:key|token|secret|password|passwd|pwd))(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&"']+)/gi, '$1$2[masked]'],
];

/** Masks tokens, Bearer headers and key=value secrets. Every text column passes through this. */
export function maskSecrets(s: string): string {
  let out = s;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

/** Masks the secrets that go over several lines, for text whose lines are masked one by one after this. */
export const maskBlocks = (s: string): string => s.replace(PRIVATE_KEY, '[masked]');

/** What the user typed, without the blocks a harness wraps around it. The text itself when nothing else is left. */
export function ownWords(text: string): string {
  // The Codex app lists attached files above what was typed.
  const typed = /^\s*# Files (?:mentioned|pasted) by the user:[\s\S]*?\n## My request[^\n]*:[ \t]*\n([\s\S]*\S)/.exec(text);
  if (typed) return typed[1]!;
  if (!text.trimStart().startsWith('<')) return text;
  const command = /<command-name>([^<]+)<\/command-name>/.exec(text);
  if (command) return command[1]!;
  const out = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ').replace(/<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?>/g, ' ');
  return out.trim() === '' ? text : out;
}

/** The first non-empty line, trimmed, masked, cut to max characters. */
export function firstLine(text: string, max = 80): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
  return Array.from(maskSecrets(line)).slice(0, max).join('');
}
