// allow: SIZE_OK - context formatting, redaction, and truncation behavioral suite
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { collectShellContext, parseExitCode, redactSecrets, truncatePipedInput } from "../src/context";
import type { Env } from "../src/types";

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-context-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

function writeScript(binDir: string, name: string, body: string): void {
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, name), `${body}\n`, { mode: 0o755 });
}

function binEnv(extra: Record<string, string> = {}): Env {
  const bin = path.join(directory, "bin");
  return { HOME: directory, PATH: `${bin}:${process.env["PATH"] ?? ""}`, ...extra };
}

describe("redactSecrets", () => {
  it("redacts secret assignments, flags, bearer tokens, and provider token formats", () => {
    const input = [
      "API_KEY=abc123",
      'MY_SECRET="top secret"',
      "export DB_PASSWORD='hunter2'",
      "curl --password hunter2 --token=tok_123 --api-key key_456",
      "Authorization: Bearer eyJhbGciOi",
      "ghp_abcdef123456 gho_12345678 sk-proj-secretvalue xoxb-123-456 AIzaSyABCDEF123",
    ].join(" ");
    const output = redactSecrets(input);
    const secrets = [
      "abc123",
      "top secret",
      "hunter2",
      "tok_123",
      "key_456",
      "eyJhbGciOi",
      "ghp_abcdef123456",
      "gho_12345678",
      "sk-proj-secretvalue",
      "xoxb-123-456",
      "AIzaSyABCDEF123",
    ];
    expect(secrets.filter((secret) => output.includes(secret))).toEqual([]);
    expect(output).toContain("API_KEY=[REDACTED]");
    expect(output).toContain("Authorization: Bearer [REDACTED]");
  });

  it("leaves non-secret assignments and ordinary prose untouched", () => {
    const text = "PATH=/usr/bin:/bin HOME=/home/aaron count=42 git status";
    expect(redactSecrets(text)).toBe(text);
  });
});

describe("truncatePipedInput", () => {
  it("returns input at the 48 KiB limit unchanged", () => {
    const exact = "a".repeat(48 * 1024);
    expect(truncatePipedInput(exact)).toBe(exact);
  });

  it("keeps the first 16 KiB and last 32 KiB with the omitted byte count", () => {
    const head = "H".repeat(16 * 1024);
    const middle = "M".repeat(10 * 1024);
    const tail = "T".repeat(32 * 1024);
    const output = truncatePipedInput(head + middle + tail);
    expect(output).toBe(`${head}\n... [truncated ${10 * 1024} bytes] ...\n${tail}`);
  });
});

describe("parseExitCode", () => {
  it("parses numeric exit codes and defaults invalid or missing values to zero", () => {
    expect(parseExitCode("7")).toBe(7);
    expect(parseExitCode(" 0 ")).toBe(0);
    expect(parseExitCode(undefined)).toBe(0);
    expect(parseExitCode("")).toBe(0);
    expect(parseExitCode("not-a-number")).toBe(0);
  });
});

