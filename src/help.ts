import { VERSION } from "./version";
import type { Palette } from "./types";

export function renderHelp(palette: Palette | null): string {
  const heading = (text: string): string => (palette === null ? text : `${palette.purple}${palette.bold}${text}${palette.reset}`);
  const dim = (text: string): string => (palette === null ? text : `${palette.dim}${text}${palette.reset}`);
  const rows = [
    ["  -c, --continue", "continue the last session in this terminal"],
    ["  -s, --session <id>", "continue a specific backend session"],
    ["  -b, --backend <name>", "backend to use (default: opencode)"],
    ["  -m, --model <model>", "model alias, name, or provider/model"],
    ["      --fast", "use the configured fast model or match a fast model"],
    ["      --deep", "use the configured deep model or match a deep model"],
    ["  -f, --file <path>", "attach a file (repeatable)"],
    ["  -S, --screen", "include recent tmux pane output"],
    ["  -R, --raw", "print plain command or answer only"],
    ["  -i, --ask", "preview the command and confirm before running"],
    ["  -n, --dry-run", "print the command without executing it"],
    ["  -y, --yes", "execute immediately even when the command is destructive"],
    ["  -e, --explain", "show the model's brief note alongside the command"],
    ["  -C, --copy", "copy the result to the clipboard"],
    ["  -o, --open", "open the session in the backend UI"],
    ["      --mini", "use the backend's compact UI when opening"],
    ["      --debug", "print raw backend events to stderr"],
    ["  -h, --help", "show this help"],
  ] as const;
  const width = Math.max(...rows.map(([left]) => left.length)) + 2;
  const styledRows = rows.map(([left, right]) => {
    const padded = palette === null ? `${left}${" ".repeat(width - left.length)}` : `${palette.cyan}${left}${palette.reset}${" ".repeat(width - left.length)}`;
    return `${padded}${right}`;
  });
  return [
    `${heading("qdo")} ${dim(`v${VERSION} natural-language shell assistant`)}`,
    "",
    "Usage:",
    "  qdo ask [options] <prompt...>",
    "  qdo init <bash|zsh|fish> [--cmd <name>] [--continue-cmd <name>] [--no-aliases]",
    "  qdo setup [--backend <name>] [--model <model>] [--force]",
    "  qdo --help | --version",
    "",
    "Options:",
    ...styledRows,
    "",
    `Piped stdin is included as context: ${dim("cat app.log | qdo why did this fail?")}`,
    `Shell integration: ${dim('eval "$(qdo init bash)"')}`,
  ].join("\n");
}
