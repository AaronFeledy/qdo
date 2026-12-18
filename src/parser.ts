import { detectDanger } from "./danger";
import type { ParsedResponse } from "./types";

type MarkerKind = "CMD" | "NOTE" | "SAFE" | "DANGER" | "ANSWER";

interface MarkerHit {
  readonly kind: MarkerKind;
  readonly index: number;
  readonly end: number;
}

function isMarkerKind(name: string): name is MarkerKind {
  return name === "CMD" || name === "NOTE" || name === "SAFE" || name === "DANGER" || name === "ANSWER";
}

function findMarkers(text: string): readonly MarkerHit[] {
  const hits: MarkerHit[] = [];
  for (const match of text.matchAll(/<<<(CMD|NOTE|SAFE|DANGER|ANSWER)>>>/g)) {
    const name = match[1];
    const index = match.index;
    if (name === undefined || index === undefined || !isMarkerKind(name)) continue;
    hits.push({ kind: name, index, end: index + match[0].length });
  }
  return hits;
}

function sectionAt(text: string, hits: readonly MarkerHit[], position: number): string {
  const hit = hits[position];
  if (hit === undefined) return "";
  const next = hits[position + 1];
  const end = next === undefined ? text.length : next.index;
  return text.slice(hit.end, end);
}

function firstSection(text: string, hits: readonly MarkerHit[], kind: MarkerKind): string | null {
  const position = hits.findIndex((hit) => hit.kind === kind);
  if (position === -1) return null;
  return sectionAt(text, hits, position);
}

function cleanCommand(raw: string): string {
  let text = raw.trim();
  const lines = text.split("\n");
  const first = lines[0] ?? "";
  const last = lines[lines.length - 1] ?? "";
  if (lines.length >= 2 && /^\s*```[\w-]*\s*$/.test(first) && /^\s*```\s*$/.test(last)) {
    text = lines.slice(1, -1).join("\n").trim();
  }
  if (!text.includes("\n") && text.startsWith("```") && text.endsWith("```") && text.length >= 6) {
    const inner = text.slice(3, -3).trim();
    if (!inner.includes("`")) {
      text = inner.replace(/^(?:bash|sh|shell|zsh|console)\s+/, "");
    }
  }
  if (!text.includes("\n") && text.startsWith("`") && text.endsWith("`") && text.length >= 2) {
    const inner = text.slice(1, -1).trim();
    if (!inner.includes("`")) text = inner;
  }
  return text.trim();
}

export function parseStructuredResponse(raw: string): ParsedResponse {
  const text = raw.replace(/\r\n/g, "\n");
  const hits = findMarkers(text);
  const rawCommand = firstSection(text, hits, "CMD");
  if (rawCommand !== null) {
    const command = cleanCommand(rawCommand);
    if (command !== "") {
      const note = (firstSection(text, hits, "NOTE") ?? "").trim();
      const dangerSection = firstSection(text, hits, "DANGER");
      const markerDanger =
        dangerSection === null ? null : dangerSection.trim() !== "" ? dangerSection.trim() : "destructive command";
      const danger = markerDanger ?? detectDanger(command);
      return { kind: "command", command, note, danger };
    }
  }
  const answerSection = firstSection(text, hits, "ANSWER");
  if (answerSection !== null) {
    return { kind: "answer", text: answerSection.trim() };
  }
  const stripped = hits.length === 0 ? text : text.replace(/<<<(?:CMD|NOTE|SAFE|DANGER|ANSWER)>>>/g, "");
  return { kind: "answer", text: stripped.trim() };
}
