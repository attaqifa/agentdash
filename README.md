# agentdash

A dashboard for your Claude Code, Codex and OpenCode sessions. It runs on your own computer, reads what these tools already save, and shows which agent is working, which one waits for you, and what each session did.

You do not start your agents through it. Keep using them the way you do now, in a terminal or in their desktop apps, and leave agentdash open in a browser tab.

## What it shows

| Screen | What you see |
| --- | --- |
| **Overview** | Everything at a glance: who needs your OK or asked a question, who is working and on what, which answers you have not read yet, how much quota is left and which sessions used it, and today against your average day. Below that a timeline of the last hours, every project with its uncommitted work, commits and last test result, and sessions that stopped before they were done, each with the command that resumes it. |
| **Sessions** | All sessions found on this computer, with search and filters. What matches can be saved as a CSV file. |
| **A session** | The conversation, every step, the changed files and the commands with their results. You can replay it from the start, jump to the next failed check, and copy the command that resumes it. |
| **Recap** | A day or a week: what got done in each project with its commit messages, what was left unfinished, the numbers next to the period before, how long agents waited for you, and conversations that got too long. You can copy it as text. |
| **Usage** | How long agents worked per day and in which projects, next to the same time before. Below that, parts you can open: tokens and what they cost at list price, quota where it is known, which tools and MCP servers were used and how often they failed, a square for every day of the last year, and every project in detail. The days can be saved as a CSV file. |
| **Config** | What Claude Code and Codex are set up with, for you and in one project: instructions, skills, subagents, commands, hooks, permissions, plugins, and MCP servers with how often they were used. Each part says what it is and shows when it plays a role in a session. It only reads. |
| **Settings** | In five parts: general (appearance, start with Windows), notifications with the limits for warnings (an agent that seems stuck, a command that keeps failing, a conversation that is almost full, a quota that runs out), connections (Codex and Claude quota), your data (the conversation archive and which folders agentdash reads), and the keys. |

Press `Ctrl K` or `/` anywhere to search sessions and actions. Press `?` to see the other keys.

**API value** is what the tokens would cost at the public list price. It is not a bill, and on a subscription you do not pay it. It is in US dollars; under Settings > General you can turn on exchange rates and see it in another currency, such as rupiah or euro. The latest rate is used for every day, and CSV files stay in US dollars.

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
| `agentdash` | Start the dashboard. `--port <n>` uses another port for one run, `--no-open` does not open the browser, `--background` goes on without the terminal. |
| `agentdash stop` | Stop the agentdash that runs in the background. |
| `agentdash index` | Read the logs once and exit. |
| `agentdash setup` | Connect Codex and Claude Code, see below. |
| `agentdash anonymize <in> <out>` | Write a copy of a log file with the same shape and the text replaced, for bug reports. Look through the copy before you share it. |
| `agentdash help` | Show all commands and options. |

Open the dashboard with the address that `agentdash` prints. It contains a token, and your browser remembers it afterwards.

## Optional setup

agentdash works without any setup. These things need a change on your computer:

```sh
agentdash setup
```

| Option | What you get | File it changes |
| --- | --- | --- |
| `--codex-hooks` | See when Codex waits for your permission. Without it, such a session looks like it is still working. | `~/.codex/hooks.json` |
| `--claude-statusline` | See your Claude quota, for sessions in a terminal. A status line you already have keeps working. | `~/.claude/settings.json` |
| `--claude-retention` | Claude Code keeps its session history for 365 days. | `~/.claude/settings.json` |
| `--autostart` | agentdash starts in the background when you log in to Windows. | `agentdash.cmd` in your Startup folder |

Setup shows each change as a diff and asks before it writes. It saves a copy of the old file first, in `~/.agentdash/backups`. Use `--dry-run` to only look, and `--remove` to take the hooks, the status line and the start at login out again. `--remove` leaves the 365 days as they are, because a lower number would make Claude Code delete old sessions.

Codex skips new hooks until you trust them: open `/hooks` in the Codex CLI, or Settings > Hooks in the desktop app.

## Privacy

- The server listens on `127.0.0.1` only, and every request needs the token.
- agentdash sends nothing to the internet, with two exceptions that are off until you turn them on: asking Anthropic for your Claude quota (read the next section first), and getting exchange rates. For those it asks `api.frankfurter.dev` for the rates of the European Central Bank, at most twice a day; the request holds nothing about you or your sessions, but like every request it shows your IP address.
- It only reads the folders of Claude Code, Codex and OpenCode, and for the Config screen also the settings files in your projects. It writes there only when you run `agentdash setup`.
- The Config screen shows the names of keys and headers, never their values, and cuts web addresses after the host. Only the instruction files, skills, subagents, commands and rules it lists can be opened.
- Its own data is in `~/.agentdash`: an index of your sessions, the conversation archive, copies of your OpenCode sessions, the settings and the token. The index, the archive and the copies contain text from your prompts, commands and answers, so treat that folder like the logs themselves. To start over, stop agentdash, run `agentdash setup --remove` if you used setup, and delete the folder. The next start builds a new index from the logs that still exist; conversations that were only in the archive or in the copies are gone for good.
- The archive (`archive.db`) is a compressed copy of every log, kept because Claude Code deletes its logs after a while. Pictures and full copies of files are left out. It is on by default; you can turn it off in Settings, which keeps the copies made so far.
- OpenCode keeps its sessions in a database. agentdash opens it for reading only and writes each session to a file of its own in `~/.agentdash/opencode`. These copies are always made, whatever the archive setting is, and stay when you delete a session in OpenCode.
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
| `XDG_DATA_HOME` | `~/.local/share`, where OpenCode has its folder `opencode` |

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
- Starting at login and desktop notifications that work without an open page are for Windows only. The browser's own notifications work while the page is open.
- The logs of Claude Code and Codex and the database of OpenCode are not a public format. A new version of any of them can change them; Settings shows how many lines agentdash did not understand.
- For OpenCode, agentdash needs version 2, which keeps its sessions in `opencode.db`. It does not record its quota or when it waits for your permission, so neither is shown: a session that waits for you looks like it is still working, or like it has stopped. The Config screen does not cover OpenCode yet.
- Which session used how much quota is an estimate from the tokens in the logs. What was used on the web or on another computer shows up as such.
- The Config screen reads the settings files. It does not know connectors and skills that come from your claude.ai account, what a plugin brings with it, or settings that an organisation enforces.
- CSV files follow the region of Windows, so that Excel opens them right: with a decimal comma, a semicolon stands between the columns.
- agentdash only watches. You cannot answer, approve or stop an agent from the dashboard.

## Development

```sh
npm run build
npm test
npm run typecheck
npx playwright install chromium   # once, for the next line
npm run test:ui
```

`npm run test:ui` opens Recap, Usage, Config and Settings in a real browser, on a desktop and a phone, light and dark. It uses made-up logs in a temporary folder and never reads yours.

The server is TypeScript in `src/`, the dashboard is plain JavaScript and CSS in `web/` without a build step. The logs in `test/fixtures/real` come from real sessions and went through `agentdash anonymize`: their shape is real, their text is not.

## License

[MIT](LICENSE)

agentdash is not made or endorsed by Anthropic, OpenAI or the makers of OpenCode. Claude, Codex and OpenCode are names of their products.
