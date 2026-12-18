import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Env } from "./types";

export function homeDir(env: Env): string {
  const home = env["HOME"];
  if (home !== undefined && home.trim() !== "") return home;
  return os.homedir();
}

export function expandHome(target: string, env: Env): string {
  if (target === "~") return homeDir(env);
  if (target.startsWith("~/")) return path.join(homeDir(env), target.slice(2));
  return target;
}

export function configHome(env: Env): string {
  const xdg = env["XDG_CONFIG_HOME"];
  if (xdg !== undefined && xdg.trim() !== "") return expandHome(xdg, env);
  return path.join(homeDir(env), ".config");
}

function isExecutableFile(candidate: string): boolean {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(candidate);
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
  if (!stats.isFile()) return false;
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
}

export function findOnPath(command: string, env: Env = process.env): string | null {
  if (command === "" || command.includes("/") || command.includes(path.sep)) return null;
  const pathEnv = env["PATH"];
  if (pathEnv === undefined || pathEnv === "") return null;
  for (const directory of pathEnv.split(path.delimiter)) {
    if (directory === "") continue;
    const candidate = path.join(directory, command);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

export function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      if (ch === undefined) break;
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === undefined) break;
    out += ch;
    i += 1;
  }
  return out;
}

export function stripJsonTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === undefined) break;
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) {
        const next = text[i + 1];
        if (next !== undefined) {
          out += next;
          i += 2;
          continue;
        }
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] ?? "")) j += 1;
      const next = text[j];
      if (next === "}" || next === "]") {
        i += 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function isWsl(env: Env): boolean {
  if ((env["WSL_DISTRO_NAME"] ?? "") !== "") return true;
  try {
    return /microsoft/i.test(fs.readFileSync("/proc/version", "utf8"));
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
}

export function resolveOpencodeBin(env: Env): string | null {
  const fromPath = findOnPath("opencode", env);
  if (fromPath !== null) return fromPath;
  const home = homeDir(env);
  const candidates = [
    path.join(home, ".local", "bin", "opencode"),
    path.join(home, ".opencode", "bin", "opencode"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}
