import { describe, expect, it } from "bun:test";
import { parseStructuredResponse } from "../src/parser";
import type { ParsedResponse } from "../src/types";

function expectCommand(response: ParsedResponse): Extract<ParsedResponse, { readonly kind: "command" }> {
  if (response.kind !== "command") throw new Error("expected command response");
  return response;
}

describe("parseStructuredResponse", () => {
  it("parses a command with note and safe marker", () => {
    const raw = "<<<CMD>>>\nls -la\n<<<NOTE>>>\nLists all files.\n<<<SAFE>>>";
    expect(parseStructuredResponse(raw)).toEqual({
      kind: "command",
      command: "ls -la",
      note: "Lists all files.",
      danger: null,
    });
  });

  it("strips fenced code blocks and wrapping single backticks around commands", () => {
    const fenced = "<<<CMD>>>\n```bash\ncd /tmp\nls -la\n```\n<<<NOTE>>>\nTwo steps.\n<<<SAFE>>>";
    expect(parseStructuredResponse(fenced)).toEqual({
      kind: "command",
      command: "cd /tmp\nls -la",
      note: "Two steps.",
      danger: null,
    });
    const backticked = "<<<CMD>>>\n`git status`\n<<<SAFE>>>";
    expect(parseStructuredResponse(backticked)).toEqual({
      kind: "command",
      command: "git status",
      note: "",
      danger: null,
    });
  });

  it("uses the DANGER marker reason when the model reports a destructive command", () => {
    const raw = "<<<CMD>>>\nrm -rf /tmp/build\n<<<NOTE>>>\nCleans build.\n<<<DANGER>>> removes build artifacts";
    expect(parseStructuredResponse(raw)).toEqual({
      kind: "command",
      command: "rm -rf /tmp/build",
      note: "Cleans build.",
      danger: "removes build artifacts",
    });
  });

  it("flags danger when the model says SAFE but the command is destructive", () => {
    const parsed = expectCommand(parseStructuredResponse("<<<CMD>>>\nrm -rf /tmp/x\n<<<NOTE>>>\nclean\n<<<SAFE>>>"));
    expect(parsed.danger).not.toBeNull();
  });

  it("returns answer text from ANSWER markers and markerless prose", () => {
    expect(parseStructuredResponse("<<<ANSWER>>>\nThe `-r` flag means recursive.\n")).toEqual({
      kind: "answer",
      text: "The `-r` flag means recursive.",
    });
    expect(parseStructuredResponse("  just prose  \n")).toEqual({
      kind: "answer",
      text: "just prose",
    });
  });

  it("falls back to the ANSWER section when the CMD section is empty", () => {
    const raw = "<<<CMD>>>\n<<<ANSWER>>>\nI cannot run that.\n";
    expect(parseStructuredResponse(raw)).toEqual({
      kind: "answer",
      text: "I cannot run that.",
    });
  });

  it("normalizes CRLF input and strips markers when no ANSWER section exists", () => {
    expect(parseStructuredResponse("<<<CMD>>>\r\n\r\necho hi\r\n<<<SAFE>>>")).toEqual({
      kind: "command",
      command: "echo hi",
      note: "",
      danger: null,
    });
    expect(parseStructuredResponse("<<<NOTE>>>\nmarker only\n<<<SAFE>>>")).toEqual({
      kind: "answer",
      text: "marker only",
    });
  });
});
