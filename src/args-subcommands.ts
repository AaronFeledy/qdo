import { validateCommandName } from "./init/validate";
import type { InitOptions, ParseCommandResult, SetupOptions, ShellName } from "./types";

function ok(command: { readonly kind: "init"; readonly options: InitOptions } | { readonly kind: "setup"; readonly options: SetupOptions }): ParseCommandResult {
  return { ok: true, command };
}

function fail(error: string): ParseCommandResult {
  return { ok: false, error };
}

function isShellName(value: string): value is ShellName {
  return value === "bash" || value === "zsh" || value === "fish";
}

export function parseInitArgs(argv: readonly string[]): ParseCommandResult {
  let shell: ShellName | null = null;
  let cmd = "?";
  let continueCmd = "??";
  let aliases = true;

  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    i += 1;
    if (token === undefined) break;
    if (token === "--cmd" || token === "--continue-cmd") {
      const value = argv[i];
      if (value === undefined) return fail(`Option '${token}' requires a value.`);
      if (token === "--cmd") cmd = value;
      else continueCmd = value;
      i += 1;
      continue;
    }
    if (token === "--no-aliases") {
      aliases = false;
      continue;
    }
    if (token.startsWith("-")) return fail(`Unknown option '${token}'.`);
    if (shell !== null) return fail(`Unexpected argument '${token}'.`);
    if (!isShellName(token)) {
      return fail(`Unsupported shell '${token}'. Supported shells: bash, zsh, fish.`);
    }
    shell = token;
  }

  if (shell === null) {
    return fail("Missing shell. Usage: qdo init <bash|zsh|fish> [--cmd <name>] [--continue-cmd <name>] [--no-aliases]");
  }
  const cmdError = validateCommandName(cmd);
  if (cmdError !== null) return fail(cmdError);
  const continueError = validateCommandName(continueCmd);
  if (continueError !== null) return fail(continueError);

  const options: InitOptions = { shell, cmd, continueCmd, aliases };
  return ok({ kind: "init", options });
}

export function parseSetupArgs(argv: readonly string[]): ParseCommandResult {
  let backend: string | null = null;
  let model: string | null = null;
  let force = false;

  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    i += 1;
    if (token === undefined) break;
    if (token === "--backend" || token === "--model") {
      const value = argv[i];
      if (value === undefined) return fail(`Option '${token}' requires a value.`);
      if (token === "--backend") backend = value;
      else model = value;
      i += 1;
      continue;
    }
    if (token === "--force") {
      force = true;
      continue;
    }
    if (token.startsWith("-")) return fail(`Unknown option '${token}'.`);
    return fail(`Unexpected argument '${token}'.`);
  }

  const options: SetupOptions = { backend, model, force };
  return ok({ kind: "setup", options });
}
