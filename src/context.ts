import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { Buffer } from "node:buffer";
import { basenameOf } from "./shell-ast";
import { collapseWhitespace, shorten, stripAnsi } from "./text";
import type { Env } from "./types";

const PIPED_INPUT_LIMIT = 48 * 1024;
const PIPED_HEAD_LIMIT = 16 * 1024;
const PIPED_TAIL_LIMIT = 32 * 1024;
const SCREEN_LIMIT = 4096;

const SECRET_NAME_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|PASS|AUTH|CREDENTIAL)/i;

export function redactSecrets(text: string): string {
  let result = text.replace(
    /\b([A-Za-z_][A-Za-z0-9_]*)=(?:"[^"]*"|'[^']*'|[^\s'"]+)/g,
    (match: string, name: string): string => (SECRET_NAME_RE.test(name) ? `${name}=[REDACTED]` : match),
  );
  result = result.replace(
    /(--(?:password|token|secret|api-key)(?:=|\s+))(?:"[^"]*"|'[^']*'|[^\s'"]+)/gi,
    (_match: string, prefix: string): string => `${prefix}[REDACTED]`,
  );
  result = result.replace(
    /(Authorization:\s*Bearer\s+)\S+/gi,
    (_match: string, prefix: string): string => `${prefix}[REDACTED]`,
  );
  result = result.replace(/\bgh[pousr]_[A-Za-z0-9]{4,}/g, "[REDACTED]");
  result = result.replace(/\bsk-[A-Za-z0-9_-]{4,}/g, "[REDACTED]");
  result = result.replace(/\bxox[baprs]-[A-Za-z0-9-]+/g, "[REDACTED]");
  result = result.replace(/\bAIza[A-Za-z0-9_-]+/g, "[REDACTED]");
  return result;
}

export function truncatePipedInput(input: string): string {
  const bytes = Buffer.from(input, "utf8");
  if (bytes.length <= PIPED_INPUT_LIMIT) return input;
  const omitted = bytes.length - PIPED_HEAD_LIMIT - PIPED_TAIL_LIMIT;
  const head = bytes.subarray(0, PIPED_HEAD_LIMIT).toString("utf8");
  const tail = bytes.subarray(bytes.length - PIPED_TAIL_LIMIT).toString("utf8");
  return `${head}\n... [truncated ${omitted} bytes] ...\n${tail}`;
}

