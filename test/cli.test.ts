// allow: SIZE_OK - end-to-end CLI and Node bundle behavioral suite
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { findOnPath } from "../src/path-util";
import { mergedEnv, runPty, runPtyInteractive, shQuote, writeExecutable } from "./helpers";

const ROOT = path.resolve(import.meta.dir, "..");
const CLI_SRC = path.join(ROOT, "src", "index.ts");

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-cli-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

function baseEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return mergedEnv({
    PATH: `${path.join(directory, "bin")}:${process.env["PATH"] ?? ""}`,
    HOME: directory,
    XDG_CONFIG_HOME: path.join(directory, "config"),
    XDG_STATE_HOME: path.join(directory, "state"),
    TERM: "xterm-256color",
    ...extra,
  });
}

function ndjsonFor(responseText: string, sessionId = "ses_test"): string {
  return [
    JSON.stringify({ type: "step_start", sessionID: sessionId, part: { type: "step-start" } }),
    JSON.stringify({ type: "text", sessionID: sessionId, part: { id: "p", type: "text", text: responseText } }),
    JSON.stringify({ type: "step_finish", sessionID: sessionId, part: { type: "step-finish", reason: "stop" } }),
  ].join("\n");
}

function useStaticResponse(responseText: string): Readonly<Record<string, string>> {
  const file = path.join(directory, "response.ndjson");
  fs.writeFileSync(file, `${ndjsonFor(responseText)}\n`, "utf8");
  writeExecutable(path.join(directory, "bin", "opencode"), ['#!/usr/bin/env bash', 'cat "$FAKE_NDJSON_FILE"'].join("\n"));
  return { FAKE_NDJSON_FILE: file };
}

function useDynamicResponse(scriptBody: string): void {
  writeExecutable(path.join(directory, "bin", "opencode"), `#!/usr/bin/env node\n${scriptBody}`);
}

function cliCommand(args: readonly string[]): string {
  return [process.execPath, CLI_SRC, ...args].map(shQuote).join(" ");
}

function runCli(args: readonly string[], env: Readonly<Record<string, string>>, input = "") {
  return spawnSync(process.execPath, [CLI_SRC, ...args], {
    env: mergedEnv(env),
    encoding: "utf8",
    input,
    timeout: 20000,
  });
}

function runCliPty(args: readonly string[], env: Readonly<Record<string, string>>, input = "") {
  return runPty(cliCommand(args), env, input);
}

