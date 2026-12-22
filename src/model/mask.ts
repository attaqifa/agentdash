const PATTERNS: Array<[RegExp, string]> = [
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

/** Shapes that are always a credential: headers, known key prefixes and a password inside a URL. */
const CERTAIN = [0, 1, 2, 3, 4, 6].map((i) => PATTERNS[i]!);

/**
 * Masks only what is certainly a credential, for text read from a log on demand. The wider patterns
 * above would rewrite ordinary code in a diff, such as `key = value`.
 */
export function maskTokens(s: string): string {
  let out = s;
  for (const [re, rep] of CERTAIN) out = out.replace(re, rep);
  return out;
}

/** The first non-empty line, trimmed, masked, cut to max characters. */
export function firstLine(text: string, max = 80): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
  return Array.from(maskSecrets(line)).slice(0, max).join('');
}
