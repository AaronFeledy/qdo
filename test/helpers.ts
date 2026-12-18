import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export function mergedEnv(overrides: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(overrides)) env[key] = value;
  return env;
}

export function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function writeExecutable(file: string, content: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${content}\n`, { mode: 0o755 });
  return file;
}

export interface PtyResult {
  readonly status: number | null;
  readonly output: string;
}

function scriptArgs(shellCommand: string): readonly string[] {
  return process.platform === "darwin"
    ? ["-q", "/dev/null", "/bin/bash", "-c", shellCommand]
    : ["-qec", shellCommand, "/dev/null"];
}

export function runPty(
  shellCommand: string,
  env: Readonly<Record<string, string>>,
  input = "",
): PtyResult {
  const result = spawnSync("script", [...scriptArgs(shellCommand)], {
    env: mergedEnv(env),
    encoding: "utf8",
    input,
    timeout: 20000,
  });
  return {
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

export interface InteractiveTrigger {
  readonly waitFor: string;
  readonly send: string;
}

export function runPtyInteractive(
  shellCommand: string,
  env: Readonly<Record<string, string>>,
  trigger: InteractiveTrigger,
): Promise<PtyResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("script", [...scriptArgs(shellCommand)], {
      env: mergedEnv(env),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let sent = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ status: null, output: `${output}\n[timeout waiting for "${trigger.waitFor}"]` });
    }, 15000);
    const onData = (chunk: Buffer | string): void => {
      output += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (!sent && output.includes(trigger.waitFor)) {
        sent = true;
        if (child.stdin !== null) child.stdin.write(trigger.send);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("error", (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code: number | null) => {
      clearTimeout(timer);
      resolve({ status: code, output });
    });
  });
}
