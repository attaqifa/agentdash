import { maskSecrets } from '../model/mask.js';

const CONTEXT = 3;

/** A unified diff for reading, with secrets masked: settings files can hold tokens. */
export function unifiedDiff(file: string, before: string, after: string): string {
  const split = (s: string) => {
    const lines = s.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    return lines;
  };
  const a = split(before);
  const b = split(after);
  // Length of the longest common subsequence of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const rows: Array<{ mark: ' ' | '-' | '+'; text: string; i: number; j: number }> = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { rows.push({ mark: ' ', text: a[i]!, i, j }); i++; j++; }
    else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) { rows.push({ mark: '-', text: a[i]!, i, j }); i++; }
    else { rows.push({ mark: '+', text: b[j]!, i, j }); j++; }
  }
  const near = rows.map((_, k) => rows.slice(Math.max(0, k - CONTEXT), k + CONTEXT + 1).some((r) => r.mark !== ' '));
  const out = [`--- ${file}`, `+++ ${file}`];
  rows.forEach((r, k) => {
    if (!near[k]) return;
    if (k === 0 || !near[k - 1]) out.push(`@@ line ${r.j + 1} @@`);
    out.push(r.mark + maskSecrets(r.text));
  });
  return out.join('\n') + '\n';
}
