import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadConfig, modelNeedsCatalog, resolveBackendName, resolveModelSpec } from "../src/config";
import type { Env, ModelRequest, QdoConfig } from "../src/types";

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-config-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

function writeConfig(name: string, content: string): Env {
  const xdg = path.join(directory, "xdg");
  const dir = path.join(xdg, "qdo");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), content, "utf8");
  return { HOME: directory, XDG_CONFIG_HOME: xdg };
}

describe("loadConfig", () => {
  it("loads config.jsonc with comments, models, and aliases", () => {
    const env = writeConfig(
      "config.jsonc",
      [
        "{",
        "  // backend selection",
        "  \"backend\": \"opencode\",",
        "  \"model\": \"anthropic/claude-sonnet-4-5\",",
        "  \"models\": {",
        "    /* fast + deep presets */",
        "    \"fast\": \"google/gemini-flash-lite\",",
        "    \"deep\": \"anthropic/claude-opus-4-5\",",
        "    \"aliases\": {",
        "      \"Sonic\": \"provider/fast-model\",",
        "      \"mini\": \"flash\",",
        "    },",
        "  },",
        "}",
      ].join("\n"),
    );
    expect(loadConfig(env)).toEqual({
      backend: "opencode",
      model: "anthropic/claude-sonnet-4-5",
      models: {
        fast: "google/gemini-flash-lite",
        deep: "anthropic/claude-opus-4-5",
        aliases: { sonic: "provider/fast-model", mini: "flash" },
      },
    });
  });

  it("falls back to config.json when config.jsonc is absent", () => {
    const env = writeConfig("config.json", JSON.stringify({ backend: "opencode", model: "provider/model" }));
    expect(loadConfig(env)).toEqual({ backend: "opencode", model: "provider/model" });
  });

  it("returns an empty config when no config file exists or it is invalid", () => {
    expect(loadConfig({ HOME: directory, XDG_CONFIG_HOME: path.join(directory, "missing") })).toEqual({});
    const env = writeConfig("config.jsonc", "{ not valid json");
    expect(loadConfig(env)).toEqual({});
  });
});

describe("resolveBackendName", () => {
  const config: QdoConfig = { backend: "from-config" };

  it("prefers the flag over env over config", () => {
    expect(resolveBackendName(config, { QDO_BACKEND: "from-env" }, "from-flag")).toBe("from-flag");
    expect(resolveBackendName(config, { QDO_BACKEND: "from-env" }, null)).toBe("from-env");
    expect(resolveBackendName(config, {}, null)).toBe("from-config");
    expect(resolveBackendName(config, {}, "  ")).toBe("from-config");
    expect(resolveBackendName({}, {}, null)).toBeNull();
  });
});

