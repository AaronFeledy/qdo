import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { TextDecoder } from "node:util";
import { assertNever } from "../guards";
import { resolveOpencodeBin } from "../path-util";
import type { Env } from "../types";
import { FALLBACK_FORMAT_INSTRUCTIONS, hasQdoAgent, setupQdoAgent } from "./opencode-agent";
import { formatToolStatus, parseOpenCodeEvent, type OpenCodeEvent } from "./opencode-events";
import { promoteAndOpenSession } from "./opencode-promote";
import type {
  Backend,
  BackendRunRequest,
  BackendSetupRequest,
  BackendTurnResult,
  BackendOpenRequest,
  OpenSessionResult,
  BackendSetupResult,
} from "./types";

export { parseOpenCodeEvent } from "./opencode-events";
export type { OpenCodeEvent } from "./opencode-events";
export { qdoAgentPath, renderQdoAgent, setupQdoAgent } from "./opencode-agent";
export { readDefaultAgent } from "./opencode-promote";

let activeChild: ChildProcess | null = null;

export function cancelActiveTurn(): void {
  if (activeChild === null) return;
  const child = activeChild;
  activeChild = null;
  child.kill("SIGTERM");
}

function lastLines(text: string, count: number): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const tail = lines.slice(-count).join("\n");
  return tail === "" ? text : tail;
}

function buildMessage(prompt: string, contextBlock: string, prefix: string): string {
  const sections: string[] = [];
  if (prefix !== "") sections.push(prefix);
  if (contextBlock !== "") sections.push(contextBlock);
  sections.push(prompt);
  return sections.join("\n\n");
}

function writeSetupTip(request: BackendRunRequest): void {
  if (!request.interactiveTty) return;
  const text = "tip: run 'qdo setup' for faster responses";
  if (request.palette !== null) {
    process.stderr.write(`\r\x1b[K${request.palette.dim}${text}${request.palette.reset}\n`);
    return;
  }
  process.stderr.write(`${text}\n`);
}

interface SpawnRequest {
  readonly bin: string;
  readonly args: readonly string[];
  readonly env: Env;
  readonly request: BackendRunRequest;
}

function spawnOpenCodeTurn(spawnRequest: SpawnRequest): Promise<BackendTurnResult> {
  const { bin, args, env, request } = spawnRequest;
  return new Promise<BackendTurnResult>((resolve) => {
    const child = spawn(bin, [...args], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...env },
    });
    activeChild = child;
    let settled = false;
    let sessionId = request.sessionId;
    let eventError: string | null = null;
    let stderrText = "";
    const textParts: { id: string; text: string }[] = [];
    const decoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();
    let buffer = "";

    const finish = (result: BackendTurnResult): void => {
      if (settled) return;
      settled = true;
      if (activeChild === child) activeChild = null;
      resolve(result);
    };

    const handleLine = (line: string): void => {
      if (line.trim() === "") return;
      if (request.debug) process.stderr.write(`[debug] ${line}\n`);
      const event: OpenCodeEvent = parseOpenCodeEvent(line);
      switch (event.type) {
        case "step_start":
          if (event.sessionId !== null) sessionId = event.sessionId;
          request.spinner.setStatus("thinking…");
          break;
        case "tool_use":
          if (event.sessionId !== null) sessionId = event.sessionId;
          request.spinner.setStatus(formatToolStatus(event.tool, event.input));
          break;
        case "text": {
          if (event.sessionId !== null) sessionId = event.sessionId;
          const id = event.partId ?? `anon-${textParts.length}`;
          const existing = textParts.find((part) => part.id === id);
          if (existing !== undefined) existing.text = event.text;
          else textParts.push({ id, text: event.text });
          break;
        }
        case "step_finish":
          if (event.sessionId !== null) sessionId = event.sessionId;
          request.spinner.setStatus(event.reason === "stop" ? "finalizing…" : "thinking…");
          break;
        case "error":
          eventError = event.message;
          if (event.sessionId !== null) sessionId = event.sessionId;
          break;
        case "unknown":
          break;
        default:
          assertNever(event);
      }
    };

    const stdout = child.stdout;
    const stderr = child.stderr;
    if (stdout === null || stderr === null) {
      finish({ sessionId, text: "", error: "failed to capture opencode output" });
      return;
    }
    stdout.on("data", (chunk: Buffer) => {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    });
    stderr.on("data", (chunk: Buffer) => {
      stderrText += stderrDecoder.decode(chunk, { stream: true });
    });
    child.once("error", (error: Error) => {
      finish({ sessionId, text: "", error: `failed to launch opencode: ${error.message}` });
    });
    child.once("close", (code: number | null) => {
      buffer += decoder.decode();
      if (buffer.trim() !== "") handleLine(buffer);
      stderrText += stderrDecoder.decode();
      const stderrTrimmed = stderrText.trim();
      if (request.debug && stderrTrimmed !== "") process.stderr.write(`[debug] stderr: ${stderrTrimmed}\n`);
      const text = textParts.map((part) => part.text).join("\n");
      if (eventError !== null) {
        finish({ sessionId, text, error: eventError });
        return;
      }
      if (code !== 0) {
        const detail = stderrTrimmed !== "" ? lastLines(stderrTrimmed, 3) : `opencode exited with code ${code ?? 1}`;
        finish({ sessionId, text, error: detail });
        return;
      }
      if (text.trim() === "") {
        finish({ sessionId, text, error: "OpenCode returned an empty response." });
        return;
      }
      finish({ sessionId, text, error: null });
    });
  });
}

