import * as fs from "node:fs";
import * as path from "node:path";
import { assertNever, isRecord, stringField } from "./guards";
import { configHome, stripJsonComments, stripJsonTrailingCommas } from "./path-util";
import { nonEmptyString as nonEmpty } from "./text";
import type { Env, ModelRequest, QdoConfig, QdoModelsConfig } from "./types";

const FAST_KEYWORDS = ["flash-lite", "haiku", "flash", "mini"] as const;
const DEEP_KEYWORDS = ["opus", "pro", "sonnet"] as const;

function parseModels(value: unknown): QdoModelsConfig | undefined {
  if (!isRecord(value)) return undefined;
  const fast = nonEmpty(stringField(value, "fast"));
  const deep = nonEmpty(stringField(value, "deep"));
  const aliasesValue = value["aliases"];
  let aliases: Record<string, string> | undefined;
  if (isRecord(aliasesValue)) {
    const parsed: Record<string, string> = {};
    for (const [key, raw] of Object.entries(aliasesValue)) {
      if (typeof raw !== "string") continue;
      const target = nonEmpty(raw);
      if (target === null) continue;
      parsed[key.toLowerCase()] = target;
    }
    if (Object.keys(parsed).length > 0) aliases = parsed;
  }
  if (fast === null && deep === null && aliases === undefined) return undefined;
  const models: { fast?: string; deep?: string; aliases?: Readonly<Record<string, string>> } = {};
  if (fast !== null) models.fast = fast;
  if (deep !== null) models.deep = deep;
  if (aliases !== undefined) models.aliases = aliases;
  return models;
}

function parseConfig(parsed: unknown): QdoConfig {
  if (!isRecord(parsed)) return {};
  const config: { backend?: string; model?: string; models?: QdoModelsConfig } = {};
  const backend = nonEmpty(stringField(parsed, "backend"));
  const model = nonEmpty(stringField(parsed, "model"));
  const models = parseModels(parsed["models"]);
  if (backend !== null) config.backend = backend;
  if (model !== null) config.model = model;
  if (models !== undefined) config.models = models;
  return config;
}

function parseJsonc(text: string): QdoConfig {
  try {
    const parsed: unknown = JSON.parse(stripJsonTrailingCommas(stripJsonComments(text)));
    return parseConfig(parsed);
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

export function loadConfig(env: Env = process.env): QdoConfig {
  const directory = path.join(configHome(env), "qdo");
  for (const name of ["config.jsonc", "config.json"]) {
    const file = path.join(directory, name);
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error instanceof Error) continue;
      throw error;
    }
    return parseJsonc(text);
  }
  return {};
}

export function resolveBackendName(config: QdoConfig, env: Env, flag: string | null): string | null {
  const fromFlag = nonEmpty(flag);
  if (fromFlag !== null) return fromFlag;
  const fromEnv = nonEmpty(env["QDO_BACKEND"]);
  if (fromEnv !== null) return fromEnv;
  return nonEmpty(config.backend);
}

export function modelNeedsCatalog(config: QdoConfig, request: ModelRequest | null): boolean {
  if (request === null) return false;
  switch (request.kind) {
    case "fast":
      return nonEmpty(config.models?.fast) === null;
    case "deep":
      return nonEmpty(config.models?.deep) === null;
    case "spec": {
      const spec = request.spec.trim();
      if (spec === "") return false;
      const alias = config.models?.aliases?.[spec.toLowerCase()];
      const resolved = nonEmpty(alias) ?? spec;
      return !resolved.includes("/");
    }
    default:
      return assertNever(request);
  }
}

function isFreeModel(model: string): boolean {
  return model.toLowerCase().includes("free");
}

function pickBestModel(matches: readonly string[]): string | null {
  if (matches.length === 0) return null;
  const sorted = [...matches].sort((a, b) => {
    const free = Number(isFreeModel(a)) - Number(isFreeModel(b));
    if (free !== 0) return free;
    if (a.length !== b.length) return a.length - b.length;
    return a.localeCompare(b);
  });
  return sorted[0] ?? null;
}

function findModelByKeywords(models: readonly string[], keywords: readonly string[]): string | null {
  for (const keyword of keywords) {
    const matches = models.filter((model) => model.toLowerCase().includes(keyword));
    const best = pickBestModel(matches);
    if (best !== null) return best;
  }
  return null;
}

export interface ModelResolutionInput {
  readonly config: QdoConfig;
  readonly request: ModelRequest | null;
  readonly availableModels: readonly string[];
  readonly env: Env;
}

export function resolveModelSpec(input: ModelResolutionInput): string | null {
  const { config, request, availableModels, env } = input;
  if (request === null) {
    const fromEnv = nonEmpty(env["QDO_MODEL"]);
    if (fromEnv !== null) return fromEnv;
    return nonEmpty(config.model);
  }
  switch (request.kind) {
    case "fast": {
      const configured = nonEmpty(config.models?.fast);
      if (configured !== null) return configured;
      return findModelByKeywords(availableModels, FAST_KEYWORDS);
    }
    case "deep": {
      const configured = nonEmpty(config.models?.deep);
      if (configured !== null) return configured;
      return findModelByKeywords(availableModels, DEEP_KEYWORDS);
    }
    case "spec": {
      const spec = request.spec.trim();
      if (spec === "") return null;
      const alias = nonEmpty(config.models?.aliases?.[spec.toLowerCase()]);
      const resolved = alias ?? spec;
      if (resolved.includes("/")) return resolved;
      const matches = availableModels.filter((model) => model.toLowerCase().includes(resolved.toLowerCase()));
      return pickBestModel(matches) ?? resolved;
    }
    default:
      return assertNever(request);
  }
}