describe("qdo ask presentation", () => {
  it("executes safe commands immediately on a TTY and prints the dollar command in gray", () => {
    const env = baseEnv(useStaticResponse("<<<CMD>>>\necho AUTO_OK\n<<<NOTE>>>\nprints ok\n<<<SAFE>>>"));
    const result = runCliPty(["ask", "run", "it"], env);
    expect(result.status).toBe(0);
    expect(result.output).toContain("AUTO_OK");
    expect(result.output).toContain("\x1b[90m$ echo AUTO_OK\x1b[0m");
  });

  it("emits zero ANSI escapes in interactive TTYs when NO_COLOR or TERM=dumb is set", () => {
    const env = baseEnv(useStaticResponse("<<<CMD>>>\necho NO_COLOR_AUTO\n<<<NOTE>>>\nnote\n<<<SAFE>>>"));
    for (const overrides of [
      { NO_COLOR: "1", TERM: "xterm-256color" },
      { TERM: "dumb" },
    ]) {
      const result = runCliPty(["ask", "run", "it"], { ...env, ...overrides });
      expect(result.status).toBe(0);
      expect(result.output).toContain("$ echo NO_COLOR_AUTO");
      expect(result.output).toContain("NO_COLOR_AUTO");
      expect(result.output.includes("\x1b")).toBe(false);
    }
  });

  it("still renders markdown headings when color is enabled on a TTY", () => {
    const env = baseEnv(useStaticResponse("<<<ANSWER>>>\n# Heading\ntext with `code`"));
    const result = runCliPty(["ask", "explain"], env);
    expect(result.status).toBe(0);
    expect(result.output).toContain("\x1b[95m\x1b[1mHeading\x1b[0m");
    expect(result.output).toContain("\x1b[36mcode\x1b[0m");
  });

  it("prints plain answers and commands for non-TTY output and --raw", () => {
    const env = baseEnv(useStaticResponse("<<<CMD>>>\necho PLAIN_COMMAND\n<<<SAFE>>>"));
    const plain = runCli(["ask", "do it"], env);
    expect(plain.status).toBe(0);
    expect(plain.stdout).toContain("echo PLAIN_COMMAND");
    expect(plain.stdout.includes("\x1b")).toBe(false);

    const answerEnv = baseEnv(useStaticResponse("<<<ANSWER>>>\n# Heading\ntext"));
    const raw = runCliPty(["ask", "-R", "explain"], answerEnv);
    expect(raw.status).toBe(0);
    expect(raw.output).toContain("# Heading");
    expect(raw.output).not.toContain("\x1b[95m\x1b[1mHeading");
    expect(raw.output).not.toContain("\x1b[36m");
  });

  it("prints dry-run commands in gray on a TTY and plain on --raw or non-TTY without executing", () => {
    const target = path.join(directory, "dry-run-target");
    const env = baseEnv(useStaticResponse(`<<<CMD>>>\ntouch ${target}\n<<<SAFE>>>`));

    const gray = runCliPty(["ask", "-n", "create file"], env);
    expect(gray.status).toBe(0);
    expect(gray.output).toContain(`\x1b[90mtouch ${target}\x1b[0m`);
    expect(fs.existsSync(target)).toBe(false);

    const raw = runCliPty(["ask", "-n", "-R", "create file"], env);
    expect(raw.status).toBe(0);
    expect(raw.output).toContain(`touch ${target}`);
    expect(raw.output).not.toContain("\x1b[90m");
    expect(fs.existsSync(target)).toBe(false);

    const plain = runCli(["ask", "-n", "create file"], env);
    expect(plain.status).toBe(0);
    expect(plain.stdout).toContain(`touch ${target}`);
    expect(plain.stdout.includes("\x1b")).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
  });

  it("prints raw commands without executing them", () => {
    const target = path.join(directory, "raw-target");
    const env = baseEnv(useStaticResponse(`<<<CMD>>>\ntouch ${target}\n<<<SAFE>>>`));
    const result = runCliPty(["ask", "-R", "create file"], env);
    expect(result.status).toBe(0);
    expect(result.output).toContain(`touch ${target}`);
    expect(result.output).not.toContain("\x1b[90m");
    expect(fs.existsSync(target)).toBe(false);
  });
});

describe("qdo ask safety and interaction", () => {
  it("gates destructive commands behind Enter (quit) versus r (run) and -y (immediate)", async () => {
    const env = baseEnv(
      useStaticResponse(
        `<<<CMD>>>\nrm -f ${path.join(directory, "victim")}\n<<<NOTE>>>\nremoves file\n<<<SAFE>>>`,
      ),
    );
    const victim = path.join(directory, "victim");

    fs.writeFileSync(victim, "x");
    const quit = await runPtyInteractive(cliCommand(["ask", "remove it"]), env, {
      waitFor: "ollow-up",
      send: "\r",
    });
    expect(quit.status).toBe(0);
    expect(quit.output).toContain("Destructive:");
    expect(quit.output).toContain(`$ rm -f ${victim}`);
    expect(fs.existsSync(victim)).toBe(true);

    const run = await runPtyInteractive(cliCommand(["ask", "remove it"]), env, {
      waitFor: "ollow-up",
      send: "r",
    });
    expect(run.status).toBe(0);
    expect(fs.existsSync(victim)).toBe(false);

    fs.writeFileSync(victim, "x");
    const yes = runCliPty(["ask", "-y", "remove it"], env);
    expect(yes.status).toBe(0);
    expect(yes.output).toContain("Destructive:");
    expect(yes.output).toContain(`$ rm -f ${victim}`);
    expect(fs.existsSync(victim)).toBe(false);
  });

  it("previews safe commands with -i and runs them on Enter", async () => {
    const env = baseEnv(useStaticResponse("<<<CMD>>>\necho ASK_PREVIEW_OK\n<<<SAFE>>>"));
    const result = await runPtyInteractive(cliCommand(["ask", "-i", "run it"]), env, {
      waitFor: "ollow-up",
      send: "\r",
    });
    expect(result.status).toBe(0);
    expect(result.output).toContain("$ echo ASK_PREVIEW_OK");
    expect(result.output).toContain("ASK_PREVIEW_OK");
  });
});

