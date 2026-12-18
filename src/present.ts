import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { decideCommandAction } from "./action";
import type { Backend, BackendOpenRequest } from "./backends/types";
import { copyToClipboard } from "./clipboard";
import { assertNever } from "./guards";
import { PLAIN_PALETTE, renderMarkdownForTerminal } from "./style";
import { editCommand, promptTtyLine, readActionKey } from "./tty";
import { writeDanger, writeDollarCommand, writeMissing, writeNote } from "./ui";
import type { AskOptions, CommandAction, CommandResponse, Env, Palette, ParsedResponse } from "./types";

export interface TurnOutcome {
  readonly sessionId: string | null;
  readonly response: ParsedResponse;
  readonly missing: readonly string[];
}

export interface PresentationContext {
  readonly options: AskOptions;
  readonly sessionId: string | null;
  readonly isStdoutTty: boolean;
  readonly isStderrTty: boolean;
  readonly stdoutPalette: Palette | null;
  readonly stderrPalette: Palette | null;
  readonly actionFile: string | null;
  readonly backend: Backend;
  readonly env: Env;
}

export type PresentResult =
  | { readonly kind: "done"; readonly code: number }
  | { readonly kind: "follow-up"; readonly text: string };

function executeCommand(
  command: string,
  actionFile: string | null,
  actionKind: "RUN" | "RUN_CONFIRMED" = "RUN",
): number {
  if (actionFile !== null) {
    fs.writeFileSync(actionFile, `${actionKind}\n${command}`);
    return 0;
  }
  const result = spawnSync("bash", ["-c", command], { stdio: "inherit" });
  if (result.error !== undefined) {
    process.stderr.write(`error: failed to run bash: ${result.error.message}\n`);
    return 127;
  }
  return result.status ?? 1;
}

export async function openBackendSession(backend: Backend, request: BackendOpenRequest): Promise<number> {
  const result = await backend.promoteAndOpen(request);
  if (!result.ok) {
    process.stderr.write(`error: ${result.error}\n`);
    return 1;
  }
  return result.exitCode;
}

type PreviewDecision = Extract<CommandAction, { readonly kind: "preview" }>;

interface InteractiveRequest {
  readonly response: CommandResponse;
  readonly missing: readonly string[];
  readonly ctx: PresentationContext;
  readonly decision: PreviewDecision;
}

async function interactiveCommand(request: InteractiveRequest): Promise<PresentResult> {
  const { response, missing, ctx, decision } = request;
  const palette = ctx.stderrPalette;
  if (decision.dangerous && response.danger !== null) writeDanger(response.danger, palette);
  writeDollarCommand(response.command, palette, true);
  if (decision.showNote) writeNote(response.note, palette);
  if (decision.showMissing) writeMissing(missing, palette);
  for (;;) {
    const key = await readActionKey(palette, decision.dangerous);
    if (key === null) return { kind: "done", code: 0 };
    switch (key) {
      case "run":
        return { kind: "done", code: executeCommand(response.command, ctx.actionFile, "RUN_CONFIRMED") };
      case "edit": {
        if (ctx.actionFile !== null) {
          fs.writeFileSync(ctx.actionFile, `EDIT\n${response.command}`);
          return { kind: "done", code: 0 };
        }
        const edited = await editCommand(response.command, palette);
        if (edited === null || edited.trim() === "") return { kind: "done", code: 0 };
        return { kind: "done", code: executeCommand(edited.trim(), null, "RUN") };
      }
      case "copy": {
        const copied = copyToClipboard(response.command, ctx.env);
        process.stderr.write(copied ? "  ✓ Copied to clipboard\n" : "  note: clipboard unavailable\n");
        return { kind: "done", code: 0 };
      }
      case "follow-up": {
        if (ctx.sessionId === null) {
          process.stderr.write("  note: no session to follow up on\n");
          return { kind: "done", code: 1 };
        }
        const text = await promptTtyLine("  ↳ ");
        if (text === null || text.trim() === "") return { kind: "done", code: 0 };
        return { kind: "follow-up", text: text.trim() };
      }
      case "open": {
        if (ctx.sessionId === null) {
          process.stderr.write("  note: no session to open\n");
          return { kind: "done", code: 1 };
        }
        const code = await openBackendSession(ctx.backend, {
          env: ctx.env,
          sessionId: ctx.sessionId,
          mini: ctx.options.mini,
        });
        return { kind: "done", code };
      }
      default:
        return assertNever(key);
    }
  }
}

