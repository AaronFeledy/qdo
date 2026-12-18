export class UnreachableError extends Error {
  override readonly name = "UnreachableError";

  constructor(readonly value: never) {
    super(`Unreachable value: ${String(value)}`);
  }
}

export class UnknownBackendError extends Error {
  override readonly name = "UnknownBackendError";

  constructor(
    readonly requested: string,
    readonly supported: readonly string[],
  ) {
    super(`Unknown backend '${requested}'. Supported backends: ${supported.join(", ")}.`);
  }
}