describe("qdo ask context and retries", () => {
  it("includes piped stdin as redacted context for the backend", () => {
    useDynamicResponse(
      [
        'const message = process.argv[process.argv.length - 1] ?? "";',
        'const ok = message.includes("PIPED_LINE_TOKEN") && message.includes("API_KEY=[REDACTED]") && !message.includes("supersecret");',
        'const response = "<<<CMD>>>\\necho " + (ok ? "PIPED_OK" : "PIPED_FAIL") + "\\n<<<SAFE>>>";',
        'const sid = "ses_pipe";',
        "const lines = [",
        '  { type: "step_start", sessionID: sid, part: { type: "step-start" } },',
        '  { type: "text", sessionID: sid, part: { id: "p", type: "text", text: response } },',
        '  { type: "step_finish", sessionID: sid, part: { type: "step-finish", reason: "stop" } },',
        "];",
        'for (const line of lines) console.log(JSON.stringify(line));',
      ].join("\n"),
    );
    const command = `printf %s ${shQuote("API_KEY=supersecret PIPED_LINE_TOKEN\n")} | ${cliCommand(["ask", "why did this fail"])}`;
    const result = runPty(command, baseEnv());
    expect(result.status).toBe(0);
    expect(result.output).toContain("PIPED_OK");
    expect(result.output).not.toContain("PIPED_FAIL");
  });

  it("keeps 'init a repo' as the prompt when invoked through qdo ask", () => {
    useDynamicResponse(
      [
        'const message = process.argv[process.argv.length - 1] ?? "";',
        'const ok = message.includes("init a repo");',
        'const response = "<<<CMD>>>\\necho " + (ok ? "INIT_PROMPT_OK" : "INIT_PROMPT_FAIL") + "\\n<<<SAFE>>>";',
        'const sid = "ses_a";',
        "const lines = [",
        '  { type: "step_start", sessionID: sid, part: { type: "step-start" } },',
        '  { type: "text", sessionID: sid, part: { id: "p", type: "text", text: response } },',
        "];",
        'for (const line of lines) console.log(JSON.stringify(line));',
      ].join("\n"),
    );
    const result = runCliPty(["ask", "init", "a", "repo"], baseEnv());
    expect(result.status).toBe(0);
    expect(result.output).toContain("INIT_PROMPT_OK");
  });

  it("retries once when the command references a missing executable and can recover", () => {
    const counter = path.join(directory, "counter");
    useDynamicResponse(
      [
        "const fs = require('node:fs');",
        'const file = process.env.FAKE_COUNTER;',
        'let count = 0;',
        'try { count = Number(fs.readFileSync(file, "utf8")); } catch {}',
        "count += 1;",
        'fs.writeFileSync(file, String(count));',
        'const response = count === 1',
        '  ? "<<<CMD>>>\\ndefinitely-missing-cmd-xyz\\n<<<SAFE>>>"',
        '  : "<<<CMD>>>\\necho RETRIED_OK\\n<<<SAFE>>>";',
        'const sid = "ses_retry";',
        "const lines = [",
        '  { type: "step_start", sessionID: sid, part: { type: "step-start" } },',
        '  { type: "text", sessionID: sid, part: { id: "p", type: "text", text: response } },',
        "];",
        'for (const line of lines) console.log(JSON.stringify(line));',
      ].join("\n"),
    );
    const env = baseEnv({ FAKE_COUNTER: counter });
    const result = runCliPty(["ask", "do the thing"], env);
    expect(result.status).toBe(0);
    expect(result.output).toContain("RETRIED_OK");
    expect(fs.readFileSync(counter, "utf8")).toBe("2");
  });

  it("caps missing-binary retries at one and reports the missing executable on non-TTY output", () => {
    const counter = path.join(directory, "counter");
    useDynamicResponse(
      [
        "const fs = require('node:fs');",
        'const file = process.env.FAKE_COUNTER;',
        'let count = 0;',
        'try { count = Number(fs.readFileSync(file, "utf8")); } catch {}',
        "count += 1;",
        'fs.writeFileSync(file, String(count));',
        'const response = "<<<CMD>>>\\ndefinitely-missing-cmd-xyz\\n<<<SAFE>>>";',
        'const sid = "ses_cap";',
        "const lines = [",
        '  { type: "step_start", sessionID: sid, part: { type: "step-start" } },',
        '  { type: "text", sessionID: sid, part: { id: "p", type: "text", text: response } },',
        "];",
        'for (const line of lines) console.log(JSON.stringify(line));',
      ].join("\n"),
    );
    const result = runCli(["ask", "do the thing"], baseEnv({ FAKE_COUNTER: counter }));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("definitely-missing-cmd-xyz");
    expect(result.stderr).toContain("'definitely-missing-cmd-xyz' is not installed in PATH");
    expect(fs.readFileSync(counter, "utf8")).toBe("2");
  });
});

