import type { Env, Palette } from "./types";

export const ANSI_PALETTE: Palette = {
  purple: "\x1b[95m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
  gray: "\x1b[90m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  reset: "\x1b[0m",
};

export const PLAIN_PALETTE: Palette = {
  purple: "",
  cyan: "",
  yellow: "",
  gray: "",
  dim: "",
  bold: "",
  reset: "",
};

export function detectColorEnabled(env: Env): boolean {
  return (env["NO_COLOR"] ?? "") === "" && env["TERM"] !== "dumb";
}

export function paletteFor(isTty: boolean, env: Env): Palette | null {
  return isTty && detectColorEnabled(env) ? ANSI_PALETTE : null;
}

function renderInlineMarkdown(line: string, palette: Palette): string {
  const parts = line.split("`");
  const rendered: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? "";
    if (i % 2 === 1) {
      rendered.push(`${palette.cyan}${part}${palette.reset}`);
    } else {
      rendered.push(
        part.replace(/\*\*([^*]+)\*\*/g, (_match: string, inner: string): string => `${palette.bold}${inner}${palette.reset}`),
      );
    }
  }
  return rendered.join("");
}

export function renderMarkdownForTerminal(text: string, palette: Palette = ANSI_PALETTE): string {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/g, "").split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(`  ${palette.dim}${line}${palette.reset}`);
      continue;
    }
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading !== null && heading[1] !== undefined) {
      out.push(`${palette.purple}${palette.bold}${heading[1]}${palette.reset}`);
      continue;
    }
    out.push(renderInlineMarkdown(line, palette));
  }
  return out.join("\n");
}