describe("collectShellContext", () => {
  it("formats cwd, os, shell, and git summary", () => {
    writeScript(
      path.join(directory, "bin"),
      "git",
      [
        "#!/usr/bin/env bash",
        'if [[ "$1" == "rev-parse" ]]; then echo "main"; exit 0; fi',
        'if [[ "$1" == "status" ]]; then printf " M a\\n?? b\\n"; exit 0; fi',
        "exit 1",
      ].join("\n"),
    );
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const context = collectShellContext({
      cwd,
      prompt: "what changed?",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ QDO_SHELL: "zsh" }),
    });
    expect(context.startsWith("<shell_context>\n")).toBe(true);
    expect(context.endsWith("\n</shell_context>")).toBe(true);
    expect(context).toContain(`cwd: ${cwd}`);
    expect(context).toContain("shell: zsh");
    expect(context).toContain("git: main (2 dirty)");
    expect(context).toContain("os: ");
    expect(context).not.toContain("last_command:");
    expect(context).not.toContain("piped_input:");
    expect(context).not.toContain("screen:");
  });

  it("falls back to SHELL when QDO_SHELL is not set", () => {
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const context = collectShellContext({
      cwd,
      prompt: "hi",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ SHELL: "/usr/bin/bash" }),
    });
    expect(context).toContain("shell: bash");
  });

  it("includes redacted last command and exit code when the previous command failed or is referenced", () => {
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const failed = collectShellContext({
      cwd,
      prompt: "why did that fail?",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "1", QDO_LAST_CMD: "curl --password hunter2 API_KEY=abc123" }),
    });
    expect(failed).toContain("last_command: curl --password [REDACTED] API_KEY=[REDACTED]");
    expect(failed).toContain("last_exit: 1");
    expect(failed).not.toContain("hunter2");
    expect(failed).not.toContain("abc123");

    const referenced = collectShellContext({
      cwd,
      prompt: "show the last output",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "0", QDO_LAST_CMD: "pwd" }),
    });
    expect(referenced).toContain("last_command: pwd");
    expect(referenced).toContain("last_exit: 0");

    const unrelated = collectShellContext({
      cwd,
      prompt: "list files",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "0", QDO_LAST_CMD: "pwd" }),
    });
    expect(unrelated).not.toContain("last_command:");
  });

  it("includes piped input with secrets redacted", () => {
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const context = collectShellContext({
      cwd,
      prompt: "summarize",
      continueSession: false,
      screen: false,
      delta: false,
      previousCwd: null,
      pipedInput: "TOKEN=supersecret\nline two",
      env: binEnv(),
    });
    expect(context).toContain("piped_input:");
    expect(context).toContain("TOKEN=[REDACTED]");
    expect(context).toContain("line two");
    expect(context).not.toContain("supersecret");
  });

  it("uses delta context for continued sessions", () => {
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const unchanged = collectShellContext({
      cwd,
      prompt: "follow up",
      continueSession: true,
      screen: false,
      delta: true,
      previousCwd: cwd,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "0", QDO_LAST_CMD: "ls" }),
    });
    expect(unchanged).toBe("");

    const moved = collectShellContext({
      cwd,
      prompt: "follow up",
      continueSession: true,
      screen: false,
      delta: true,
      previousCwd: path.join(directory, "elsewhere"),
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "0", QDO_LAST_CMD: "ls" }),
    });
    expect(moved).toContain(`cwd: ${cwd}`);
    expect(moved).not.toContain("os:");
    expect(moved).not.toContain("shell:");
    expect(moved).not.toContain("git:");

    const failed = collectShellContext({
      cwd,
      prompt: "follow up",
      continueSession: true,
      screen: false,
      delta: true,
      previousCwd: cwd,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "2", QDO_LAST_CMD: "make test" }),
    });
    expect(failed).toContain("last_command: make test");
    expect(failed).toContain("last_exit: 2");
  });

  it("captures and sanitizes tmux pane output only when tmux is active", () => {
    writeScript(
      path.join(directory, "bin"),
      "tmux",
      ["#!/usr/bin/env bash", "printf '\\033[31mred line\\033[0m\\nAPI_KEY=abc123\\n'"].join("\n"),
    );
    const cwd = path.join(directory, "work");
    fs.mkdirSync(cwd);
    const context = collectShellContext({
      cwd,
      prompt: "look at screen",
      continueSession: false,
      screen: true,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ TMUX: "1", QDO_LAST_EXIT: "0" }),
    });
    expect(context).toContain("screen:");
    expect(context).toContain("red line");
    expect(context).toContain("API_KEY=[REDACTED]");
    expect(context).not.toContain("\x1b");
    expect(context).not.toContain("abc123");

    const noTmux = collectShellContext({
      cwd,
      prompt: "look at screen",
      continueSession: false,
      screen: true,
      delta: false,
      previousCwd: null,
      pipedInput: null,
      env: binEnv({ QDO_LAST_EXIT: "0" }),
    });
    expect(noTmux).not.toContain("screen:");
  });
});
