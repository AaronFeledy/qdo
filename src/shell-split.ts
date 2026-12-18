export type ShellSeparator = "|" | "||" | "&&" | ";" | "&" | "end";

export interface ShellPiece {
  readonly text: string;
  readonly separator: ShellSeparator;
}

export function splitShellPieces(command: string): readonly ShellPiece[] {
  const pieces: ShellPiece[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let i = 0;
  const pushPiece = (separator: ShellSeparator): void => {
    pieces.push({ text: current, separator });
    current = "";
  };
  while (i < command.length) {
    const ch = command[i];
    if (ch === undefined) break;
    if (quote !== null) {
      current += ch;
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        const next = command[i + 1];
        if (next !== undefined) {
          current += next;
          i += 2;
          continue;
        }
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      const next = command[i + 1];
      if (next !== undefined) {
        current += next;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === "#" && (current.length === 0 || /\s/.test(current[current.length - 1] ?? ""))) {
      while (i < command.length && command[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "\n" || ch === ";") {
      pushPiece(";");
      i += 1;
      continue;
    }
    if (ch === "|") {
      if (command[i + 1] === "|") {
        pushPiece("||");
        i += 2;
      } else {
        pushPiece("|");
        i += 1;
      }
      continue;
    }
    if (ch === "&") {
      const prev = current[current.length - 1];
      if (prev === ">" || prev === "<") {
        current += ch;
        i += 1;
        continue;
      }
      if (command[i + 1] === "&") {
        pushPiece("&&");
        i += 2;
      } else {
        pushPiece("&");
        i += 1;
      }
      continue;
    }
    current += ch;
    i += 1;
  }
  pieces.push({ text: current, separator: "end" });
  return pieces;
}

export function splitShellSegments(command: string): readonly string[] {
  return splitShellPieces(command)
    .map((piece) => piece.text.trim())
    .filter((segment) => segment.length > 0);
}

export function shellPipelines(command: string): readonly (readonly string[])[] {
  const pipelines: string[][] = [];
  let current: string[] = [];
  for (const piece of splitShellPieces(command)) {
    const text = piece.text.trim();
    if (text !== "") current.push(text);
    if (piece.separator !== "|") {
      if (current.length > 0) pipelines.push(current);
      current = [];
    }
  }
  if (current.length > 0) pipelines.push(current);
  return pipelines;
}
