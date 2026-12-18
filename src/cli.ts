import { Buffer } from "node:buffer";
import { parseCliArgs } from "./args";
import { resolveBackend } from "./backends/index";
import type { Backend } from "./backends/types";
import { loadConfig, modelNeedsCatalog, resolveBackendName, resolveModelSpec } from "./config";
import { parseExitCode, truncatePipedInput } from "./context";
import { UnknownBackendError } from "./errors";
import { assertNever } from "./guards";
import { renderHelp } from "./help";
import { generateInit } from "./init/index";
import { openBackendSession } from "./present";
import { runAsk } from "./runner";
import { SessionStore, sessionScope } from "./session-store";
import { parseKnownCommands } from "./shell-ast";
import { Spinner } from "./spinner";
import { paletteFor } from "./style";
import { nonEmptyString } from "./text";
import { promptTtyLine, writeContinueHint } from "./tty";
import type { AskOptions, CliCommand, Env, SetupOptions } from "./types";
import { VERSION } from "./version";

const DEFAULT_PIPED_PROMPT =
  "Analyze this output. If there is an error or problem, explain the cause and suggest a fix command; otherwise summarize concisely.";
const DEFAULT_FAILED_PROMPT = "My previous command failed. Explain why and suggest a fix.";

function printError(message: string): void {
  process.stderr.write(`error: ${message}\n`);
}

type BackendResolution =
  | { readonly ok: true; readonly backend: Backend }
  | { readonly ok: false; readonly error: string };

function resolveBackendOrError(name: string | null): BackendResolution {
  try {
    return { ok: true, backend: resolveBackend(name) };
  } catch (error) {
    if (error instanceof UnknownBackendError) return { ok: false, error: error.message };
    throw error;
  }
}

function readAllStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", (error: Error) => reject(error));
    process.stdin.resume();
  });
}

async function readPipedInputMaybe(): Promise<string | null> {
  if (process.stdin.isTTY === true) return null;
  try {
    return await readAllStdin();
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}

async function runSetup(options: SetupOptions, env: Env): Promise<number> {
  const config = loadConfig(env);
  const resolution = resolveBackendOrError(resolveBackendName(config, env, options.backend));
  if (!resolution.ok) {
    printError(resolution.error);
    return 1;
  }
  const result = resolution.backend.setup({
    env,
    model: nonEmptyString(options.model),
    force: options.force,
  });
  if (!result.ok) {
    printError(result.error);
    return 1;
  }
  process.stdout.write(`${result.created ? "created" : "wrote"} ${result.path}\n`);
  return 0;
}

async function runAskCommand(options: AskOptions, env: Env): Promise<number> {
  const isStdoutTty = process.stdout.isTTY === true;
  const isStderrTty = process.stderr.isTTY === true;
  const stdoutPalette = paletteFor(isStdoutTty, env);
  const stderrPalette = paletteFor(isStderrTty, env);

  if (options.help) {
    process.stdout.write(`${renderHelp(stdoutPalette)}\n`);
    return 0;
  }

  const pipedRaw = await readPipedInputMaybe();
  const pipedInput = pipedRaw !== null && pipedRaw.trim() !== "" ? truncatePipedInput(pipedRaw) : null;
  const cwd = process.cwd();
  const config = loadConfig(env);
  const resolution = resolveBackendOrError(resolveBackendName(config, env, options.backend));
  if (!resolution.ok) {
    printError(resolution.error);
    return 1;
  }
  const backend = resolution.backend;
  const store = new SessionStore(SessionStore.defaultFilePath(env));
  const scope = sessionScope(env, cwd);
  const lastExit = parseExitCode(env["QDO_LAST_EXIT"]);
  const lastCmd = env["QDO_LAST_CMD"] ?? "";
  const actionFile = nonEmptyString(env["QDO_ACTION_FILE"]);

  let prompt = options.prompt.trim();
  if (prompt === "" && pipedInput !== null) prompt = DEFAULT_PIPED_PROMPT;
  let sessionId: string | null = null;

  if (prompt === "") {
    if (options.open) {
      const target = store.resolve(scope, backend.id);
      if (target === null) {
        printError("no previous session found to open.");
        return 1;
      }
      return await openBackendSession(backend, { env, sessionId: target, mini: options.mini });
    }
    if (options.continueSession) {
      const existing = store.resolve(scope, backend.id);
      if (existing !== null && isStdoutTty) {
        const followUp = await promptTtyLine("↳ ");
        if (followUp === null || followUp.trim() === "") return 0;
        prompt = followUp.trim();
        sessionId = existing;
      } else if (lastExit !== 0 && lastCmd.trim() !== "") {
        prompt = DEFAULT_FAILED_PROMPT;
      } else {
        writeContinueHint(stdoutPalette);
        return 0;
      }
    } else if (options.session !== null) {
      if (!isStdoutTty) {
        printError("no prompt provided.");
        return 1;
      }
      const followUp = await promptTtyLine("↳ ");
      if (followUp === null || followUp.trim() === "") return 0;
      prompt = followUp.trim();
      sessionId = options.session;
    } else {
      process.stdout.write(`${renderHelp(stdoutPalette)}\n`);
      return 0;
    }
  }

  if (sessionId === null && options.session !== null) sessionId = options.session;
  if (sessionId === null && options.continueSession) sessionId = store.resolve(scope, backend.id);

  if (!backend.isAvailable(env)) {
    printError(`${backend.displayName} CLI not found in PATH.`);
    return 1;
  }

  const availableModels = modelNeedsCatalog(config, options.modelRequest) ? await backend.listModels(env) : [];
  const model = resolveModelSpec({ config, request: options.modelRequest, availableModels, env });
  const knownCommands = parseKnownCommands(env["QDO_KNOWN_CMDS"]);
  const spinner = new Spinner(isStderrTty && !options.debug && stderrPalette !== null, stderrPalette);
  const onSigint = (): void => {
    backend.cancel();
    spinner.stop();
    process.exit(130);
  };
  const onSigterm = (): void => {
    backend.cancel();
    spinner.stop();
    process.exit(143);
  };
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);
  try {
    return await runAsk({
      options,
      backend,
      env,
      cwd,
      scope,
      store,
      model,
      sessionId,
      prompt,
      pipedInput,
      knownCommands,
      actionFile,
      isStdoutTty,
      isStderrTty,
      stdoutPalette,
      stderrPalette,
      spinner,
    });
  } finally {
    spinner.stop();
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const env = process.env;
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    printError(parsed.error);
    return 1;
  }
  const command: CliCommand = parsed.command;
  switch (command.kind) {
    case "help": {
      const stdoutPalette = paletteFor(process.stdout.isTTY === true, env);
      process.stdout.write(`${renderHelp(stdoutPalette)}\n`);
      return 0;
    }
    case "version":
      process.stdout.write(`qdo ${VERSION}\n`);
      return 0;
    case "init":
      process.stdout.write(generateInit(command.options));
      return 0;
    case "setup":
      return await runSetup(command.options, env);
    case "ask":
      return await runAskCommand(command.options, env);
    default:
      return assertNever(command);
  }
}
