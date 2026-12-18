import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { configHome, resolveOpencodeBin, stripJsonComments } from "../path-util";
import type { BackendOpenRequest, OpenSessionResult } from "./types";
import type { Env } from "../types";

export function readDefaultAgent(env: Env): string {
  const directory = path.join(configHome(env), "opencode");
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    const file = path.join(directory, name);
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error instanceof Error) continue;
      throw error;
    }
    const match = /"default_agent"\s*:\s*"([^"]+)"/.exec(stripJsonComments(text));
    if (match !== null && match[1] !== undefined && match[1] !== "") return match[1];
  }
  return "build";
}

function promoteSession(bin: string, env: Env, sessionId: string): void {
  const agent = readDefaultAgent(env);
  const calls: readonly { readonly method: string; readonly requestPath: string; readonly data: string }[] = [
    { method: "PATCH", requestPath: `/api/session/${sessionId}`, data: '{"archived":false}' },
    { method: "POST", requestPath: `/api/session/${sessionId}/agent`, data: JSON.stringify({ agent }) },
  ];
  for (const call of calls) {
    spawnSync(bin, ["api", call.method, call.requestPath, "--data", call.data], {
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 5000,
      env: { ...env },
    });
  }
}

interface SpawnOpenRequest {
  readonly bin: string;
  readonly args: readonly string[];
  readonly env: Env;
  readonly ttyFd: number | null;
}

function spawnOpenSession(request: SpawnOpenRequest): Promise<OpenSessionResult> {
  return new Promise((resolve) => {
    const child = spawn(request.bin, [...request.args], {
      stdio: [request.ttyFd ?? "inherit", "inherit", "inherit"],
      env: { ...request.env },
    });
    child.once("error", (error: Error) => {
      resolve({ ok: false, error: `failed to launch opencode: ${error.message}` });
    });
    child.once("close", (code: number | null) => {
      resolve({ ok: true, exitCode: code ?? 1 });
    });
  });
}

export async function promoteAndOpenSession(request: BackendOpenRequest): Promise<OpenSessionResult> {
  const bin = resolveOpencodeBin(request.env);
  if (bin === null) return { ok: false, error: "opencode CLI not found in PATH." };
  if (process.stdout.isTTY !== true) {
    return { ok: false, error: "cannot open interactive OpenCode without a TTY." };
  }
  promoteSession(bin, request.env, request.sessionId);
  let ttyFd: number | null = null;
  if (process.stdin.isTTY !== true) {
    try {
      ttyFd = fs.openSync("/dev/tty", "r");
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return { ok: false, error: "cannot attach /dev/tty to open interactive OpenCode." };
    }
  }
  try {
    const args = request.mini ? ["mini", "-s", request.sessionId] : ["-s", request.sessionId];
    return await spawnOpenSession({ bin, args, env: request.env, ttyFd });
  } finally {
    if (ttyFd !== null) fs.closeSync(ttyFd);
  }
}
