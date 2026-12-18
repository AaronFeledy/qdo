import { assertNever } from "./guards";
import type { AskOptions, CommandAction, ParsedResponse } from "./types";

export function decideCommandAction(
  parsed: ParsedResponse,
  options: AskOptions,
  isTty: boolean,
  missingBins: readonly string[],
): CommandAction {
  if (options.copy) return { kind: "copy" };
  switch (parsed.kind) {
    case "answer":
      return { kind: "answer", formatted: isTty && !options.raw };
    case "command": {
      const dangerous = parsed.danger !== null;
      const missing = missingBins.length > 0;
      if (options.raw) return { kind: "print", showNote: false };
      if (options.dryRun) return { kind: "print", showNote: options.explain };
      if (!isTty) return { kind: "print", showNote: false };
      if (missing) {
        return {
          kind: "preview",
          dangerous,
          showNote: dangerous || options.ask || options.explain,
          showMissing: true,
        };
      }
      if (dangerous && !options.yes) {
        return { kind: "preview", dangerous: true, showNote: true, showMissing: false };
      }
      if (options.ask) {
        return { kind: "preview", dangerous, showNote: true, showMissing: false };
      }
      return { kind: "execute", showNote: options.explain || dangerous, showDanger: dangerous };
    }
    default:
      return assertNever(parsed);
  }
}