function responsePlainText(response: ParsedResponse): string {
  switch (response.kind) {
    case "command":
      return response.command;
    case "answer":
      return response.text;
    default:
      return assertNever(response);
  }
}

export async function presentResponse(turn: TurnOutcome, ctx: PresentationContext): Promise<PresentResult> {
  const response = turn.response;
  const options = ctx.options;
  const target = responsePlainText(response);
  const stdoutPalette = ctx.stdoutPalette;
  const decision = decideCommandAction(response, options, ctx.isStdoutTty, turn.missing);

  if (decision.kind === "copy") {
    const copied = copyToClipboard(target, ctx.env);
    process.stdout.write(`${target}\n`);
    if (ctx.isStderrTty) {
      process.stderr.write(copied ? "✓ Copied to clipboard\n" : "note: clipboard unavailable\n");
    }
    if (!options.open) return { kind: "done", code: 0 };
  } else if (options.open) {
    switch (response.kind) {
      case "answer":
        if (ctx.isStdoutTty && !options.raw) {
          process.stdout.write(`${renderMarkdownForTerminal(response.text, stdoutPalette ?? PLAIN_PALETTE)}\n`);
        } else {
          process.stdout.write(`${response.text}\n`);
        }
        break;
      case "command":
        process.stdout.write(`${response.command}\n`);
        break;
      default:
        assertNever(response);
    }
  }

  if (options.open) {
    if (turn.sessionId === null) {
      process.stderr.write("error: no session to open.\n");
      return { kind: "done", code: 1 };
    }
    const code = await openBackendSession(ctx.backend, {
      env: ctx.env,
      sessionId: turn.sessionId,
      mini: options.mini,
    });
    return { kind: "done", code };
  }

  switch (decision.kind) {
    case "copy":
      return { kind: "done", code: 0 };
    case "answer":
      switch (response.kind) {
        case "answer":
          if (decision.formatted) {
            process.stdout.write(`${renderMarkdownForTerminal(response.text, stdoutPalette ?? PLAIN_PALETTE)}\n`);
          } else {
            process.stdout.write(`${response.text}\n`);
          }
          return { kind: "done", code: 0 };
        case "command":
          return { kind: "done", code: 0 };
        default:
          return assertNever(response);
      }
    case "print": {
      if (response.kind !== "command") return { kind: "done", code: 0 };
      const styled =
        options.dryRun && !options.raw && stdoutPalette !== null
          ? `${stdoutPalette.gray}${response.command}${stdoutPalette.reset}`
          : response.command;
      process.stdout.write(`${styled}\n`);
      if (decision.showNote) writeNote(response.note, ctx.stderrPalette);
      writeMissing(turn.missing, ctx.stderrPalette);
      return { kind: "done", code: 0 };
    }
    case "execute": {
      if (response.kind !== "command") return { kind: "done", code: 0 };
      if (decision.showDanger && response.danger !== null) writeDanger(response.danger, ctx.stderrPalette);
      if (decision.showNote) writeNote(response.note, ctx.stderrPalette);
      if (ctx.actionFile === null) {
        writeDollarCommand(response.command, ctx.stderrPalette, false);
        return { kind: "done", code: executeCommand(response.command, null, "RUN") };
      }
      return { kind: "done", code: executeCommand(response.command, ctx.actionFile, "RUN") };
    }
    case "preview": {
      if (response.kind !== "command") return { kind: "done", code: 0 };
      return await interactiveCommand({ response, missing: turn.missing, ctx, decision });
    }
    default:
      return assertNever(decision);
  }
}
