import { findOnPath } from "./path-util";
import { splitShellSegments } from "./shell-split";
import { WRAPPERS, stripCommandPrefix, tokenizeShellSegment } from "./shell-tokens";
import type { Env } from "./types";

export { splitShellPieces, splitShellSegments, shellPipelines } from "./shell-split";
export type { ShellPiece, ShellSeparator } from "./shell-split";
export {
  ENV_ASSIGNMENT_RE,
  WRAPPERS,
  basenameOf,
  flagsFrom,
  hasShortFlag,
  isRedirectionOp,
  stripCommandPrefix,
  tokenizeShellSegment,
} from "./shell-tokens";
export type { StrippedCommand } from "./shell-tokens";

const BUILTINS: ReadonlySet<string> = new Set([
  "cd",
  "echo",
  "printf",
  "export",
  "unset",
  "local",
  "set",
  "shopt",
  "source",
  ".",
  "alias",
  "unalias",
  "type",
  "eval",
  "exit",
  "return",
  "read",
  "test",
  "[",
  "[[",
  "true",
  "false",
  "pwd",
  "pushd",
  "popd",
  "dirs",
  "jobs",
  "fg",
  "bg",
  "wait",
  "kill",
  "trap",
  "history",
  "fc",
  "for",
  "while",
  "until",
  "if",
  "then",
  "elif",
  "else",
  "fi",
  "case",
  "esac",
  "do",
  "done",
  "in",
  "function",
  "select",
  "coproc",
  "let",
  "declare",
  "typeset",
  "readonly",
  "shift",
  "getopts",
  "mapfile",
  "readarray",
  "umask",
  "ulimit",
  "hash",
  "help",
  "compgen",
  "complete",
  "bind",
  "enable",
  "caller",
  "logout",
  "suspend",
  "times",
  "disown",
  "break",
  "continue",
]);

export function extractExecutables(command: string): string[] {
  const found: string[] = [];
  for (const segment of splitShellSegments(command)) {
    const rawTokens = tokenizeShellSegment(segment);
    if (rawTokens.length === 0) continue;
    if (rawTokens[1] === "(" && rawTokens[2] === ")") continue;
    const { tokens } = stripCommandPrefix(rawTokens);
    const candidate = tokens[0];
    if (candidate === undefined) continue;
    if (candidate.includes("/")) continue;
    if (candidate.startsWith("$")) continue;
    if (candidate === ")" || candidate === "}") continue;
    if (/[(){}]/.test(candidate)) continue;
    if (BUILTINS.has(candidate)) continue;
    if (WRAPPERS.has(candidate)) continue;
    if (!found.includes(candidate)) found.push(candidate);
  }
  return found;
}

export function parseKnownCommands(raw: string | undefined): ReadonlySet<string> {
  const known = new Set<string>();
  if (raw === undefined) return known;
  for (const line of raw.split("\n")) {
    const command = line.trim();
    if (command !== "") known.add(command);
  }
  return known;
}

export function findMissingExecutables(
  executables: readonly string[],
  knownCommands: ReadonlySet<string>,
  env: Env = process.env,
): readonly string[] {
  const missing: string[] = [];
  for (const executable of executables) {
    if (knownCommands.has(executable)) continue;
    if (findOnPath(executable, env) !== null) continue;
    missing.push(executable);
  }
  return missing;
}
