# qdo

Natural-language bash right in your live shell, backed by your coding agent CLI.

Type `?` followed by what you want in plain English. `qdo` turns tasks into a chained shell command, prints it in gray, adds it to your history, and runs it directly in your current shell — so `cd`, `export`, aliases, interactive tools, and exit codes all work as if you typed the command yourself. Destructive commands pause behind a safety gate before running. Questions about your directory, project, or system state run read-only inspection and print a short answer.

No extra API keys or provider config: `qdo` piggybacks on the coding agent CLI you already have signed in (currently [OpenCode](https://opencode.ai) v2, with a pluggable backend layer designed for Claude Code and Codex next).

## Quick start

### 1. Install

```bash
# With Bun or npm (requires Node 20+ or Bun)
bun add -g qdo
# or
npm install -g qdo
```

Or download a standalone binary (`qdo-linux-x64`, `qdo-linux-arm64`, `qdo-darwin-arm64`, `qdo-darwin-x64`) from GitHub Releases and place it on your `PATH`.

### 2. Install the hidden read-only agent (recommended)

```bash
qdo setup
```

This creates a hidden primary OpenCode agent at `~/.config/opencode/agents/qdo.md` with read-only permissions (cutting prompt size by ~10x and keeping `?` fast). Pass `--model <provider/model>` if you want to pin a specific model for the agent, or leave it blank to inherit your OpenCode default.

### 3. Enable shell integration

Add one line to your shell rc file:

```bash
# Bash (~/.bashrc)
eval "$(qdo init bash)"

# Zsh (~/.zshrc) — uses `noglob` so `? find *.log` won't expand globs
eval "$(qdo init zsh)"

# Fish (~/.config/fish/config.fish)
qdo init fish | source
```

Prefer different triggers? Customize them or omit aliases altogether:

```bash
eval "$(qdo init bash --cmd ask --continue-cmd askc)"
eval "$(qdo init bash --no-aliases)"   # defines `_qdo` only
```

## Usage

```bash
# Execute-first for safe tasks
? find all files larger than 50MB sorted largest first
? change directory to the nearest git root
? convert demo.mov to a 720p mp4

# Destructive or system-mutating commands pause for confirmation
? delete all node_modules folders recursively
#   ⚠ Destructive: Recursively deletes directories
#   $ find . -name node_modules -type d -prune -exec rm -rf {} +
#   [r]un  [e]dit  [c]opy  [f]ollow-up  [o]pen  [q]uit (Enter)

# Follow up in this terminal's isolated session
?? exclude .git and show top 10 only
??                                        # interactive follow-up prompt (or diagnoses last failed cmd)

# Ask questions about the current directory, project, or system state
? what changed on this branch since main
? why did my last command fail

# Pipe command output directly into ?
docker logs web 2>&1 | ? why is this crashing
git diff --staged | ? write a one-line commit message

# Scriptable: non-TTY stdout or -R prints raw output and never executes
cmd=$(? print unix timestamp in ms)
```

### Flags

Flags go before the prompt (anything after the first non-flag word or `--` is passed verbatim, so `? what does -rf do` works without quoting):

| Flag | Effect |
| --- | --- |
| `-c`, `--continue` | Continue the last `qdo` session in this terminal (`??`) |
| `-s`, `--session <id>` | Continue a specific backend session ID |
| `-b`, `--backend <name>` | Select backend (default: `opencode`) |
| `-m`, `--model <model>` | Model alias, partial name (matched against `opencode models`), or `provider/model` |
| `--fast` / `--deep` | Use configured fast/deep model (or auto-match from available models) |
| `-f`, `--file <path>` | Attach a file to the request (repeatable) |
| `-S`, `--screen` | Include recent `tmux` pane output (auto-included on `??` or after a failed command in tmux) |
| `-i`, `--ask` | Preview even safe commands with the interactive `[Enter/r]un [e]dit [c]opy [f]ollow-up [o]pen [q]uit` bar |
| `-n`, `--dry-run` | Print the generated command without executing it |
| `-y`, `--yes` | Execute immediately even when flagged destructive |
| `-e`, `--explain` | Show a one-line explanation alongside the command |
| `-C`, `--copy` | Copy the command or answer straight to the clipboard |
| `-R`, `--raw` | Print plain command or answer only (no ANSI, never executes) |
| `-o`, `--open` | Promote and open the session in interactive OpenCode (`--mini` for `opencode mini`) |
| `--debug` | Print raw backend stream events to stderr |
| `-h`, `--help` / `-v`, `--version` | Show help or version |

## How it works

- **Live-shell execution**: `qdo init` defines `_qdo` so `RUN` / `EDIT` actions execute in your actual shell (`cd`, `export`, shell aliases/functions, native readline/`vared`/`read -c` single-line edit, `$EDITOR` multi-line edit, and shell history).
- **Safety gate**: Both the agent (`<<<DANGER>>>`) and a local shell-AST safety detector flag destructive commands (`rm -rf`, `sudo`, `find -delete`, `git reset --hard`, `git push -f`, `chmod/chown -R`, `sed -i`, `docker rm/prune`, `curl | bash`, `DROP TABLE`, etc.). Under the danger bar, `Enter` cancels safely; only `r` runs it.
- **No session clutter**: OpenCode runs use `--archived`, and `qdo` tracks the last session per tmux pane / shell PID in `${XDG_STATE_HOME:-~/.local/state}/qdo/sessions.json` (`0600`). Pressing `[o]` (or running `?? -o`) unarchives that session, switches it to your `default_agent`, and opens it in OpenCode.
- **Theme-native colors**: Uses standard 16-color ANSI slots (`\033[90m` gray for commands, etc.) so your terminal theme recolors everything cleanly. Respects `NO_COLOR` and `TERM=dumb`.
- **Secret redaction**: Environment assignments and flags containing tokens/keys/passwords are redacted before context or tmux scrollback is sent.

## Configuration (optional)

`qdo` works with zero configuration. To customize defaults or model aliases, create `~/.config/qdo/config.jsonc` (or `config.json`):

```jsonc
{
  "backend": "opencode",
  "model": "anthropic/claude-sonnet-5-5",
  "models": {
    "fast": "google/gemini-2.5-flash-lite",
    "deep": "anthropic/claude-opus-4-6",
    "aliases": {
      "sonnet": "anthropic/claude-sonnet-5-5"
    }
  }
}
```

Environment overrides: `QDO_BACKEND`, `QDO_MODEL`.

## Development

```bash
bun install
bun run check      # strict tsc --noEmit
bun run test       # bun test
bun run build      # Node 20+ bundle -> dist/qdo.js
bun run build:bin  # standalone native binary -> dist/qdo
```

## License

MIT
