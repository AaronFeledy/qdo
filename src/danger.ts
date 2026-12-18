import { detectCommandDanger, redirectionDanger, SHELL_NAMES } from "./danger-rules";
import {
  basenameOf,
  shellPipelines,
  splitShellSegments,
  stripCommandPrefix,
  tokenizeShellSegment,
} from "./shell-ast";

const FORK_BOMB_RE =
  /(?::|([A-Za-z_][A-Za-z0-9_]*))\s*\(\s*\)\s*\{\s*(?::|\1)\s*\|\s*(?::|\1)\s*&\s*;?\s*\}\s*;?\s*(?::|\1)/;
const SQL_DROP_RE = /\bDROP\s+(?:TABLE|DATABASE)\b/i;
const SQL_TRUNCATE_RE = /\bTRUNCATE\s+TABLE\b/i;
const SQL_DELETE_RE = /\bDELETE\s+FROM\b/i;
const SQL_WHERE_RE = /\bWHERE\b/i;

function pipelineDanger(command: string): string | null {
  for (const stages of shellPipelines(command)) {
    if (stages.length < 2) continue;
    let downloader = false;
    for (const stage of stages) {
      const rawTokens = tokenizeShellSegment(stage);
      if (rawTokens.length === 0) continue;
      const stripped = stripCommandPrefix(rawTokens);
      const first = stripped.tokens[0];
      if (first === undefined) continue;
      const base = basenameOf(first);
      if (downloader && SHELL_NAMES.has(base)) return "pipes a downloaded script directly into a shell";
      if (base === "curl" || base === "wget") downloader = true;
    }
  }
  return null;
}

function detectDangerDepth(command: string, depth: number): string | null {
  if (depth > 3) return null;
  if (FORK_BOMB_RE.test(command)) return "fork bomb spawns processes until the system freezes";
  const piped = pipelineDanger(command);
  if (piped !== null) return piped;
  for (const segment of splitShellSegments(command)) {
    const rawTokens = tokenizeShellSegment(segment);
    if (rawTokens.length === 0) continue;
    const redirection = redirectionDanger(rawTokens);
    if (redirection !== null) return redirection;
    const stripped = stripCommandPrefix(rawTokens);
    const tokens = stripped.tokens;
    const first = tokens[0];
    if (first === undefined) continue;
    const base = basenameOf(first);
    if (base === "echo" || base === "printf") {
      if (stripped.usedSudo) return "sudo runs with elevated privileges";
      continue;
    }
    const joined = tokens.join(" ");
    if (
      SQL_DROP_RE.test(joined) ||
      SQL_TRUNCATE_RE.test(joined) ||
      (SQL_DELETE_RE.test(joined) && !SQL_WHERE_RE.test(joined))
    ) {
      return "SQL destructive statement destroys data";
    }
    if (SHELL_NAMES.has(base)) {
      const cIndex = tokens.findIndex((token, index) => index > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(token));
      if (cIndex !== -1) {
        const inner = tokens[cIndex + 1];
        if (inner !== undefined) {
          const nested = detectDangerDepth(inner, depth + 1);
          if (nested !== null) return nested;
        }
      }
    }
    const danger = detectCommandDanger(base, tokens, stripped.usedSudo);
    if (danger !== null) return danger;
  }
  return null;
}

export function detectDanger(command: string): string | null {
  return detectDangerDepth(command, 0);
}
