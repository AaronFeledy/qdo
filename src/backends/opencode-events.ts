import { isRecord, stringField } from "../guards";
import { collapseWhitespace, shorten } from "../text";

export type OpenCodeEvent =
  | { readonly type: "step_start"; readonly sessionId: string | null }
  | {
      readonly type: "tool_use";
      readonly sessionId: string | null;
      readonly tool: string;
      readonly status: string;
      readonly title: string;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | { readonly type: "text"; readonly sessionId: string | null; readonly partId: string | null; readonly text: string }
  | { readonly type: "step_finish"; readonly sessionId: string | null; readonly reason: string }
  | { readonly type: "error"; readonly sessionId: string | null; readonly message: string }
  | { readonly type: "unknown"; readonly raw: string };

export function parseOpenCodeEvent(line: string): OpenCodeEvent {
  let data: unknown;
  try {
    data = JSON.parse(line.trim());
  } catch (error) {
    if (error instanceof SyntaxError) return { type: "unknown", raw: line };
    throw error;
  }
  if (!isRecord(data)) return { type: "unknown", raw: line };
  const type = stringField(data, "type");
  const sessionId = stringField(data, "sessionID");
  const part = data["part"];
  const partRecord = isRecord(part) ? part : null;
  switch (type) {
    case "step_start":
      return { type: "step_start", sessionId };
    case "tool_use": {
      const tool = (partRecord !== null ? stringField(partRecord, "tool") : null) ?? "tool";
      const state = partRecord !== null ? partRecord["state"] : undefined;
      const stateRecord = isRecord(state) ? state : null;
      const status = (stateRecord !== null ? stringField(stateRecord, "status") : null) ?? "unknown";
      const title = (stateRecord !== null ? stringField(stateRecord, "title") : null) ?? tool;
      const inputValue = stateRecord !== null ? stateRecord["input"] : undefined;
      const input = isRecord(inputValue) ? inputValue : {};
      return { type: "tool_use", sessionId, tool, status, title, input };
    }
    case "text": {
      const text = (partRecord !== null ? stringField(partRecord, "text") : null) ?? stringField(data, "text");
      if (text === null) return { type: "unknown", raw: line };
      const partId = partRecord !== null ? stringField(partRecord, "id") : null;
      return { type: "text", sessionId, partId, text };
    }
    case "step_finish": {
      const reason = (partRecord !== null ? stringField(partRecord, "reason") : null) ?? "unknown";
      return { type: "step_finish", sessionId, reason };
    }
    case "error": {
      const errorValue = data["error"];
      const message =
        (isRecord(errorValue) ? stringField(errorValue, "message") : null) ??
        stringField(data, "message") ??
        "OpenCode error";
      return { type: "error", sessionId, message };
    }
    default:
      return { type: "unknown", raw: line };
  }
}

function firstInputString(input: Readonly<Record<string, unknown>>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

export function formatToolStatus(tool: string, input: Readonly<Record<string, unknown>>): string {
  const clean = (value: string): string => shorten(collapseWhitespace(value), 48);
  if (tool === "read") {
    const file = firstInputString(input, ["filePath", "path", "file"]);
    return file !== null ? `read ${clean(file)}` : "read";
  }
  if (tool === "glob") {
    const pattern = firstInputString(input, ["pattern", "path"]);
    return pattern !== null ? `glob ${clean(pattern)}` : "glob";
  }
  if (tool === "grep") {
    const pattern = firstInputString(input, ["pattern", "query"]);
    return pattern !== null ? `grep ${clean(pattern)}` : "grep";
  }
  const detail = firstInputString(input, ["filePath", "path", "pattern", "command", "description", "query"]);
  return detail !== null ? `${tool} ${clean(detail)}` : tool;
}
