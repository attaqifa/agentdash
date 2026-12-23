const TEST_STARTS = new RegExp(
  '^(?:' +
    [
      'npm test', 'npm run test\\S*', 'pnpm test', 'pnpm run test\\S*', 'yarn test', 'bun test',
      'npx vitest', 'vitest', 'npx jest', 'jest', 'pytest', 'python -m pytest', 'python3 -m pytest',
      'go test', 'cargo test', 'dotnet test', 'mvn test', 'gradle test', '\\./gradlew test', 'rspec',
      'phpunit', 'deno test', 'node --test',
    ].join('|') +
    ')(?:\\s|$)',
);

/** Text fed to a command is not a command: `cat > a.sh <<'EOF' … EOF` runs none of its lines. */
const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g;

const HERE_STRING = /@(['"])[ \t]*\n[\s\S]*?\n\1@/g;

/** Drops comments and takes the separators out of quoted text, so that a commit message is not split into commands. A script given to a shell stays as it is. */
function unquoted(cmd: string): string {
  let out = '';
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (c === '\\' && /['"#]/.test(cmd[i + 1] ?? '')) { out += c + cmd[++i]!; continue; }
    if (c === '#' && /(?:^|\s)$/.test(out.slice(-1))) {
      while (i + 1 < cmd.length && cmd[i + 1] !== '\n') i++;
      continue;
    }
    if (c !== '"' && c !== "'") { out += c; continue; }
    let end = i + 1;
    while (end < cmd.length && cmd[end] !== c) end += c === '"' && (cmd[end] === '\\' || cmd[end] === '`') ? 2 : 1;
    if (end >= cmd.length) { out += c; continue; }
    const text = cmd.slice(i, end + 1);
    out += /\s-(?:l?c|Command)\s+$/i.test(out.slice(-20)) ? text : text.replace(/[&|;\n]/g, ' ');
    i = end;
  }
  return out;
}

function segments(cmd: string): string[][] {
  return unquoted(cmd.replace(/\r\n/g, '\n').replace(HEREDOC, '$3\n').replace(HERE_STRING, ' '))
    .split(/&&|\|\||;|\||\n/)
    .map((seg) => seg.trim().split(/\s+/).filter(Boolean))
    .map((words) => {
      let i = 0;
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
      return words.slice(i);
    })
    .filter((w) => w.length > 0);
}

export function isTestCommand(cmd: string): boolean {
  return segments(cmd).some((words) => TEST_STARTS.test(words.join(' ')));
}

export type CheckFamily = 'test' | 'types' | 'lint' | 'build';
const CHECKS: Array<[CheckFamily, RegExp]> = [
  ['types', /^(?:(?:npx|pnpm|yarn|bunx) )?(?:tsc|vue-tsc|svelte-check|mypy|pyright|phpstan)\b|^(?:npm|pnpm|yarn|bun) (?:run )?type-?check\b/],
  ['lint', /^(?:(?:npx|pnpm|yarn|bunx) )?(?:eslint|biome|oxlint|pint|ruff)\b|^(?:npm|pnpm|yarn|bun) (?:run )?lint\b/],
  ['build', /^(?:npm|pnpm|yarn|bun) (?:run )?build\b|^(?:npx )?(?:vite|next) build\b|^(?:cargo|go|dotnet|gradle|\.\/gradlew) build\b/],
];

/** Every check a command runs, tests first. `npm run typecheck && npm test` runs two. */
export function checksOf(cmd: string): CheckFamily[] {
  const lines = segments(cmd).map((words) => words.join(' '));
  return [...(isTestCommand(cmd) ? ['test' as const] : []), ...CHECKS.filter(([, re]) => lines.some((l) => re.test(l))).map(([f]) => f)];
}

export function isGitCommit(cmd: string): boolean {
  return segments(cmd).some((words) => {
    if (!/^git(?:\.exe)?$/.test(words[0]!)) return false;
    for (let i = 1; i < words.length; i++) {
      const w = words[i]!;
      if (w === '-C' || w === '-c') {
        i++;
        continue;
      }
      if (w.startsWith('-')) continue;
      return w === 'commit';
    }
    return false;
  });
}

const FAILED_SUMMARY = [
  /^\s*(?:Test Files|Tests|Test Suites:|Tests:)\s+(?:\d+ \w+[ ,|]+)*[1-9]\d* failed\b/m, // vitest, jest
  /^\s*(?:#|ℹ) fail [1-9]\d*\s*$/m, // node --test
  /^=*\s*(?:\d+ \w+, )*[1-9]\d* (?:failed|errors?)\b.* in [\d.]+s/m, // pytest
  /^\s+[1-9]\d* failed\s*$/m, // playwright
  /^test result: FAILED\./m, // cargo
  /^--- FAIL: /m, // go
  /^\d+ examples?, [1-9]\d* failures?/m, // rspec
];
const ANSI = /\u001b\[[0-9;]*m/g;

/**
 * True when a test runner's own summary reports failures. The exit code alone is not enough:
 * agents often run `npm test | tail`, which exits 0 whatever the tests did.
 */
export function reportsTestFailure(output: string): boolean {
  const text = output.replace(ANSI, '');
  return FAILED_SUMMARY.some((re) => re.test(text));
}

const SHELLS = /^(?:bash|sh|zsh|pwsh|powershell)(?:\.exe)?$/i;

/** The text to show for a Codex command: the script for `[shell, -lc, script]`, else the joined argv. */
export function codexCommandText(command: string | string[]): string {
  if (typeof command === 'string') return command;
  if (command.length === 3) {
    const [shell, flag, script] = command as [string, string, string];
    const base = shell.split(/[\\/]/).pop() ?? shell;
    if (SHELLS.test(base) && (flag === '-lc' || flag === '-c' || flag === '-Command')) return script;
  }
  return command.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ');
}
