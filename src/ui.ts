import type { Palette } from "./types";

export function writeDollarCommand(command: string, palette: Palette | null, emphasize: boolean): void {
  const indented = command.replace(/\n/g, "\n  ");
  const base = `$ ${indented}`;
  const styled = palette === null ? base : `${palette.gray}${emphasize ? palette.bold : ""}${base}${palette.reset}`;
  process.stderr.write(`${styled}\n`);
}

export function writeNote(note: string, palette: Palette | null): void {
  if (note === "") return;
  const oneLine = note.replace(/\s*\n\s*/g, " ");
  process.stderr.write(palette === null ? `  ${oneLine}\n` : `  ${palette.dim}${oneLine}${palette.reset}\n`);
}

export function writeDanger(reason: string, palette: Palette | null): void {
  const text = `⚠ Destructive: ${reason}`;
  process.stderr.write(palette === null ? `  ${text}\n` : `  ${palette.yellow}${palette.bold}${text}${palette.reset}\n`);
}

export function writeMissing(missing: readonly string[], palette: Palette | null): void {
  for (const executable of missing) {
    const text = `note: '${executable}' is not installed in PATH`;
    process.stderr.write(palette === null ? `${text}\n` : `  ${palette.yellow}${text}${palette.reset}\n`);
  }
}

export function writeContinueHint(palette: Palette | null): void {
  const lines = [
    "  No previous session to continue.",
    "  Ask something with: ? <question>",
    "  Or start a session with: ?? <follow-up>",
  ];
  const text = palette === null ? lines.join("\n") : lines.map((line) => `${palette.dim}${line}${palette.reset}`).join("\n");
  process.stderr.write(`${text}\n`);
}