describe("qdo subcommands", () => {
  it("prints version and help", () => {
    const env = baseEnv();
    const version = runCli(["--version"], env);
    expect(version.status).toBe(0);
    expect(version.stdout).toContain("0.1.0");
    const help = runCli(["--help"], env);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage:");
    expect(help.stdout).toContain("qdo init");
  });

  it("reports unknown backends with the supported list", () => {
    const result = runCli(["ask", "-b", "nope", "hi"], baseEnv());
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unknown backend 'nope'");
    expect(result.stderr).toContain("opencode");
  });

  it("sets up the opencode agent and protects unmanaged files unless --force is passed", () => {
    const env = baseEnv();
    const first = runCli(["setup"], env);
    expect(first.status).toBe(0);
    const agentFile = path.join(directory, "config", "opencode", "agents", "qdo.md");
    expect(fs.existsSync(agentFile)).toBe(true);
    expect(fs.readFileSync(agentFile, "utf8")).toContain("<!-- managed by qdo -->");
    expect(/^model:/m.test(fs.readFileSync(agentFile, "utf8"))).toBe(false);

    const pinned = runCli(["setup", "--model", "provider/model-z"], env);
    expect(pinned.status).toBe(0);
    expect(fs.readFileSync(agentFile, "utf8")).toContain("model: provider/model-z");

    fs.writeFileSync(agentFile, "custom unmanaged\n");
    const refused = runCli(["setup"], env);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("Refusing to overwrite");
    const forced = runCli(["setup", "--force"], env);
    expect(forced.status).toBe(0);
    expect(fs.readFileSync(agentFile, "utf8")).toContain("<!-- managed by qdo -->");
  });

  it("emits shell init scripts that pass bash -n and shellcheck", () => {
    const env = baseEnv();
    const result = runCli(["init", "bash"], env);
    expect(result.status).toBe(0);
    const syntax = spawnSync("bash", ["-n"], { input: result.stdout, encoding: "utf8" });
    expect(syntax.status).toBe(0);
    const shellcheck = findOnPath("shellcheck", process.env);
    if (shellcheck !== null) {
      const lint = spawnSync(shellcheck, ["-s", "bash", "-"], { input: result.stdout, encoding: "utf8" });
      expect(lint.stdout).toBe("");
      expect(lint.status).toBe(0);
    }
    const invalid = runCli(["init", "bash", "--cmd", "bad name"], env);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("Invalid command name");
  });

  it("runs the built dist/qdo.js Node bundle via node for version, help, init, and ask", () => {
    const outfile = path.join(ROOT, "dist", "qdo.js");
    const build = spawnSync(process.execPath, ["build", CLI_SRC, "--outfile", outfile, "--target", "node"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30000,
    });
    expect(build.status).toBe(0);
    const nodeBin = findOnPath("node", process.env);
    if (nodeBin === null) throw new Error("node executable not found for bundle test");

    const env = baseEnv(useStaticResponse("<<<CMD>>>\necho NODE_BUNDLE_OK\n<<<SAFE>>>"));
    const version = spawnSync(nodeBin, [outfile, "--version"], { encoding: "utf8", env, timeout: 20000 });
    expect(version.status).toBe(0);
    expect(version.stdout).toContain("0.1.0");

    const help = spawnSync(nodeBin, [outfile, "--help"], { encoding: "utf8", env, timeout: 20000 });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage:");

    const init = spawnSync(nodeBin, [outfile, "init", "bash"], { encoding: "utf8", env, timeout: 20000 });
    expect(init.status).toBe(0);
    const syntax = spawnSync("bash", ["-n"], { input: init.stdout, encoding: "utf8" });
    expect(syntax.status).toBe(0);

    const ask = spawnSync(nodeBin, [outfile, "ask", "run it"], {
      encoding: "utf8",
      env,
      input: "",
      timeout: 20000,
    });
    expect(ask.status).toBe(0);
    expect(ask.stdout).toContain("echo NODE_BUNDLE_OK");
  });
});
