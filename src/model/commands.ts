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

function segments(cmd: string): string[][] {
  return cmd
    .split(/&&|\|\||;|\|/)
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
