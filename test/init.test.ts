// allow: SIZE_OK - shell init generation and live wrapper behavioral suite
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { generateInit, validateCommandName } from "../src/init/index";
import { findOnPath } from "../src/path-util";
import type { InitOptions, ShellName } from "../src/types";
import { mergedEnv, runPty, shQuote, writeExecutable } from "./helpers";

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-init-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

function initOptions(
  shell: ShellName,
  extra: { readonly cmd?: string; readonly continueCmd?: string; readonly aliases?: boolean } = {},
): InitOptions {
  return {
    shell,
    cmd: extra.cmd ?? "?",
    continueCmd: extra.continueCmd ?? "??",
    aliases: extra.aliases ?? true,
  };
}

function fakeQdoScript(): string {
  return [
    "#!/usr/bin/env bash",
    "if [[ -n \"${FAKE_LOG:-}\" ]]; then",
    "  {",
    '    printf "args:%s\\n" "$*"',
    '    printf "last_exit:%s\\n" "${QDO_LAST_EXIT:-}"',
    '    printf "last_cmd:%s\\n" "${QDO_LAST_CMD:-}"',
    '    printf "shell:%s\\n" "${QDO_SHELL:-}"',
    '    printf "pid_set:%s\\n" "$([[ -n "${QDO_SHELL_PID:-}" ]] && echo yes || echo no)"',
    '    printf "known_set:%s\\n" "$([[ -n "${QDO_KNOWN_CMDS:-}" ]] && echo yes || echo no)"',
    '    printf "action_file_set:%s\\n" "$([[ -n "${QDO_ACTION_FILE:-}" ]] && echo yes || echo no)"',
    "  } > \"$FAKE_LOG\"",
    "fi",
    'if [[ -n "${FAKE_ACTION:-}" ]]; then',
    '  printf "%s\\n%s" "$FAKE_ACTION" "$FAKE_PAYLOAD" > "$QDO_ACTION_FILE"',
    "fi",
    'exit "${FAKE_EXIT:-0}"',
  ].join("\n");
}

interface WrapperFixture {
  readonly initScript: string;
  readonly script: string;
  readonly env: Record<string, string>;
}

function wrapperFixture(
  options: InitOptions,
  bodyLines: readonly string[],
  extraEnv: Readonly<Record<string, string>> = {},
): WrapperFixture {
  const fakeBin = path.join(directory, "bin");
  writeExecutable(path.join(fakeBin, "qdo"), fakeQdoScript());
  const initScript = path.join(directory, "init.sh");
  fs.writeFileSync(initScript, generateInit(options), "utf8");
  const script = path.join(directory, "run.sh");
  const lines = ["shopt -s expand_aliases", `source ${shQuote(initScript)}`, ...bodyLines];
  fs.writeFileSync(script, `${lines.join("\n")}\n`, "utf8");
  return {
    initScript,
    script,
    env: mergedEnv({
      PATH: `${fakeBin}:${process.env["PATH"] ?? ""}`,
      HOME: directory,
      XDG_STATE_HOME: path.join(directory, "state"),
      FAKE_LOG: path.join(directory, "log"),
      ...extraEnv,
    }),
  };
}

describe("validateCommandName", () => {
  it("accepts ?-prefixed, letter, digit, underscore, and dash names", () => {
    for (const name of ["?", "??", "do-it", "ask_me", "q?", "Q9"]) {
      expect(validateCommandName(name)).toBeNull();
    }
  });

  it("rejects empty names and names with whitespace or shell metacharacters", () => {
    for (const name of ["", "a b", "a;b", "a|b", "$(id)", "a'b", 'a"b', "a&b", "a\nb", "a\tb", "a>b"]) {
      expect(validateCommandName(name)).not.toBeNull();
    }
  });
});