describe("resolveModelSpec", () => {
  const resolve = (
    config: QdoConfig,
    request: ModelRequest | null,
    availableModels: readonly string[],
    env: Env = {},
  ): string | null => resolveModelSpec({ config, request, availableModels, env });

  it("uses QDO_MODEL then config.model then null when no model flag is given", () => {
    const config: QdoConfig = { model: "anthropic/claude-sonnet-4-5" };
    expect(resolve(config, null, [], { QDO_MODEL: "provider/override" })).toBe("provider/override");
    expect(resolve(config, null, [], {})).toBe("anthropic/claude-sonnet-4-5");
    expect(resolve({}, null, [], {})).toBeNull();
    expect(resolve(config, null, [], { QDO_MODEL: "   " })).toBe("anthropic/claude-sonnet-4-5");
  });

  it("prefers configured fast and deep models over fuzzy matching", () => {
    const config: QdoConfig = {
      models: { fast: "configured/fast", deep: "configured/deep" },
    };
    expect(resolve(config, { kind: "fast" }, ["anthropic/claude-haiku-4"])).toBe("configured/fast");
    expect(resolve(config, { kind: "deep" }, ["anthropic/claude-opus-4"])).toBe("configured/deep");
  });

  it("fuzzy-matches --fast in priority order flash-lite, haiku, flash, mini", () => {
    const all = [
      "google/gemini-flash-lite",
      "anthropic/claude-haiku-4",
      "google/gemini-flash",
      "openai/gpt-mini",
    ];
    expect(resolve({}, { kind: "fast" }, all)).toBe("google/gemini-flash-lite");
    expect(resolve({}, { kind: "fast" }, all.slice(1))).toBe("anthropic/claude-haiku-4");
    expect(resolve({}, { kind: "fast" }, all.slice(2))).toBe("google/gemini-flash");
    expect(resolve({}, { kind: "fast" }, all.slice(3))).toBe("openai/gpt-mini");
    expect(resolve({}, { kind: "fast" }, ["meta/llama"])).toBeNull();
    expect(resolve({}, { kind: "fast" }, [])).toBeNull();
  });

  it("fuzzy-matches --deep in priority order opus, pro, sonnet", () => {
    const all = ["anthropic/claude-opus-4", "google/gemini-pro", "anthropic/claude-sonnet-4"];
    expect(resolve({}, { kind: "deep" }, all)).toBe("anthropic/claude-opus-4");
    expect(resolve({}, { kind: "deep" }, all.slice(1))).toBe("google/gemini-pro");
    expect(resolve({}, { kind: "deep" }, all.slice(2))).toBe("anthropic/claude-sonnet-4");
    expect(resolve({}, { kind: "deep" }, ["meta/llama"])).toBeNull();
  });

  it("resolves aliases case-insensitively and passes provider/model specs verbatim", () => {
    const config: QdoConfig = {
      models: { aliases: { sonnet: "anthropic/claude-sonnet-4-5", fast: "flash" } },
    };
    expect(resolve(config, { kind: "spec", spec: "Sonnet" }, ["ignored/other"])).toBe("anthropic/claude-sonnet-4-5");
    expect(resolve(config, { kind: "spec", spec: "provider/model#high" }, ["ignored/other"])).toBe("provider/model#high");
  });

  it("fuzzy-matches specs without a slash, including aliases without a slash", () => {
    const models = ["anthropic/claude-sonnet-4-5", "anthropic/claude-sonnet-4", "openai/gpt-4:free"];
    expect(resolve({}, { kind: "spec", spec: "sonnet" }, models)).toBe("anthropic/claude-sonnet-4");
    const config: QdoConfig = { models: { aliases: { quick: "sonnet" } } };
    expect(resolve(config, { kind: "spec", spec: "quick" }, models)).toBe("anthropic/claude-sonnet-4");
  });

  it("prefers non-free models and then the shortest match", () => {
    const withFree = ["anthropic/claude-sonnet-4:free", "anthropic/claude-sonnet-4-5"];
    expect(resolve({}, { kind: "spec", spec: "sonnet" }, withFree)).toBe("anthropic/claude-sonnet-4-5");
    const freeOnly = ["provider/model-free-a", "provider/model-free-b"];
    expect(resolve({}, { kind: "spec", spec: "model" }, freeOnly)).toBe("provider/model-free-a");
    const lengths = ["provider/a-sonnet-extra-long", "provider/sonnet"];
    expect(resolve({}, { kind: "spec", spec: "sonnet" }, lengths)).toBe("provider/sonnet");
  });

  it("falls back to the verbatim spec when no available model matches", () => {
    expect(resolve({}, { kind: "spec", spec: "unknown-model" }, ["anthropic/claude-haiku-4"])).toBe("unknown-model");
    expect(resolve({}, { kind: "spec", spec: "  " }, ["anthropic/claude-haiku-4"])).toBeNull();
  });
});

describe("modelNeedsCatalog", () => {
  it("requests the model catalog only when fuzzy matching is actually needed", () => {
    const config: QdoConfig = {
      models: { fast: "provider/fast", aliases: { short: "provider/model", word: "haiku" } },
    };
    expect(modelNeedsCatalog(config, null)).toBe(false);
    expect(modelNeedsCatalog(config, { kind: "fast" })).toBe(false);
    expect(modelNeedsCatalog(config, { kind: "deep" })).toBe(true);
    expect(modelNeedsCatalog(config, { kind: "spec", spec: "short" })).toBe(false);
    expect(modelNeedsCatalog(config, { kind: "spec", spec: "provider/model" })).toBe(false);
    expect(modelNeedsCatalog(config, { kind: "spec", spec: "word" })).toBe(true);
    expect(modelNeedsCatalog(config, { kind: "spec", spec: "sonnet" })).toBe(true);
    expect(modelNeedsCatalog({}, { kind: "fast" })).toBe(true);
  });
});
