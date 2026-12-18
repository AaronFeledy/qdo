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

export interface InteractiveTrigger {
  readonly waitFor: string;
  readonly send: string;
}

const PTY_RUNNER_PY = [
  "import os, pty, select, subprocess, sys, time",
  "cmd = sys.argv[1]",
  "wait_for = sys.argv[2].encode('utf-8') if len(sys.argv) > 2 else b''",
  "send_data = sys.argv[3].encode('utf-8') if len(sys.argv) > 3 else b''",
  "master, slave = pty.openpty()",
  "proc = subprocess.Popen(['/bin/bash', '-c', cmd], stdin=slave, stdout=slave, stderr=slave, close_fds=True, start_new_session=True)",
  "os.close(slave)",
  "out = bytearray()",
  "sent = (len(send_data) == 0)",
  "if not sent and len(wait_for) == 0:",
  "    os.write(master, send_data)",
  "    sent = True",
  "deadline = time.time() + 18.0",
  "while time.time() < deadline:",
  "    r, _, _ = select.select([master], [], [], 0.05)",
  "    if r:",
  "        try:",
  "            chunk = os.read(master, 4096)",
  "        except OSError:",
  "            break",
  "        if not chunk:",
  "            break",
  "        out.extend(chunk)",
  "        if not sent and wait_for in out:",
  "            os.write(master, send_data)",
  "            sent = True",
  "    elif proc.poll() is not None:",
  "        break",
  "os.close(master)",
  "if proc.poll() is None:",
  "    proc.kill()",
  "code = proc.wait()",
  "sys.stdout.buffer.write(out)",
  "sys.stdout.buffer.flush()",
  "sys.exit(code if code >= 0 else 128 + (-code))",
].join("\n");

export function runPty(
  shellCommand: string,
  env: Readonly<Record<string, string>>,
  input = "",
): PtyResult {
  const result = spawnSync("python3", ["-c", PTY_RUNNER_PY, shellCommand, "", input], {
    env: mergedEnv(env),
    encoding: "utf8",
    timeout: 20000,
  });
  return {
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

export function runPtyInteractive(
  shellCommand: string,
  env: Readonly<Record<string, string>>,
  trigger: InteractiveTrigger,
): Promise<PtyResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", ["-c", PTY_RUNNER_PY, shellCommand, trigger.waitFor, trigger.send], {
      env: mergedEnv(env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ status: null, output: `${output}\n[timeout waiting for "${trigger.waitFor}"]` });
    }, 20000);
    const onData = (chunk: Buffer | string): void => {
      output += typeof chunk === "string" ? chunk : chunk.toString("utf8");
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
