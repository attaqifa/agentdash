# agentdash

A dashboard for your Claude Code and Codex sessions. It runs on your own computer, reads the logs that both tools already write, and shows which agent is working, which one waits for you, and what each session did.

You do not start your agents through it. Keep using Claude Code and Codex the way you do now, in a terminal or in their desktop apps, and leave agentdash open in a browser tab.

## What it shows

| Screen | What you see |
| --- | --- |
| **Overview** | Everything at a glance: who needs your OK or asked a question, who is working and on what, which answers you have not read yet, how much quota is left and which sessions used it, and today against your average day. Below that a timeline of the last hours, every project with its uncommitted work, commits and last test result, and sessions that stopped before they were done, each with the command that resumes it. |
| **Sessions** | All sessions found in the logs, with search. |
| **A session** | The conversation, every step, the changed files and the commands with their results. You can replay it from the start, jump to the next failed check, and copy the command that resumes it. |
| **Recap** | A day or a week: what got done in each project with its commit messages, what was left hanging, how long agents waited for you, and conversations worth splitting up. You can copy it as text. |
| **Usage** | Work time, tokens, API value and checks per day, and quota where it is known. |
| **Settings** | Appearance, notifications, the limits for alerts (an agent without a sign of life, a command that keeps failing, a context that is almost full, a quota that runs out), Claude quota, the conversation archive, and which folders agentdash reads. |

Press `Ctrl K` or `/` anywhere to search sessions and actions. The other keys are listed in Settings.

**API value** is what the tokens would cost at the public list price. It is not a bill, and on a subscription you do not pay it.

## Install

You need [Node.js](https://nodejs.org) 22.15 or newer. agentdash has no other runtime dependencies.

Download the `.tgz` file from the [latest release](https://github.com/attaqifa/agentdash/releases/latest) and install it:

```sh
npm install -g ./attaqifa-agentdash-0.1.0.tgz
```

To update, do the same with the file of the newer release, then start agentdash again.

### From source

```sh
git clone https://github.com/attaqifa/agentdash.git
cd agentdash
npm ci
npm run build
npm install -g .
```

The last command links `agentdash` to this folder, so keep the folder. To update, run `git pull`, `npm ci` and `npm run build` in it.

## Use

```sh
agentdash
```

This starts the dashboard and opens it in your browser. The first start reads all your logs, which can take a while; sessions appear as it goes. Stop it with `Ctrl C`.

| Command | What it does |
| --- | --- |
| `agentdash` | Start the dashboard. `--port <n>` uses another port for one run, `--no-open` does not open the browser. |
| `agentdash index` | Read the logs once and exit. |
| `agentdash setup` | Connect Codex and Claude Code, see below. |
| `agentdash anonymize <in> <out>` | Write a copy of a log file with the same shape and the text replaced, for bug reports. Look through the copy before you share it. |
| `agentdash help` | Show all commands and options. |

Open the dashboard with the address that `agentdash` prints. It contains a token, and your browser remembers it afterwards.

## Optional setup

agentdash works without any setup. Three things need a change in the settings of Codex or Claude Code:

```sh
agentdash setup
```

| Option | What you get | File it changes |
| --- | --- | --- |
| `--codex-hooks` | See when Codex waits for your permission. Without it, such a session looks like it is still working. | `~/.codex/hooks.json` |
| `--claude-statusline` | See your Claude quota, for sessions in a terminal. A status line you already have keeps working. | `~/.claude/settings.json` |
| `--claude-retention` | Claude Code keeps its session history for 365 days. | `~/.claude/settings.json` |

Setup shows each change as a diff and asks before it writes. It saves a copy of the old file first, in `~/.agentdash/backups`. Use `--dry-run` to only look, and `--remove` to take the hooks and the status line out again. `--remove` leaves the 365 days as they are, because a lower number would make Claude Code delete old sessions.

Codex skips new hooks until you trust them: open `/hooks` in the Codex CLI, or Settings > Hooks in the desktop app.

## Privacy

- The server listens on `127.0.0.1` only, and every request needs the token.
- agentdash sends nothing to the internet, with one exception that is off until you turn it on: asking Anthropic for your Claude quota. Read the next section first.
- It only reads the folders of Claude Code and Codex. It writes there only when you run `agentdash setup`.
- Its own data is in `~/.agentdash`: an index of your sessions, the conversation archive, the settings and the token. The index and the archive contain text from your prompts, commands and answers, so treat that folder like the logs themselves. To start over, stop agentdash, run `agentdash setup --remove` if you used setup, and delete the folder. The next start builds a new index from the logs that still exist; conversations that were only in the archive are gone for good.
- The archive (`archive.db`) is a compressed copy of every log, kept because Claude Code deletes its logs after a while. Pictures and full copies of files are left out. It is on by default; you can turn it off in Settings, which keeps the copies made so far.
- Known kinds of secrets, such as API keys, tokens, passwords in commands and private keys, are masked before anything is stored or shown. This works by pattern, so an unusual secret can slip through. Keep that in mind before you share a screenshot.

### Asking Anthropic for your Claude quota

Claude Code does not write its quota to its logs. In Settings you can let agentdash read Claude's saved login and ask Anthropic directly, every five minutes while Claude is active. That address is undocumented and may stop working. Anthropic's terms say subscription tokens may not be used in other tools, so the risk is on your account. The status line above is the way without that risk.

## Settings by file

These environment variables change where agentdash looks:

| Variable | Default |
| --- | --- |
| `AGENTDASH_HOME` | `~/.agentdash` |
| `CLAUDE_CONFIG_DIR` | `~/.claude` |
| `CODEX_HOME` | `~/.codex` |

List prices and context sizes are part of agentdash and get old. To correct them or add a model, put a `prices.json` (US dollars per million tokens) or a `context.json` (tokens) in the data folder:

```json
{
  "some-model": { "input": 2, "output": 10, "cacheRead": 0.2, "cacheWrite5m": 2.5, "cacheWrite1h": 4 }
}
```

```json
{ "some-model": 200000 }
```

## Limits

- It is made and used on Windows 11. The code has paths for macOS and Linux, but nobody has tested them yet.
- Desktop notifications that work without an open page are for Windows only. The browser's own notifications work while the page is open.
- The logs of Claude Code and Codex are not a public format. A new version of either can change them; Settings shows how many lines agentdash did not understand.
- Which session used how much quota is an estimate from the tokens in the logs. What was used on the web or on another computer shows up as such.
- agentdash only watches. You cannot answer, approve or stop an agent from the dashboard.

## Development

```sh
npm run build
npm test
npm run typecheck
```

The server is TypeScript in `src/`, the dashboard is plain JavaScript and CSS in `web/` without a build step. The logs in `test/fixtures/real` come from real sessions and went through `agentdash anonymize`: their shape is real, their text is not.

## License

[MIT](LICENSE)

agentdash is not made or endorsed by Anthropic or OpenAI. Claude and Codex are names of their products.
