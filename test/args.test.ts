import { describe, expect, it } from "bun:test";
import { parseCliArgs } from "../src/args";
import type { AskOptions, CliCommand, InitOptions, SetupOptions } from "../src/types";

function expectCommand(argv: readonly string[]): CliCommand {
  const result = parseCliArgs(argv);
  if (!result.ok) throw new Error(`expected parse to succeed, got: ${result.error}`);
  return result.command;
}

function expectError(argv: readonly string[]): string {
  const result = parseCliArgs(argv);
  if (result.ok) throw new Error(`expected parse to fail, got ${result.command.kind}`);
  return result.error;
}

function expectAsk(argv: readonly string[]): AskOptions {
  const command = expectCommand(argv);
  if (command.kind !== "ask") throw new Error(`expected ask command, got ${command.kind}`);
  return command.options;
}

function expectInit(argv: readonly string[]): InitOptions {
  const command = expectCommand(argv);
  if (command.kind !== "init") throw new Error(`expected init command, got ${command.kind}`);
  return command.options;
}

function expectSetup(argv: readonly string[]): SetupOptions {
  const command = expectCommand(argv);
  if (command.kind !== "setup") throw new Error(`expected setup command, got ${command.kind}`);
  return command.options;
}

describe("parseCliArgs subcommands", () => {
  it("routes help and version words and flags", () => {
    expect(expectCommand(["--help"]).kind).toBe("help");
    expect(expectCommand(["-h"]).kind).toBe("help");
    expect(expectCommand(["help"]).kind).toBe("help");
    expect(expectCommand(["--version"]).kind).toBe("version");
    expect(expectCommand(["-v"]).kind).toBe("version");
    expect(expectCommand(["version"]).kind).toBe("version");
  });

  it("parses the init subcommand with defaults and every flag", () => {
    expect(expectInit(["init", "bash"])).toEqual({
      shell: "bash",
      cmd: "?",
      continueCmd: "??",
      aliases: true,
    });
    expect(
      expectInit(["init", "--cmd", "do", "--continue-cmd", "again", "--no-aliases", "fish"]),
    ).toEqual({
      shell: "fish",
      cmd: "do",
      continueCmd: "again",
      aliases: false,
    });
  });

  it("rejects init with a missing or unsupported shell", () => {
    expect(expectError(["init"])).toContain("Missing shell");
    expect(expectError(["init", "powershell"])).toBe("Unsupported shell 'powershell'. Supported shells: bash, zsh, fish.");
    expect(expectError(["init", "bash", "zsh"])).toBe("Unexpected argument 'zsh'.");
    expect(expectError(["init", "bash", "--cmd"])).toBe("Option '--cmd' requires a value.");
    expect(expectError(["init", "bash", "--continue-cmd"])).toBe("Option '--continue-cmd' requires a value.");
    expect(expectError(["init", "bash", "--nope"])).toBe("Unknown option '--nope'.");
  });

  it("rejects invalid init command names", () => {
    expect(expectError(["init", "bash", "--cmd", ""])).toBe("Command name cannot be empty.");
    for (const bad of ["a b", "a;b", "a|b", "$(id)", "a'b", 'a"b', "a&b", "a\tb"]) {
      const error = expectError(["init", "bash", "--cmd", bad]);
      expect(error).toContain("Invalid command name");
    }
    expect(expectError(["init", "bash", "--continue-cmd", "bad name"])).toContain("Invalid command name");
  });

  it("parses the setup subcommand flags", () => {
    expect(expectSetup(["setup"])).toEqual({ backend: null, model: null, force: false });
    expect(expectSetup(["setup", "--backend", "opencode", "--model", "provider/model", "--force"])).toEqual({
      backend: "opencode",
      model: "provider/model",
      force: true,
    });
    expect(expectError(["setup", "--backend"])).toBe("Option '--backend' requires a value.");
    expect(expectError(["setup", "--model"])).toBe("Option '--model' requires a value.");
    expect(expectError(["setup", "--nope"])).toBe("Unknown option '--nope'.");
    expect(expectError(["setup", "extra"])).toBe("Unexpected argument 'extra'.");
  });
});

