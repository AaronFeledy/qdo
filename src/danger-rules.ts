import { flagsFrom, hasShortFlag } from "./shell-ast";

export const SHELL_NAMES: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

const BLOCK_DEVICE_RE = /^\/dev\/(?:sd|nvme|vd|hd|loop)/;

interface GitSubcommand {
  readonly name: string;
  readonly index: number;
}

function gitSubcommand(tokens: readonly string[]): GitSubcommand | null {
  let i = 1;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) break;
    if (token === "-C" || token === "-c" || token === "--git-dir" || token === "--work-tree") {
      i += 2;
      continue;
    }
    if (token.startsWith("-")) {
      i += 1;
      continue;
    }
    return { name: token, index: i };
  }
  return null;
}

export function redirectionDanger(tokens: readonly string[]): string | null {
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const token = tokens[i];
    const target = tokens[i + 1];
    if (token === undefined || target === undefined) continue;
    if (/^\d*>>?$/.test(token) && BLOCK_DEVICE_RE.test(target)) return "writes directly to a block device";
  }
  return null;
}

function forceKillDanger(base: string, tokens: readonly string[]): string | null {
  if (base === "killall") return "killall terminates processes by name";
  if (base === "pkill") return "pkill terminates processes by name";
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined) break;
    if (token === "-9" || token === "-KILL" || token === "-SIGKILL") return "force-kills processes without cleanup";
    if (token === "-s" || token === "-n") {
      const signal = tokens[i + 1];
      if (signal === "KILL" || signal === "SIGKILL" || signal === "9") return "force-kills processes without cleanup";
    }
  }
  return null;
}

function hasGlob(operand: string): boolean {
  return operand.includes("*") || operand.includes("?") || operand.includes("[");
}

function dockerDanger(tokens: readonly string[]): string | null {
  const words = tokens.slice(1).filter((token) => !token.startsWith("-"));
  const first = words[0];
  const second = words[1];
  if (first === "rm" || first === "rmi") return "docker rm removes containers or images";
  if ((first === "container" || first === "image") && second === "rm") return "docker rm removes containers or images";
  if (first === "system" && second === "prune") return "docker system prune removes containers, images, and volumes";
  if (first === "volume" && (second === "prune" || second === "rm")) return "docker volume prune/rm deletes volumes";
  if (first === "compose" && second === "down" && tokens.some((token) => token === "-v" || token === "--volumes")) {
    return "docker compose down -v deletes volumes";
  }
  return null;
}

function detectSpecificDanger(base: string, tokens: readonly string[], usedSudo: boolean): string | null {
  switch (base) {
    case "rm": {
      if (usedSudo) return "sudo rm deletes files with elevated privileges";
      const flags = flagsFrom(tokens, 1);
      const recursive = flags.includes("--recursive") || hasShortFlag(flags, "r") || hasShortFlag(flags, "R");
      const force = flags.includes("--force") || hasShortFlag(flags, "f");
      if (recursive && force) return "recursive force delete (rm -rf)";
      if (recursive) return "recursive delete (rm -r)";
      if (force) return "forced delete (rm -f)";
      return null;
    }
    case "git": {
      const sub = gitSubcommand(tokens);
      if (sub === null) return null;
      const args = tokens.slice(sub.index + 1);
      const flags = flagsFrom(tokens, sub.index + 1);
      if (sub.name === "reset" && flags.includes("--hard")) return "git reset --hard discards uncommitted changes";
      if (sub.name === "clean" && (flags.includes("--force") || hasShortFlag(flags, "f"))) {
        return "git clean -f deletes untracked files";
      }
      if (sub.name === "push" && (flags.includes("--force") || hasShortFlag(flags, "f"))) {
        return "git push --force rewrites remote history";
      }
      if (sub.name === "checkout" && (args.includes(".") || flags.includes("-f") || flags.includes("--force"))) {
        return "git checkout discards uncommitted changes";
      }
      if (sub.name === "restore" && args.includes(".") && !flags.includes("--staged")) {
        return "git restore discards uncommitted changes";
      }
      if (
        sub.name === "branch" &&
        (hasShortFlag(flags, "D") || (flags.includes("--delete") && flags.includes("--force")))
      ) {
        return "git branch -D force-deletes a branch";
      }
      return null;
    }
    case "shred":
      return "shred overwrites files";
    case "unlink": {
      const operands = tokens.slice(1).filter((token) => !token.startsWith("-"));
      if (operands.length > 1 || operands.some(hasGlob)) return "unlink removes multiple or globbed files";
      return null;
    }
    case "find":
      return tokens.includes("-delete") ? "find -delete removes matching files" : null;
    case "sed": {
      const flags = flagsFrom(tokens, 1);
      const inPlace = flags.some((flag) => flag === "--in-place" || /^-[^-]*i/.test(flag));
      return inPlace ? "sed -i edits files in place" : null;
    }
    case "dd":
      return tokens.slice(1).some((token) => token.startsWith("of=")) ? "dd writes raw data with of=" : null;
    case "wipefs":
      return "wipefs erases filesystem signatures";
    case "fdisk":
      return "fdisk modifies disk partitions";
    case "parted":
      return "parted modifies disk partitions";
    case "chmod": {
      const flags = flagsFrom(tokens, 1);
      const recursive = flags.includes("--recursive") || hasShortFlag(flags, "R");
      return recursive ? "recursive chmod changes permissions on every file" : null;
    }
    case "chown": {
      const flags = flagsFrom(tokens, 1);
      const recursive = flags.includes("--recursive") || hasShortFlag(flags, "R");
      return recursive ? "recursive chown changes ownership on every file" : null;
    }
    case "docker":
      return dockerDanger(tokens);
    case "docker-compose":
      return tokens[1] === "down" && tokens.some((token) => token === "-v" || token === "--volumes")
        ? "docker-compose down -v deletes volumes"
        : null;
    case "systemctl": {
      const action = tokens.slice(1).find((token) => !token.startsWith("-"));
      if (action === "stop" || action === "disable" || action === "restart") {
        return `systemctl ${action} affects running services`;
      }
      return null;
    }
    case "kill":
    case "pkill":
    case "killall":
      return forceKillDanger(base, tokens);
    case "shutdown":
    case "reboot":
    case "poweroff":
      return "shuts down or reboots the machine";
    default:
      if (base.startsWith("mkfs")) return "mkfs formats a filesystem";
      return null;
  }
}

export function detectCommandDanger(base: string, tokens: readonly string[], usedSudo: boolean): string | null {
  const specific = detectSpecificDanger(base, tokens, usedSudo);
  if (specific !== null) return specific;
  if (usedSudo) return "sudo runs with elevated privileges";
  return null;
}