export function parseExitCode(raw: string | undefined): number {
  if (raw === undefined) return 0;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

interface CaptureRequest {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
  readonly cwd: string | null;
  readonly env: Env;
}

function runCapture(request: CaptureRequest): string | null {
  const result =
    request.cwd === null
      ? spawnSync(request.cmd, [...request.args], {
          timeout: request.timeoutMs,
          stdio: ["ignore", "pipe", "ignore"],
          encoding: "utf8",
          env: { ...request.env },
        })
      : spawnSync(request.cmd, [...request.args], {
          cwd: request.cwd,
          timeout: request.timeoutMs,
          stdio: ["ignore", "pipe", "ignore"],
          encoding: "utf8",
          env: { ...request.env },
        });
  if (result.error !== undefined || result.status !== 0) return null;
  if (typeof result.stdout !== "string") return null;
  return result.stdout;
}

function detectOsLabel(): string {
  let version = "";
  try {
    version = fs.readFileSync("/proc/version", "utf8");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  const isWslHost = /microsoft/i.test(version);
  const isWsl2 = /microsoft-standard|wsl2/i.test(version);
  let distro = "";
  try {
    const osRelease = fs.readFileSync("/etc/os-release", "utf8");
    const match = /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(osRelease);
    if (match !== null && match[1] !== undefined) distro = match[1].trim();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  if (isWslHost) {
    const label = isWsl2 ? "WSL2" : "WSL1";
    return distro !== "" ? `${label} ${distro}` : label;
  }
  if (distro !== "") return `Linux ${distro}`;
  return process.platform;
}

function detectGitSummary(cwd: string, env: Env): string | null {
  const branchOutput = runCapture({
    cmd: "git",
    args: ["rev-parse", "--abbrev-ref", "HEAD"],
    timeoutMs: 300,
    cwd,
    env,
  });
  if (branchOutput === null) return null;
  const branch = branchOutput.trim() === "" ? "HEAD" : branchOutput.trim();
  const statusOutput = runCapture({
    cmd: "git",
    args: ["status", "--porcelain"],
    timeoutMs: 300,
    cwd,
    env,
  });
  if (statusOutput === null) return branch;
  const dirty = statusOutput.split("\n").filter((line) => line.trim() !== "").length;
  return `${branch} (${dirty} dirty)`;
}

function capTailBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  return bytes.subarray(bytes.length - maxBytes).toString("utf8");
}

interface ScreenRequest {
  readonly env: Env;
  readonly wantScreen: boolean;
  readonly continueSession: boolean;
  readonly lastExit: number;
}

function captureScreen(request: ScreenRequest): string | null {
  const tmux = request.env["TMUX"];
  if (tmux === undefined || tmux === "") return null;
  if (!(request.wantScreen || request.continueSession || request.lastExit !== 0)) return null;
  const raw = runCapture({
    cmd: "tmux",
    args: ["capture-pane", "-p", "-J", "-S", "-45"],
    timeoutMs: 500,
    cwd: null,
    env: request.env,
  });
  if (raw === null) return null;
  const cleaned = stripAnsi(raw)
    .split("\n")
    .map((line) => line.replace(/\s+$/u, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
  if (cleaned.trim() === "") return null;
  return capTailBytes(redactSecrets(cleaned), SCREEN_LIMIT);
}

export interface ContextOptions {
  readonly cwd: string;
  readonly prompt: string;
  readonly continueSession: boolean;
  readonly screen: boolean;
  readonly delta: boolean;
  readonly previousCwd: string | null;
  readonly pipedInput: string | null;
  readonly env: Env;
}

export function collectShellContext(options: ContextOptions): string {
  const env = options.env;
  const lastExit = parseExitCode(env["QDO_LAST_EXIT"]);
  const lastCmd = (env["QDO_LAST_CMD"] ?? "").trim();
  const referencesPrevious = /\b(?:previous|last|that|failed|error)\b/i.test(options.prompt);
  const includeCwd = !options.delta || options.previousCwd === null || options.previousCwd !== options.cwd;
  const lines: string[] = [];
  if (includeCwd) lines.push(`cwd: ${options.cwd}`);
  if (!options.delta) {
    lines.push(`os: ${detectOsLabel()}`);
    const shellName = basenameOf(env["QDO_SHELL"] ?? env["SHELL"] ?? "sh") || "sh";
    lines.push(`shell: ${shellName}`);
    const git = detectGitSummary(options.cwd, env);
    if (git !== null) lines.push(`git: ${git}`);
  }
  const failedCommand = lastExit !== 0 && lastCmd !== "";
  const relevantLast = lastExit !== 0 || options.continueSession || options.screen || referencesPrevious;
  const includeLast = options.delta ? failedCommand : relevantLast && lastCmd !== "";
  if (includeLast) {
    lines.push(`last_command: ${shorten(collapseWhitespace(redactSecrets(lastCmd)), 500)}`);
    lines.push(`last_exit: ${lastExit}`);
  }
  const screen = captureScreen({
    env,
    wantScreen: options.screen,
    continueSession: options.continueSession,
    lastExit,
  });
  if (screen !== null) {
    lines.push("screen:");
    lines.push(screen);
  }
  if (options.pipedInput !== null) {
    lines.push("piped_input:");
    lines.push(redactSecrets(options.pipedInput));
  }
  if (lines.length === 0) return "";
  return `<shell_context>\n${lines.join("\n")}\n</shell_context>`;
}
