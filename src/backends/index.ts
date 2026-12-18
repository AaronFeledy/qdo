import { UnknownBackendError } from "../errors";
import { opencodeBackend } from "./opencode";
import type { Backend } from "./types";

export const SUPPORTED_BACKENDS: readonly string[] = ["opencode"];

export function resolveBackend(name: string | null): Backend {
  const requested = name === null || name.trim() === "" ? "opencode" : name.trim();
  switch (requested) {
    case "opencode":
      return opencodeBackend;
    default:
      throw new UnknownBackendError(requested, SUPPORTED_BACKENDS);
  }
}

export type { Backend } from "./types";
