export const ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

export const WRAPPERS: ReadonlySet<string> = new Set([
  "sudo",
  "env",
  "command",
  "builtin",
  "exec",
  "nohup",
  "time",
  "nice",
  "ionice",
  "timeout",
  "watch",
  "!",
]);

const CONTROL_PREFIXES: ReadonlySet<string> = new Set(["then", "else", "do", "elif"]);

const SUDO_ARG_FLAGS: ReadonlySet<string> = new Set(["-u", "-g", "-h", "-p", "-C", "-T", "-r", "-t", "-U"]);
const ENV_ARG_FLAGS: ReadonlySet<string> = new Set(["-u", "-C", "-S"]);
const TIME_ARG_FLAGS: ReadonlySet<string> = new Set(["-f", "-o", "--format", "--output"]);
const NICE_ARG_FLAGS: ReadonlySet<string> = new Set(["-n"]);
const IONICE_ARG_FLAGS: ReadonlySet<string> = new Set(["-c", "-n"]);
const TIMEOUT_ARG_FLAGS: ReadonlySet<string> = new Set(["-s", "-k", "--signal", "--kill-after"]);
const WATCH_ARG_FLAGS: ReadonlySet<string> = new Set(["-n", "--interval"]);
const EXEC_ARG_FLAGS: ReadonlySet<string> = new Set(["-a"]);
const EMPTY_ARG_FLAGS: ReadonlySet<string> = new Set();

interface FlagSkipOptions {
  readonly argFlags: ReadonlySet<string>;
  readonly positionals: number;
}

export function tokenizeShellSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let i = 0;
  const flush = (): void => {
    if (!started) return;
    tokens.push(current);
    current = "";
    started = false;
  };
  const consumeRedirect = (start: number, ch: string): number => {
    let op = ch;
    let j = start + 1;
    while (j < segment.length && segment[j] === ch) {
      op += ch;
      j += 1;
    }
    if (segment[j] === "&") {
      op += "&";
      j += 1;
      while (j < segment.length && /[0-9-]/.test(segment[j] ?? "")) {
        op += segment[j];
        j += 1;
      }
    }
    tokens.push(op);
    return j;
  };

  while (i < segment.length) {
    const ch = segment[i];
    if (ch === undefined) break;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      flush();
      i += 1;
      continue;
    }
    if (ch === "#" && !started) break;
    if (ch === "'") {
      started = true;
      i += 1;
      while (i < segment.length && segment[i] !== "'") {
        const inner = segment[i];
        if (inner !== undefined) current += inner;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      started = true;
      i += 1;
      while (i < segment.length && segment[i] !== '"') {
        const inner = segment[i];
        if (inner === undefined) break;
        if (inner === "\\" && i + 1 < segment.length) {
          const next = segment[i + 1];
          if (next === '"' || next === "\\" || next === "$" || next === "`") {
            current += next;
            i += 2;
            continue;
          }
        }
        current += inner;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === "\\") {
      started = true;
      const next = segment[i + 1];
      if (next !== undefined) {
        current += next;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "{" || ch === "}") {
      flush();
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === ">" || ch === "<") {
      if (started && /^\d+$/.test(current)) {
        const prefix = current;
        current = "";
        started = false;
        const saved = tokens.length;
        i = consumeRedirect(i, ch);
        const op = tokens[saved];
        if (op !== undefined) tokens[saved] = `${prefix}${op}`;
        continue;
      }
      flush();
      i = consumeRedirect(i, ch);
      continue;
    }
    started = true;
    current += ch;
    i += 1;
  }
  flush();
  return tokens;
}

export interface StrippedCommand {
  readonly tokens: readonly string[];
  readonly usedSudo: boolean;
}

export function isRedirectionOp(token: string): boolean {
  return /^(?:\d*|&)(?:<<<|<<|>>|>|<)(?:&\d+-?)?$/.test(token);
}

function skipFlagArgs(tokens: readonly string[], start: number, options: FlagSkipOptions): number {
  let i = start;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) break;
    if (token === "--") {
      i += 1;
      break;
    }
    if (!token.startsWith("-") || token === "-") break;
    i += options.argFlags.has(token) ? 2 : 1;
  }
  return i + options.positionals;
}

export function stripCommandPrefix(rawTokens: readonly string[]): StrippedCommand {
  let i = 0;
  let usedSudo = false;
  while (i < rawTokens.length) {
    const token = rawTokens[i];
    if (token === undefined) break;
    if (ENV_ASSIGNMENT_RE.test(token)) {
      i += 1;
      continue;
    }
    if (isRedirectionOp(token)) {
      if (/[<>]&\d+-?$/.test(token)) {
        i += 1;
        continue;
      }
      i += 2;
      continue;
    }
    if (token === "(" || token === "{" || token === ")" || token === "}" || token === "!" || CONTROL_PREFIXES.has(token)) {
      i += 1;
      continue;
    }
    if (token === "sudo") {
      usedSudo = true;
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: SUDO_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "env") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: ENV_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "command" || token === "builtin" || token === "nohup") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: EMPTY_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "exec") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: EXEC_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "time") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: TIME_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "nice") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: NICE_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "ionice") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: IONICE_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (token === "timeout") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: TIMEOUT_ARG_FLAGS, positionals: 1 });
      continue;
    }
    if (token === "watch") {
      i = skipFlagArgs(rawTokens, i + 1, { argFlags: WATCH_ARG_FLAGS, positionals: 0 });
      continue;
    }
    if (WRAPPERS.has(token)) {
      i += 1;
      continue;
    }
    return { tokens: rawTokens.slice(i), usedSudo };
  }
  return { tokens: [], usedSudo };
}

export function basenameOf(token: string): string {
  const slash = token.lastIndexOf("/");
  return slash === -1 ? token : token.slice(slash + 1);
}

export function flagsFrom(tokens: readonly string[], start: number): readonly string[] {
  const flags: string[] = [];
  for (let i = start; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined || token === "--") break;
    if (token.startsWith("-") && token.length > 1) flags.push(token);
  }
  return flags;
}

export function hasShortFlag(flags: readonly string[], letter: string): boolean {
  return flags.some((flag) => /^-[^-]/.test(flag) && flag.slice(1).includes(letter));
}
