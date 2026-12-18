import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import * as tty from "node:tty";
import type { Palette } from "./types";

export { ANSI_PALETTE, PLAIN_PALETTE, detectColorEnabled, paletteFor, renderMarkdownForTerminal } from "./style";
export { Spinner } from "./spinner";
export { copyToClipboard } from "./clipboard";
export { writeContinueHint, writeDanger, writeDollarCommand, writeMissing, writeNote } from "./ui";

function restoreTty(stream: tty.ReadStream): void {
  try {
    stream.setRawMode(false);
    stream.pause();
    stream.destroy();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}

export async function promptTtyLine(label: string): Promise<string | null> {
  let input: tty.ReadStream;
  let output: tty.WriteStream;
  try {
    input = new tty.ReadStream(fs.openSync("/dev/tty", "r"));
    output = new tty.WriteStream(fs.openSync("/dev/tty", "w"));
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
  const rl = readline.createInterface({ input, output, terminal: true });
  return await new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      rl.close();
      input.destroy();
      output.destroy();
      resolve(value);
    };
    rl.on("SIGINT", () => finish(null));
    rl.on("close", () => finish(null));
    rl.question(label, (answer: string) => finish(answer));
  });
}

export type ActionKey = "run" | "edit" | "copy" | "follow-up" | "open";

function mapActionKey(data: string, isDanger: boolean): ActionKey | null | undefined {
  if (data === "\x03" || data === "\x04" || data === "\x1b") return null;
  if (data === "\r" || data === "\n") return isDanger ? null : "run";
  if (data === "q" || data === "Q") return null;
  if (data === "r" || data === "R") return "run";
  if (data === "e" || data === "E") return "edit";
  if (data === "c" || data === "C") return "copy";
  if (data === "f" || data === "F") return "follow-up";
  if (data === "o" || data === "O") return "open";
  return undefined;
}

function actionBarText(isDanger: boolean, palette: Palette | null): string {
  if (palette === null) {
    return isDanger
      ? "  [r]un  [e]dit  [c]opy  [f]ollow-up  [o]pen  [q]uit (Enter)"
      : "  [Enter/r]un  [e]dit  [c]opy  [f]ollow-up  [o]pen  [q]uit";
  }
  const key = (label: string, rest: string): string =>
    `${palette.cyan}${palette.bold}[${label}]${palette.reset}${rest}`;
  const parts = isDanger
    ? [
        key("r", "un"),
        key("e", "dit"),
        key("c", "opy"),
        key("f", "ollow-up"),
        key("o", "pen"),
        `${key("q", "uit")} ${palette.dim}(Enter)${palette.reset}`,
      ]
    : [
        key("Enter/r", "un"),
        key("e", "dit"),
        key("c", "opy"),
        key("f", "ollow-up"),
        key("o", "pen"),
        key("q", "uit"),
      ];
  return `  ${parts.join("  ")}`;
}

export async function readActionKey(palette: Palette | null, isDanger: boolean): Promise<ActionKey | null> {
  let stream: tty.ReadStream;
  try {
    stream = new tty.ReadStream(fs.openSync("/dev/tty", "r"));
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write("note: could not read terminal input\n");
      return null;
    }
    throw error;
  }
  stream.setRawMode(true);
  stream.resume();
  const bar = actionBarText(isDanger, palette);
  process.stderr.write(bar);
  const clearBar = palette === null ? `\r${" ".repeat(bar.length)}\r` : "\r\x1b[K";
  return await new Promise<ActionKey | null>((resolve, reject) => {
    const onData = (data: Buffer | string): void => {
      const text = typeof data === "string" ? data : data.toString("utf8");
      const key = mapActionKey(text, isDanger);
      if (key === undefined) return;
      process.stderr.write(clearBar);
      cleanup();
      resolve(key);
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      stream.off("data", onData);
      stream.off("error", onError);
      restoreTty(stream);
    };
    stream.on("data", onData);
    stream.on("error", onError);
  });
}

export async function editLineTty(initial: string, label: string, useAnsi: boolean): Promise<string | null> {
  let stream: tty.ReadStream;
  try {
    stream = new tty.ReadStream(fs.openSync("/dev/tty", "r"));
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
  stream.setRawMode(true);
  stream.resume();
  return await new Promise<string | null>((resolve, reject) => {
    let value = initial;
    let settled = false;
    let lastWidth = 0;
    const render = (): void => {
      const visible = `${label}${value}`;
      if (useAnsi) {
        process.stderr.write(`\r\x1b[K${visible}`);
        return;
      }
      const width = Math.max(lastWidth, visible.length);
      process.stderr.write(`\r${" ".repeat(width)}\r${visible}`);
      lastWidth = visible.length;
    };
    render();
    const clearLine = (): void => {
      process.stderr.write(useAnsi ? "\r\x1b[K" : `\r${" ".repeat(lastWidth)}\r`);
    };
    const cleanup = (): void => {
      stream.off("data", onData);
      stream.off("error", onError);
      restoreTty(stream);
    };
    const finish = (result: string | null): void => {
      if (settled) return;
      settled = true;
      clearLine();
      cleanup();
      resolve(result);
    };
    const onData = (data: Buffer | string): void => {
      const text = typeof data === "string" ? data : data.toString("utf8");
      const chars = Array.from(text);
      let changed = false;
      for (let i = 0; i < chars.length; i += 1) {
        const ch = chars[i];
        if (ch === undefined) break;
        if (ch === "\x1b") {
          const next = chars[i + 1];
          if (next === "[" || next === "O") {
            i += 2;
            while (i < chars.length) {
              const code = chars[i];
              if (code !== undefined && /[A-Za-z~]/.test(code)) break;
              i += 1;
            }
            continue;
          }
          finish(null);
          return;
        }
        if (ch === "\r" || ch === "\n") {
          finish(value);
          return;
        }
        if (ch === "\x03" || ch === "\x04") {
          finish(null);
          return;
        }
        if (ch === "\x7f" || ch === "\b") {
          if (value.length > 0) {
            value = Array.from(value).slice(0, -1).join("");
            changed = true;
          }
          continue;
        }
        if (ch === "\x15") {
          value = "";
          changed = true;
          continue;
        }
        if (ch < " ") continue;
        value += ch;
        changed = true;
      }
      if (changed) render();
    };
    const onError = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    stream.on("data", onData);
    stream.on("error", onError);
  });
}

export function editWithEditor(command: string): string | null {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-edit-"));
  const file = path.join(directory, "command.sh");
  try {
    fs.writeFileSync(file, command, { mode: 0o600 });
    const editorSpec = process.env["EDITOR"] ?? process.env["VISUAL"] ?? "vi";
    const parts = editorSpec.split(/\s+/).filter((part) => part !== "");
    const bin = parts[0] ?? "vi";
    const result = spawnSync(bin, [...parts.slice(1), file], { stdio: "inherit" });
    if (result.error !== undefined || result.status !== 0) return null;
    const edited = fs.readFileSync(file, "utf8").trim();
    return edited === "" ? null : edited;
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export function editCommand(command: string, palette: Palette | null): Promise<string | null> {
  if (!command.includes("\n")) {
    const label = palette === null ? "  edit> " : `  ${palette.cyan}edit>${palette.reset} `;
    return editLineTty(command, label, palette !== null);
  }
  return Promise.resolve(editWithEditor(command));
}
