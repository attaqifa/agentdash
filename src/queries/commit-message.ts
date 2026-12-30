/** The ways a commit gets its message on a command line: a here-document, a PowerShell here-string, or a quoted text. */
const HERE = /^[^\n;&|]*?<<-?[ \t]*['"]?\w+['"]?[^\n]*\n[ \t]*([^\n]+)/;
const HERE_STRING = /^[^\n;&|]*?\s(?:-[a-zA-Z]*m|--message)[ =]*@['"]\r?\n([^\n]+)/;
const QUOTED = /^[^\n;&|]*?\s(?:-[a-zA-Z]*m|--message)[ =]*(?:"((?:[^"\\]|\\[^])*)"|'([^']*)')/;

/** The first line of every commit message in a command. Empty when the message is not in it, as with an editor or a file. */
export function commitSubjects(command: string): string[] {
  const out: string[] = [];
  for (const m of command.matchAll(/\bgit\b[^\n;&|]*?\scommit\b/g)) {
    const rest = command.slice(m.index + m[0].length);
    const quoted = QUOTED.exec(rest);
    const text = HERE_STRING.exec(rest)?.[1] ?? (quoted && !/^\$\(/.test(quoted[1] ?? '') ? quoted[1]?.replace(/\\(["\\$`])/g, '$1') ?? quoted[2] : HERE.exec(rest)?.[1]);
    const line = text?.trim().split(/\r?\n/)[0]!.trim();
    if (line && !out.includes(line)) out.push(line.length > 140 ? `${line.slice(0, 139)}…` : line);
  }
  return out;
}

/** How many commits a command made. One command can make several; one without a message in it made one. */
export const commitsIn = (command: string | null): number => Math.max(1, commitSubjects(command ?? '').length);
