import { parseInitArgs, parseSetupArgs } from "./args-subcommands";
import type { AskOptions, CliCommand, ModelRequest, ParseCommandResult } from "./types";

function ok(command: CliCommand): ParseCommandResult {
  return { ok: true, command };
}

function fail(error: string): ParseCommandResult {
  return { ok: false, error };
}

function emptyAskOptions(): AskOptions {
  return {
    continueSession: false,
    session: null,
    backend: null,
    modelRequest: null,
    files: [],
    screen: false,
    raw: false,
    ask: false,
    dryRun: false,
    yes: false,
    explain: false,
    copy: false,
    open: false,
    mini: false,
    debug: false,
    help: false,
    prompt: "",
  };
}

function parseAskArgs(argv: readonly string[]): ParseCommandResult {
  let continueSession = false;
  let session: string | null = null;
  let backend: string | null = null;
  let modelRequest: ModelRequest | null = null;
  const files: string[] = [];
  let screen = false;
  let raw = false;
  let ask = false;
  let dryRun = false;
  let yes = false;
  let explain = false;
  let copy = false;
  let open = false;
  let mini = false;
  let debug = false;
  let help = false;
  let prompt: string | null = null;

  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    i += 1;
    if (token === undefined) break;
    if (token === "--") {
      prompt = argv.slice(i).join(" ");
      break;
    }
    if (!token.startsWith("-")) {
      prompt = argv.slice(i - 1).join(" ");
      break;
    }
    switch (token) {
      case "-c":
      case "--continue":
        continueSession = true;
        break;
      case "-s":
      case "--session": {
        const value = argv[i];
        if (value === undefined) return fail(`Option '${token}' requires a value.`);
        session = value;
        i += 1;
        break;
      }
      case "-b":
      case "--backend": {
        const value = argv[i];
        if (value === undefined) return fail(`Option '${token}' requires a value.`);
        backend = value;
        i += 1;
        break;
      }
      case "-m":
      case "--model": {
        const value = argv[i];
        if (value === undefined) return fail(`Option '${token}' requires a value.`);
        modelRequest = { kind: "spec", spec: value };
        i += 1;
        break;
      }
      case "--fast":
        modelRequest = { kind: "fast" };
        break;
      case "--deep":
        modelRequest = { kind: "deep" };
        break;
      case "-f":
      case "--file": {
        const value = argv[i];
        if (value === undefined) return fail(`Option '${token}' requires a value.`);
        files.push(value);
        i += 1;
        break;
      }
      case "-S":
      case "--screen":
        screen = true;
        break;
      case "-R":
      case "--raw":
        raw = true;
        break;
      case "-i":
      case "--ask":
        ask = true;
        break;
      case "-n":
      case "--dry-run":
        dryRun = true;
        break;
      case "-y":
      case "--yes":
        yes = true;
        break;
      case "-e":
      case "--explain":
        explain = true;
        break;
      case "-C":
      case "--copy":
        copy = true;
        break;
      case "-o":
      case "--open":
        open = true;
        break;
      case "--mini":
        mini = true;
        break;
      case "--debug":
        debug = true;
        break;
      case "-h":
      case "--help":
        help = true;
        break;
      default:
        return fail(`Unknown option '${token}'. Use '--' before prompts starting with '-'.`);
    }
  }

  return ok({
    kind: "ask",
    options: {
      continueSession,
      session,
      backend,
      modelRequest,
      files,
      screen,
      raw,
      ask,
      dryRun,
      yes,
      explain,
      copy,
      open,
      mini,
      debug,
      help,
      prompt: prompt ?? "",
    },
  });
}

export function parseCliArgs(argv: readonly string[]): ParseCommandResult {
  const first = argv[0];
  if (first === undefined) return ok({ kind: "ask", options: emptyAskOptions() });
  if (first === "--help" || first === "-h" || first === "help") return ok({ kind: "help" });
  if (first === "--version" || first === "-v" || first === "version") return ok({ kind: "version" });
  if (first === "init") return parseInitArgs(argv.slice(1));
  if (first === "setup") return parseSetupArgs(argv.slice(1));
  if (first === "ask") return parseAskArgs(argv.slice(1));
  return parseAskArgs(argv);
}