describe("parseCliArgs ask parsing", () => {
  it("parses the explicit ask subcommand and joins the prompt verbatim", () => {
    const options = expectAsk(["ask", "grep", "-rn", "foo", "src"]);
    expect(options.prompt).toBe("grep -rn foo src");
    expect(options.continueSession).toBe(false);
    expect(options.session).toBeNull();
    expect(options.modelRequest).toBeNull();
    expect(options.files).toEqual([]);
    expect(options.raw).toBe(false);
    expect(options.help).toBe(false);
  });

  it("keeps subcommand words after ask as prompt text", () => {
    expect(expectAsk(["ask", "init", "a", "git", "repo"]).prompt).toBe("init a git repo");
    expect(expectAsk(["ask", "setup", "python", "venv"]).prompt).toBe("setup python venv");
    expect(expectAsk(["ask", "help", "me"]).prompt).toBe("help me");
  });

  it("falls back to ask when the first token is not a known subcommand", () => {
    expect(expectAsk(["explain", "init"]).prompt).toBe("explain init");
    expect(expectAsk(["-c", "follow", "up"]).continueSession).toBe(true);
    expect(expectAsk(["what", "is", "setup"]).prompt).toBe("what is setup");
  });

  it("returns an empty ask prompt when invoked with no arguments", () => {
    const options = expectAsk([]);
    expect(options.prompt).toBe("");
    expect(options.help).toBe(false);
  });

  it("parses every flag before the prompt and keeps flags after the prompt in the prompt", () => {
    const options = expectAsk([
      "ask",
      "-c",
      "-s",
      "ses_abc",
      "-b",
      "opencode",
      "-m",
      "sonnet",
      "-f",
      "a.ts",
      "--file",
      "b.md",
      "-S",
      "-R",
      "-i",
      "-n",
      "-y",
      "-e",
      "-C",
      "-o",
      "--mini",
      "--debug",
      "explain",
      "-n",
      "this",
    ]);
    expect(options).toEqual({
      continueSession: true,
      session: "ses_abc",
      backend: "opencode",
      modelRequest: { kind: "spec", spec: "sonnet" },
      files: ["a.ts", "b.md"],
      screen: true,
      raw: true,
      ask: true,
      dryRun: true,
      yes: true,
      explain: true,
      copy: true,
      open: true,
      mini: true,
      debug: true,
      help: false,
      prompt: "explain -n this",
    });
  });

  it("parses long forms of every flag", () => {
    const options = expectAsk([
      "ask",
      "--continue",
      "--session",
      "ses_1",
      "--backend",
      "opencode",
      "--model",
      "alias",
      "--file",
      "x",
      "--screen",
      "--raw",
      "--ask",
      "--dry-run",
      "--yes",
      "--explain",
      "--copy",
      "--open",
      "--mini",
      "--debug",
      "task",
    ]);
    expect(options).toMatchObject({
      continueSession: true,
      session: "ses_1",
      backend: "opencode",
      modelRequest: { kind: "spec", spec: "alias" },
      files: ["x"],
      screen: true,
      raw: true,
      ask: true,
      dryRun: true,
      yes: true,
      explain: true,
      copy: true,
      open: true,
      mini: true,
      debug: true,
      prompt: "task",
    });
  });

  it("maps --fast, --deep, and -m to model requests with the last one winning", () => {
    expect(expectAsk(["ask", "--fast", "q"]).modelRequest).toEqual({ kind: "fast" });
    expect(expectAsk(["ask", "--deep", "q"]).modelRequest).toEqual({ kind: "deep" });
    expect(expectAsk(["ask", "--fast", "-m", "opus", "q"]).modelRequest).toEqual({ kind: "spec", spec: "opus" });
    expect(expectAsk(["ask", "-m", "flash", "--deep", "q"]).modelRequest).toEqual({ kind: "deep" });
  });

  it("joins everything after -- into the prompt", () => {
    expect(expectAsk(["ask", "--", "-rf", "what does this mean?"]).prompt).toBe("-rf what does this mean?");
    const options = expectAsk(["-n", "--", "--fast", "x"]);
    expect(options.dryRun).toBe(true);
    expect(options.modelRequest).toBeNull();
    expect(options.prompt).toBe("--fast x");
  });

  it("rejects unknown leading flags and missing option values", () => {
    expect(expectError(["ask", "--nope", "question"])).toBe(
      "Unknown option '--nope'. Use '--' before prompts starting with '-'.",
    );
    for (const flag of ["-s", "--session", "-m", "--model", "-b", "--backend", "-f", "--file"]) {
      expect(expectError(["ask", flag])).toBe(`Option '${flag}' requires a value.`);
    }
  });

  it("sets help on ask --help without requiring a prompt", () => {
    const options = expectAsk(["ask", "--help"]);
    expect(options.help).toBe(true);
    expect(options.prompt).toBe("");
  });
});
