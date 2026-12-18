import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SUPPORTED_BACKENDS, resolveBackend } from "../src/backends/index";
import { opencodeBackend, parseOpenCodeEvent, readDefaultAgent } from "../src/backends/opencode";
import { qdoAgentPath } from "../src/backends/opencode-agent";
import { UnknownBackendError } from "../src/errors";
import { resolveOpencodeBin } from "../src/path-util";
import type { Env } from "../src/types";

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-opencode-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

function writeExecutable(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${content}\n`, { mode: 0o755 });
}

describe("parseOpenCodeEvent", () => {
  it("parses step_start, text, and step_finish events", () => {
    expect(parseOpenCodeEvent('{"type":"step_start","sessionID":"ses_1","part":{"type":"step-start"}}')).toEqual({
      type: "step_start",
      sessionId: "ses_1",
    });
    expect(
      parseOpenCodeEvent('{"type":"text","sessionID":"ses_1","part":{"id":"prt_1","type":"text","text":"hello"}}'),
    ).toEqual({ type: "text", sessionId: "ses_1", partId: "prt_1", text: "hello" });
    expect(
      parseOpenCodeEvent('{"type":"step_finish","sessionID":"ses_1","part":{"type":"step-finish","reason":"stop"}}'),
    ).toEqual({ type: "step_finish", sessionId: "ses_1", reason: "stop" });
  });

  it("parses tool_use events with tool input and status", () => {
    const line =
      '{"type":"tool_use","sessionID":"ses_1","part":{"type":"tool","tool":"glob","state":{"status":"completed","input":{"pattern":"*.yml"},"title":"glob"}}}';
    expect(parseOpenCodeEvent(line)).toEqual({
      type: "tool_use",
      sessionId: "ses_1",
      tool: "glob",
      status: "completed",
      title: "glob",
      input: { pattern: "*.yml" },
    });
  });

  it("parses error events and reports malformed or non-object lines as unknown", () => {
    expect(
      parseOpenCodeEvent('{"type":"error","sessionID":"ses_1","error":{"type":"api","message":"rate limited"}}'),
    ).toEqual({ type: "error", sessionId: "ses_1", message: "rate limited" });
    expect(parseOpenCodeEvent("not json")).toEqual({ type: "unknown", raw: "not json" });
    expect(parseOpenCodeEvent("[1,2,3]")).toEqual({ type: "unknown", raw: "[1,2,3]" });
    expect(parseOpenCodeEvent('{"type":"something_else"}')).toEqual({
      type: "unknown",
      raw: '{"type":"something_else"}',
    });
  });
});

describe("resolveOpencodeBin", () => {
  it("finds an executable opencode on PATH first", () => {
    const bin = path.join(directory, "bin");
    const executable = path.join(bin, "opencode");
    writeExecutable(executable, "#!/bin/bash\nexit 0");
    expect(resolveOpencodeBin({ HOME: path.join(directory, "home"), PATH: bin })).toBe(executable);
  });

  it("falls back to ~/.local/bin then ~/.opencode/bin when opencode is not on PATH", () => {
    const emptyBin = path.join(directory, "empty-bin");
    fs.mkdirSync(emptyBin);

    const localHome = path.join(directory, "home-local");
    const localDir = path.join(localHome, ".local", "bin");
    fs.mkdirSync(localDir, { recursive: true });
    const localBin = path.join(localDir, "opencode");
    fs.writeFileSync(localBin, "");
    expect(resolveOpencodeBin({ HOME: localHome, PATH: emptyBin })).toBe(localBin);

    const bothHome = path.join(directory, "home-both");
    const bothLocal = path.join(bothHome, ".local", "bin");
    const bothOpencode = path.join(bothHome, ".opencode", "bin");
    fs.mkdirSync(bothLocal, { recursive: true });
    fs.mkdirSync(bothOpencode, { recursive: true });
    const preferredLocal = path.join(bothLocal, "opencode");
    const secondaryOpencode = path.join(bothOpencode, "opencode");
    fs.writeFileSync(preferredLocal, "");
    fs.writeFileSync(secondaryOpencode, "");
    expect(resolveOpencodeBin({ HOME: bothHome, PATH: emptyBin })).toBe(preferredLocal);

    const opencodeHome = path.join(directory, "home-opencode");
    const opencodeDir = path.join(opencodeHome, ".opencode", "bin");
    fs.mkdirSync(opencodeDir, { recursive: true });
    const fallbackBin = path.join(opencodeDir, "opencode");
    fs.writeFileSync(fallbackBin, "");
    expect(resolveOpencodeBin({ HOME: opencodeHome, PATH: emptyBin })).toBe(fallbackBin);

    expect(resolveOpencodeBin({ HOME: path.join(directory, "home-none"), PATH: emptyBin })).toBeNull();
  });

  it("ignores non-executable opencode files on PATH", () => {
    const bin = path.join(directory, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "opencode"), "#!/bin/bash\n", { mode: 0o644 });
    expect(resolveOpencodeBin({ HOME: path.join(directory, "home"), PATH: bin })).toBeNull();
  });
});

describe("readDefaultAgent", () => {
  it("reads default_agent from opencode.jsonc with comments stripped", () => {
    const xdg = path.join(directory, "config");
    const dir = path.join(xdg, "opencode");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "opencode.jsonc"),
      [
        "{",
        '  // "default_agent": "commented-out",',
        '  "model": "provider/model", /* inline */',
        '  "default_agent": "custom-agent",',
        "}",
      ].join("\n"),
    );
    expect(readDefaultAgent({ HOME: directory, XDG_CONFIG_HOME: xdg })).toBe("custom-agent");
  });

  it("falls back to opencode.json and then build", () => {
    const xdg = path.join(directory, "config");
    const dir = path.join(xdg, "opencode");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "opencode.json"), JSON.stringify({ default_agent: "json-agent" }));
    expect(readDefaultAgent({ HOME: directory, XDG_CONFIG_HOME: xdg })).toBe("json-agent");
    expect(readDefaultAgent({ HOME: directory, XDG_CONFIG_HOME: path.join(directory, "missing") })).toBe("build");
  });
});

describe("opencode setup", () => {
  function setupEnv(): Env {
    return { HOME: directory, XDG_CONFIG_HOME: path.join(directory, "config") };
  }

  it("creates a managed qdo.md agent with read-only shell allowlist and no model by default", () => {
    const env = setupEnv();
    const result = opencodeBackend.setup({ env, model: null, force: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.created).toBe(true);
    expect(result.path).toBe(qdoAgentPath(env));
    const content = fs.readFileSync(result.path, "utf8");
    expect(content.startsWith("---\n")).toBe(true);
    expect(content).toContain("<!-- managed by qdo -->");
    expect(/^model:/m.test(content)).toBe(false);
    expect(content).toContain("<<<CMD>>>");
    expect(content).toContain("<<<DANGER>>>");
    expect(content).toContain("<<<ANSWER>>>");
    expect(content).toContain("DEFAULT");
    expect(content).toContain("<shell_context>");
    expect(content).toContain("Never read .env files or secrets");
    for (const pattern of [
      "ls *",
      "lsof *",
      "git status *",
      "docker compose ps *",
      "podman logs *",
      "kubectl describe *",
      "systemctl status *",
      "launchctl list *",
      "brew info *",
      "lando info *",
    ]) {
      expect(content).toContain(`resource: "${pattern}"`);
    }
  });

  it("pins model in frontmatter when a model is provided", () => {
    const env = setupEnv();
    const result = opencodeBackend.setup({ env, model: "provider/model-x", force: false });
    if (!result.ok) throw new Error(result.error);
    const content = fs.readFileSync(result.path, "utf8");
    expect(content).toContain("\nmodel: provider/model-x\n");
  });

  it("updates a previously managed agent file without --force", () => {
    const env = setupEnv();
    const first = opencodeBackend.setup({ env, model: null, force: false });
    if (!first.ok) throw new Error(first.error);
    const second = opencodeBackend.setup({ env, model: "provider/model-y", force: false });
    if (!second.ok) throw new Error(second.error);
    expect(second.created).toBe(false);
    const content = fs.readFileSync(second.path, "utf8");
    expect(content).toContain("model: provider/model-y");
    expect(content).toContain("<!-- managed by qdo -->");
  });

  it("refuses to overwrite unmanaged or customized agent files without --force", () => {
    const env = setupEnv();
    const file = qdoAgentPath(env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "custom unmanaged agent\n");
    const refused = opencodeBackend.setup({ env, model: null, force: false });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain("Refusing to overwrite");
    expect(fs.readFileSync(file, "utf8")).toBe("custom unmanaged agent\n");
    const forced = opencodeBackend.setup({ env, model: null, force: true });
    if (!forced.ok) throw new Error(forced.error);
    expect(fs.readFileSync(file, "utf8")).toContain("<!-- managed by qdo -->");
    expect(fs.readFileSync(file, "utf8")).not.toContain("custom unmanaged agent");

    const managed = opencodeBackend.setup({ env, model: null, force: false });
    if (!managed.ok) throw new Error(managed.error);
    fs.appendFileSync(file, "\n# my custom tweak\n");
    const customized = opencodeBackend.setup({ env, model: null, force: false });
    expect(customized.ok).toBe(false);
    const customizedForce = opencodeBackend.setup({ env, model: null, force: true });
    expect(customizedForce.ok).toBe(true);
    expect(fs.readFileSync(file, "utf8")).not.toContain("my custom tweak");
  });
});

describe("opencode listModels and backend registry", () => {
  it("lists trimmed non-empty models containing a slash", async () => {
    const bin = path.join(directory, "bin");
    writeExecutable(
      path.join(bin, "opencode"),
      [
        "#!/bin/bash",
        'if [[ "$1" == "models" ]]; then',
        "  printf 'anthropic/claude-sonnet-4\\n\\nnot-a-model\\ngoogle/gemini-flash\\n'",
        "  exit 0",
        "fi",
        "exit 1",
      ].join("\n"),
    );
    const models = await opencodeBackend.listModels({ HOME: directory, PATH: bin });
    expect(models).toEqual(["anthropic/claude-sonnet-4", "google/gemini-flash"]);
  });

  it("returns an empty list when opencode is not installed", async () => {
    const emptyBin = path.join(directory, "empty");
    fs.mkdirSync(emptyBin);
    expect(await opencodeBackend.listModels({ HOME: directory, PATH: emptyBin })).toEqual([]);
  });

  it("resolves the opencode backend by default and reports supported backends for unknown names", () => {
    expect(resolveBackend(null).id).toBe("opencode");
    expect(resolveBackend("opencode").id).toBe("opencode");
    expect(SUPPORTED_BACKENDS).toContain("opencode");
    let caught: unknown = null;
    try {
      resolveBackend("does-not-exist");
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof UnknownBackendError).toBe(true);
    if (caught instanceof UnknownBackendError) {
      expect(caught.requested).toBe("does-not-exist");
      expect(caught.message).toContain("opencode");
    }
  });
});
