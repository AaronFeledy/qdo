import { assertNever } from "../guards";
import type { InitOptions } from "../types";
import { renderBashInit } from "./bash";
import { renderFishInit } from "./fish";
import { renderZshInit } from "./zsh";

export { validateCommandName } from "./validate";

export function generateInit(options: InitOptions): string {
  switch (options.shell) {
    case "bash":
      return renderBashInit(options);
    case "zsh":
      return renderZshInit(options);
    case "fish":
      return renderFishInit(options);
    default:
      return assertNever(options.shell);
  }
}
