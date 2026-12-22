import { maskTokens } from '../model/mask.js';
import type { FileDiff, Hunk, Text } from './types.js';

const MAX_TEXT = 60_000;
const MAX_DIFF_LINES = 3000;

type Obj = Record<string, any>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Colours and cursor moves, which mean nothing outside a terminal. */
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

export function textFor(s: string, max = MAX_TEXT): Text {
  const clean = maskTokens(s.replace(ANSI, '').replace(/\r\n/g, '\n'));
  if (clean.length <= max) return { text: clean, cut: 0 };
  // Never end in the middle of a character outside the basic plane.
  const end = /[\uD800-\uDBFF]/.test(clean[max - 1]!) ? max - 1 : max;
  return { text: clean.slice(0, end), cut: clean.length - end };
}

/** Text parts of a message's content, whether it is a string or a list. */
export function textParts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((c) => isObj(c) && typeof c.text === 'string').map((c) => c.text as string);
}

/** A tool's arguments as text a person can read: one `name: value` per line, long values on their own lines. */
export function argsText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (!isObj(v)) return JSON.stringify(v, null, 2) ?? '';
  return Object.entries(v).map(([k, x]) => {
    const s = typeof x === 'string' ? x : JSON.stringify(x, null, 2) ?? '';
    return s.includes('\n') ? `${k}:\n${s}` : `${k}: ${s}`;
  }).join('\n');
}

export function fileDiff(path: string, op: FileDiff['op'], hunks: Hunk[], movedTo: string | null = null): FileDiff {
  let left = MAX_DIFF_LINES;
  let cut = 0;
  const kept: Hunk[] = [];
  for (const h of hunks) {
    const lines = h.lines.slice(0, left);
    cut += h.lines.length - lines.length;
    left -= lines.length;
    if (lines.length > 0) kept.push({ ...h, lines: lines.map((l) => maskTokens(l.replace(/\r$/, ''))) });
  }
  return { path, movedTo, op, hunks: kept, cut };
}

/** A new file is one hunk of added lines. */
export function createdHunks(content: string): Hunk[] {
  if (content === '') return [];
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return [{ oldStart: 0, newStart: 1, lines: lines.map((l) => '+' + l) }];
}

/** Reads `@@ -a,b +c,d @@` hunks. Text without a header is one hunk from line 1. */
export function parseUnified(diff: string): Hunk[] {
  const out: Hunk[] = [];
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const l of lines) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (m) { out.push({ oldStart: Number(m[1]), newStart: Number(m[2]), lines: [] }); continue; }
    if (out.length === 0) {
      if (l.startsWith('--- ') || l.startsWith('+++ ') || l.startsWith('diff ') || l.startsWith('index ')) continue;
      out.push({ oldStart: 1, newStart: 1, lines: [] });
    }
    if (/^[ +-]/.test(l)) out.at(-1)!.lines.push(l);
    else if (l === '') out.at(-1)!.lines.push(' ');
  }
  return out.filter((h) => h.lines.length > 0);
}
