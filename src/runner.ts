import type { Backend, BackendTurnResult } from "./backends/types";
import { collectShellContext } from "./context";
import { assertNever } from "./guards";
import { parseStructuredResponse } from "./parser";
import type { PresentationContext } from "./present";
import { presentResponse } from "./present";
import type { SessionStore } from "./session-store";
import { extractExecutables, findMissingExecutables } from "./shell-ast";
import type { Spinner } from "./spinner";
import { collapseWhitespace, shorten } from "./text";
import type { AskOptions, Env, Palette, ParsedResponse } from "./types";

export { decideCommandAction } from "./action";

const MAX_RETRIES = 1;

export interface TurnRequest {
  readonly backend: Backend;
  readonly env: Env;
  readonly sessionId: string | null;
  readonly prompt: string;
  readonly contextBlock: string;
  readonly title: string | null;
  readonly model: string | null;
  readonly files: readonly string[];
  readonly debug: boolean;
  readonly interactiveTty: boolean;
  readonly palette: Palette | null;
  readonly knownCommands: ReadonlySet<string>;
  readonly spinner: Spinner;
}

export interface TurnResult {
  readonly sessionId: string | null;
  readonly response: ParsedResponse;
  readonly missing: readonly string[];
  readonly error: string | null;
}

export async function runTurnWithRetry(request: TurnRequest): Promise<TurnResult> {
  let sessionId = request.sessionId;
  let prompt = request.prompt;
  let contextBlock = request.contextBlock;
  let files = request.files;
  let title = request.title;
  let status = "thinking…";
  let retries = 0;
  for (;;) {
    request.spinner.start(status);
    let result: BackendTurnResult;
    try {
      result = await request.backend.runTurn({
        env: request.env,
        sessionId,
        prompt,
        contextBlock,
        title,
        model: request.model,
        files,
        debug: request.debug,
        interactiveTty: request.interactiveTty,
        palette: request.palette,
        spinner: request.spinner,
      });
    } finally {
      request.spinner.stop();
    }
    if (result.error !== null) {
      return {
        sessionId: result.sessionId ?? sessionId,
        response: { kind: "answer", text: "" },
        missing: [],
        error: result.error,
      };
    }
    if (result.sessionId !== null) sessionId = result.sessionId;
    const response = parseStructuredResponse(result.text);
    switch (response.kind) {
      case "answer":
        return { sessionId, response, missing: [], error: null };
      case "command": {
        const executables = extractExecutables(response.command);
        const missing = findMissingExecutables(executables, request.knownCommands, request.env);
        if (missing.length === 0 || retries >= MAX_RETRIES) {
          return { sessionId, response, missing, error: null };
        }
        const missingName = missing[0] ?? "command";
        retries += 1;
        status = `retrying (${missingName} not installed)…`;
        prompt = `The command '${missingName}' is not installed on this machine. Rewrite using tools installed on standard Linux/bash, or explain if a package must be installed.`;
        contextBlock = "";
        title = null;
        files = [];
        continue;
      }
      default:
        return assertNever(response);
    }
  }
}

export interface AskRun {
  readonly options: AskOptions;
  readonly backend: Backend;
  readonly env: Env;
  readonly cwd: string;
  readonly scope: string;
  readonly store: SessionStore;
  readonly model: string | null;
  readonly sessionId: string | null;
  readonly prompt: string;
  readonly pipedInput: string | null;
  readonly knownCommands: ReadonlySet<string>;
  readonly actionFile: string | null;
  readonly isStdoutTty: boolean;
  readonly isStderrTty: boolean;
  readonly stdoutPalette: Palette | null;
  readonly stderrPalette: Palette | null;
  readonly spinner: Spinner;
}

export async function runAsk(run: AskRun): Promise<number> {
  const { options, env, backend, cwd, scope, store } = run;
  const continuing = run.sessionId !== null;
  const previousCwd = run.sessionId !== null ? store.previousCwd(run.sessionId, scope) : null;
  const contextBlock = collectShellContext({
    cwd,
    prompt: run.prompt,
    continueSession: options.continueSession || continuing,
    screen: options.screen,
    delta: continuing,
    previousCwd,
    pipedInput: run.pipedInput,
    env,
  });
  const title = continuing ? null : `? ${shorten(collapseWhitespace(run.prompt), 60)}`;
  let current = await runTurnWithRetry({
    backend,
    env,
    sessionId: run.sessionId,
    prompt: run.prompt,
    contextBlock,
    title,
    model: run.model,
    files: options.files,
    debug: options.debug,
    interactiveTty: run.isStderrTty,
    palette: run.stderrPalette,
    knownCommands: run.knownCommands,
    spinner: run.spinner,
  });
  for (;;) {
    if (current.error !== null) {
      process.stderr.write(`error: ${current.error}\n`);
      return 1;
    }
    if (current.sessionId !== null) {
      store.set(scope, { backend: backend.id, sessionId: current.sessionId, cwd });
    }
    const presentation: PresentationContext = {
      options,
      sessionId: current.sessionId,
      isStdoutTty: run.isStdoutTty,
      isStderrTty: run.isStderrTty,
      stdoutPalette: run.stdoutPalette,
      stderrPalette: run.stderrPalette,
      actionFile: run.actionFile,
      backend,
      env,
    };
    const outcome = await presentResponse(
      { sessionId: current.sessionId, response: current.response, missing: current.missing },
      presentation,
    );
    if (outcome.kind === "done") return outcome.code;
    if (current.sessionId === null) {
      process.stderr.write("error: no session available for follow-up.\n");
      return 1;
    }
    const followPrompt = outcome.text;
    const followContext = collectShellContext({
      cwd,
      prompt: followPrompt,
      continueSession: true,
      screen: options.screen,
      delta: true,
      previousCwd: store.previousCwd(current.sessionId, scope) ?? cwd,
      pipedInput: null,
      env,
    });
    current = await runTurnWithRetry({
      backend,
      env,
      sessionId: current.sessionId,
      prompt: followPrompt,
      contextBlock: followContext,
      title: null,
      model: run.model,
      files: [],
      debug: options.debug,
      interactiveTty: run.isStderrTty,
      palette: run.stderrPalette,
      knownCommands: run.knownCommands,
      spinner: run.spinner,
    });
  }
}