async function listModels(env: Env): Promise<readonly string[]> {
  const bin = resolveOpencodeBin(env);
  if (bin === null) return [];
  const result = spawnSync(bin, ["models"], {
    timeout: 3000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...env },
  });
  if (result.error !== undefined || result.status !== 0 || typeof result.stdout !== "string") return [];
  const models: string[] = [];
  for (const line of result.stdout.split("\n")) {
    const model = line.trim();
    if (model === "" || !model.includes("/")) continue;
    models.push(model);
  }
  return models;
}

async function runTurn(request: BackendRunRequest): Promise<BackendTurnResult> {
  const bin = resolveOpencodeBin(request.env);
  if (bin === null) return { sessionId: request.sessionId, text: "", error: "opencode CLI not found in PATH." };
  const customAgent = hasQdoAgent(request.env);
  const agent = customAgent ? "qdo" : "build";
  if (!customAgent && request.sessionId === null) writeSetupTip(request);
  const prefix = !customAgent && request.sessionId === null ? FALLBACK_FORMAT_INSTRUCTIONS : "";
  const message = buildMessage(request.prompt, request.contextBlock, prefix);
  const args: string[] = ["run"];
  if (request.sessionId !== null) {
    args.push("--session", request.sessionId);
  } else {
    args.push("--archived");
    if (request.title !== null) args.push("--title", request.title);
  }
  args.push("--format", "json", "--agent", agent);
  if (request.model !== null) args.push("--model", request.model);
  for (const file of request.files) args.push("--file", file);
  args.push(message);
  if (request.debug) process.stderr.write(`[debug] exec ${JSON.stringify([bin, ...args])}\n`);
  return await spawnOpenCodeTurn({ bin, args, env: request.env, request });
}

export const opencodeBackend: Backend = {
  id: "opencode",
  displayName: "OpenCode",
  isAvailable: (env: Env): boolean => resolveOpencodeBin(env) !== null,
  listModels,
  runTurn,
  promoteAndOpen: (request: BackendOpenRequest): Promise<OpenSessionResult> => promoteAndOpenSession(request),
  setup: (request: BackendSetupRequest): BackendSetupResult => setupQdoAgent(request),
  cancel: cancelActiveTurn,
};