describe("generateInit", () => {
  it("generates self-contained bash integration with aliases and action handling", () => {
    const script = generateInit(initOptions("bash"));
    expect(script).toContain("_qdo() {");
    expect(script).toContain('qdo ask "$@"');
    for (const variable of [
      "QDO_LAST_EXIT",
      "QDO_LAST_CMD",
      "QDO_SHELL_PID",
      "QDO_ACTION_FILE",
      "QDO_KNOWN_CMDS",
      "QDO_SHELL",
    ]) {
      expect(script).toContain(variable);
    }
    expect(script).toContain("cmd_open=$'\\033[90m'");
    expect(script).toContain("history -s");
    expect(script).toContain("RUN)");
    expect(script).toContain("RUN_CONFIRMED)");
    expect(script).toContain("EDIT)");
    expect(script).toContain("alias '?'='_qdo'");
    expect(script).toContain("alias '??'='_qdo --continue'");
  });

  it("supports custom command names and --no-aliases for bash", () => {
    const custom = generateInit(initOptions("bash", { cmd: "do-it", continueCmd: "do-again" }));
    expect(custom).toContain("alias 'do-it'='_qdo'");
    expect(custom).toContain("alias 'do-again'='_qdo --continue'");
    const noAliases = generateInit(initOptions("bash", { cmd: "do-it", aliases: false }));
    expect(noAliases).toContain("_qdo() {");
    expect(noAliases).not.toMatch(/^alias /m);
  });

  it("generates zsh integration with noglob aliases and Enter-safe confirmation", () => {
    const script = generateInit(initOptions("zsh"));
    expect(script).toContain("_qdo() {");
    expect(script).toContain('qdo ask "$@"');
    expect(script).toContain('QDO_SHELL="zsh"');
    expect(script).toContain("alias ?='noglob _qdo'");
    expect(script).toContain("alias ??='noglob _qdo --continue'");
    expect(script).toContain(
      "if [[ -n \"$reply\" && \"$reply\" != $'\\n' && \"$reply\" != $'\\r' && \"$reply\" != [yY] ]]; then",
    );
    const custom = generateInit(initOptions("zsh", { cmd: "do-it", continueCmd: "next" }));
    expect(custom).toContain("alias 'do-it'='noglob _qdo'");
    expect(custom).toContain("alias 'next'='noglob _qdo --continue'");
    const noAliases = generateInit(initOptions("zsh", { aliases: false }));
    expect(noAliases).not.toMatch(/^alias /m);
  });

  it("generates fish integration with native history, aliases, and custom names", () => {
    const script = generateInit(initOptions("fish"));
    expect(script).toContain("function _qdo");
    expect(script).toContain("QDO_SHELL=fish");
    expect(script).toContain("qdo ask $argv");
    expect(script).toContain("if set -q history[1]");
    expect(script).toContain('set h1 (string trim -- "$history[1]")');
    expect(script).toContain("if set -q history[2]");
    expect(script).toContain('set h2 (string trim -- "$history[2]")');
    expect(script).not.toContain("fc -ln");
    expect(script).toContain("string join \\n");
    expect(script).toContain("set -l editor_cmd vi");
    expect(script).not.toContain("${VISUAL:-");
    expect(script).toContain('and test "$reply" != y; and test "$reply" != Y');
    expect(script).not.toContain(' != y -a ');
    expect(script).toContain("alias '?' '_qdo'");
    expect(script).toContain("alias '??' '_qdo --continue'");
    const custom = generateInit(initOptions("fish", { cmd: "do-it", continueCmd: "next" }));
    expect(custom).toContain("alias 'do-it' '_qdo'");
    expect(custom).toContain("alias 'next' '_qdo --continue'");
    const noAliases = generateInit(initOptions("fish", { aliases: false }));
    expect(noAliases).not.toMatch(/^alias /m);
  });

  it("produces bash that passes bash -n and shellcheck with zero warnings", () => {
    const script = generateInit(initOptions("bash"));
    const syntax = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
    expect(syntax.status).toBe(0);
    expect(syntax.stderr).toBe("");
    const shellcheck = findOnPath("shellcheck", process.env);
    if (shellcheck !== null) {
      const lint = spawnSync(shellcheck, ["-s", "bash", "-"], { input: script, encoding: "utf8" });
      expect(lint.stdout).toBe("");
      expect(lint.status).toBe(0);
    }
  });

  it("produces shellcheck-clean bash for custom command names", () => {
    const shellcheck = findOnPath("shellcheck", process.env);
    if (shellcheck === null) return;
    const script = generateInit(initOptions("bash", { cmd: "do-it", continueCmd: "do-again" }));
    const lint = spawnSync(shellcheck, ["-s", "bash", "-"], { input: script, encoding: "utf8" });
    expect(lint.stdout).toBe("");
    expect(lint.status).toBe(0);
  });
});

