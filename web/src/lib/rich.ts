/** The small part of Markdown that agents write, as data. Nothing here ever becomes HTML text. */
export type Inline = { kind: 'text' | 'code' | 'strong' | 'em'; text: string } | { kind: 'link'; text: string; href: string };
export type Block =
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'heading'; content: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; rows: Inline[][][] };

const INLINE = /(`+)(.+?)\1(?!`)|\*\*(.+?)\*\*|(?<![\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w*])|\[([^\]]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    if (m[2] !== undefined) out.push({ kind: 'code', text: m[2].replace(/^ (.+) $/, '$1') });
    else if (m[3] !== undefined) out.push({ kind: 'strong', text: m[3].replace(/^`(.+)`$/, '$1') });
    else if (m[4] !== undefined) out.push({ kind: 'em', text: m[4] });
    // Only web links are followed; a file path in link form is shown as its text.
    else if (/^https?:\/\//i.test(m[6]!)) out.push({ kind: 'link', text: m[5]!, href: m[6]! });
    else out.push({ kind: 'code', text: m[5]! });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

const ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => inline(c.trim()));

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replaceAll('\r', '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const body: string[] = [];
      while (++i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i]!);
      out.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    if (line.trim() === '' || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) { out.push({ kind: 'heading', content: inline(heading[1]!) }); continue; }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      const rows = [cells(line)];
      i++;
      while (i + 1 < lines.length && lines[i + 1]!.includes('|')) rows.push(cells(lines[++i]!));
      out.push({ kind: 'table', rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const items: string[] = [item[2]!];
      while (i + 1 < lines.length && lines[i + 1]!.trim() !== '') {
        const next = ITEM.exec(lines[i + 1]!);
        if (next) items.push(next[2]!);
        else if (/^\s+\S/.test(lines[i + 1]!)) items[items.length - 1] += ` ${lines[i + 1]!.trim()}`;
        else break;
        i++;
      }
      out.push({ kind: 'list', ordered: item[1] !== undefined, items: items.map(inline) });
      continue;
    }
    const para = [line];
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== '' && !/^\s*(?:`{3,}|~{3,}|#{1,6}\s)/.test(lines[i + 1]!) && !ITEM.test(lines[i + 1]!)) para.push(lines[++i]!);
    out.push({ kind: 'paragraph', lines: para.map((l) => inline(l.replace(/^\s*>\s?/, ''))) });
  }
  return out;
}
