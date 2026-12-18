import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { Buffer } from "node:buffer";
import { findOnPath, isWsl } from "./path-util";
import type { Env } from "./types";

interface ClipboardCandidate {
  readonly cmd: string;
  readonly args: readonly string[];
}

function writeOsc52(text: string): boolean {
  const payload = Buffer.from(text, "utf8").toString("base64");
  const sequence = `\x1b]52;c;${payload}\x07`;
  try {
    const fd = fs.openSync("/dev/tty", "w");
    try {
      fs.writeSync(fd, sequence);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (process.stdout.isTTY === true) {
      process.stdout.write(sequence);
      return true;
    }
    return false;
  }
}

export function copyToClipboard(text: string, env: Env = process.env): boolean {
  const candidates: ClipboardCandidate[] = [];
  if (isWsl(env)) {
    const winClip = "/mnt/c/Windows/System32/clip.exe";
    const clip = findOnPath("clip.exe", env) ?? (fs.existsSync(winClip) ? winClip : null);
    if (clip !== null) candidates.push({ cmd: clip, args: [] });
  }
  const tools: readonly ClipboardCandidate[] = [
    { cmd: "wl-copy", args: [] },
    { cmd: "xclip", args: ["-selection", "clipboard"] },
    { cmd: "xsel", args: ["--clipboard", "--input"] },
    { cmd: "pbcopy", args: [] },
  ];
  for (const tool of tools) {
    const resolved = findOnPath(tool.cmd, env);
    if (resolved !== null) candidates.push({ cmd: resolved, args: tool.args });
  }
  for (const candidate of candidates) {
    const result = spawnSync(candidate.cmd, [...candidate.args], {
      input: text,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 1500,
    });
    if (result.error === undefined && result.status === 0) return true;
  }
  return writeOsc52(text);
}