describe("bash wrapper behavior", () => {
  it("passes '? init a git repo' to qdo ask as a single prompt", () => {
    const fixture = wrapperFixture(initOptions("bash"), ["? init a git repo"]);
    const result = spawnSync("bash", ["--noprofile", "--norc", fixture.script], {
      env: fixture.env,
      encoding: "utf8",
      timeout: 15000,
    });
    expect(result.status).toBe(0);
    const log = fs.readFileSync(fixture.env["FAKE_LOG"] ?? "", "utf8");
    expect(log).toContain("args:ask init a git repo");
    expect(log).toContain("shell:bash");
    expect(log).toContain("pid_set:yes");
    expect(log).toContain("known_set:yes");
    expect(log).toContain("action_file_set:yes");
  });

  it("maps the ?? alias to --continue", () => {
    const fixture = wrapperFixture(initOptions("bash"), ["?? follow up"]);
    const result = spawnSync("bash", ["--noprofile", "--norc", fixture.script], {
      env: fixture.env,
      encoding: "utf8",
      timeout: 15000,
    });
    expect(result.status).toBe(0);
    const log = fs.readFileSync(fixture.env["FAKE_LOG"] ?? "", "utf8");
    expect(log).toContain("args:ask --continue follow up");
  });

  it("captures the last exit status when invoking the wrapper", () => {
    const fixture = wrapperFixture(initOptions("bash"), ["false", "? after fail"]);
    const result = spawnSync("bash", ["--noprofile", "--norc", fixture.script], {
      env: fixture.env,
      encoding: "utf8",
      timeout: 15000,
    });
    expect(result.status).toBe(0);
    const log = fs.readFileSync(fixture.env["FAKE_LOG"] ?? "", "utf8");
    expect(log).toContain("args:ask after fail");
    expect(log).toContain("last_exit:1");
  });

  it("executes RUN payloads in the live shell and prints the dollar command in gray on a TTY", () => {
    const fixture = wrapperFixture(initOptions("bash"), ["? run it"], {
      FAKE_ACTION: "RUN",
      FAKE_PAYLOAD: "printf 'RUN_LIVE_OK\\n'",
      TERM: "xterm-256color",
    });
    const command = `bash --noprofile --norc ${shQuote(fixture.script)}`;
    const result = runPty(command, fixture.env);
    expect(result.status).toBe(0);
    expect(result.output).toContain("RUN_LIVE_OK");
    expect(result.output).toContain("\x1b[90m$ printf");
    expect(result.output).toContain("\x1b[0m");
  });

  it("omits gray ANSI for RUN when NO_COLOR or TERM=dumb is set", () => {
    for (const extra of [
      { TERM: "xterm-256color", NO_COLOR: "1" },
      { TERM: "dumb" },
    ]) {
      const fixture = wrapperFixture(initOptions("bash"), ["? run it"], {
        FAKE_ACTION: "RUN",
        FAKE_PAYLOAD: "printf 'PLAIN_RUN_OK\\n'",
        ...extra,
      });
      const command = `bash --noprofile --norc ${shQuote(fixture.script)}`;
      const result = runPty(command, fixture.env);
      expect(result.status).toBe(0);
      expect(result.output).toContain("PLAIN_RUN_OK");
      expect(result.output).toContain("$ printf");
      expect(result.output).not.toContain("\x1b[90m");
    }
  });

  it("executes RUN_CONFIRMED payloads without printing a duplicate dollar line", () => {
    const fixture = wrapperFixture(initOptions("bash"), ["? run it"], {
      FAKE_ACTION: "RUN_CONFIRMED",
      FAKE_PAYLOAD: "printf 'CONFIRMED_OK\\n'",
    });
    const result = spawnSync("bash", ["--noprofile", "--norc", fixture.script], {
      env: fixture.env,
      encoding: "utf8",
      timeout: 15000,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("CONFIRMED_OK");
    expect(result.stdout).not.toContain("$ printf 'CONFIRMED_OK");
  });

  it("edits a multi-line command with $EDITOR and runs it after confirmation", () => {
    const editor = writeExecutable(
      path.join(directory, "editor"),
      ["#!/usr/bin/env bash", 'printf "echo EDITED_MULTILINE_OK\\n" > "$1"'].join("\n"),
    );
    const fixture = wrapperFixture(initOptions("bash"), ["? multi line"], {
      FAKE_ACTION: "EDIT",
      FAKE_PAYLOAD: "echo ONE\necho TWO",
      EDITOR: editor,
      VISUAL: "",
      TERM: "xterm-256color",
    });
    const command = `printf 'y' | script -qec ${shQuote(`bash --noprofile --norc ${shQuote(fixture.script)}`)} /dev/null`;
    const result = spawnSync("/bin/bash", ["-c", command], {
      env: fixture.env,
      encoding: "utf8",
      timeout: 20000,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("EDITED_MULTILINE_OK");
  });
});
