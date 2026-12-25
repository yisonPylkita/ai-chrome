# ai-chrome

Dedicated persistent Chrome profiles and task-tab helpers for agent browser automation.

## Setup

Requires Node, npm, OpenCode, and Google Chrome:

```sh
bash ~/ai-chrome/setup.sh
```

The setup installs `chrome-devtools-mcp`, copies its skills into OpenCode, and registers the `chrome-devtools` MCP server in OpenCode and Codex.

## Commands

```sh
~/ai-chrome/bin/ai-chrome status
~/ai-chrome/bin/ai-chrome ensure
~/ai-chrome/bin/ai-chrome stop
~/ai-chrome/bin/ai-chrome mcp
~/ai-chrome/bin/ai-chrome cli <command...>
~/ai-chrome/bin/ai-window --session NAME --open http://localhost:3000
~/ai-chrome/bin/ai-window --session NAME --status
~/ai-chrome/bin/ai-window --session NAME --close
```

Each Git checkout gets its own Chrome profile under `~/.local/share/ai-chrome/profiles/`. Logins persist in that profile. Set `AI_CHROME_PROFILE_SCOPE=repository` to share one profile across linked worktrees, or set `AI_CHROME_PROFILE_KEY` to choose a named profile. Set `AI_CHROME_BIN` if Chrome is not in a standard location.

See [BROWSER.md](BROWSER.md) for the agent operating rules.
