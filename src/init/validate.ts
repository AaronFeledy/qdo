const COMMAND_NAME_RE = /^[A-Za-z0-9_?-]+$/;

export function validateCommandName(name: string): string | null {
  if (name === "") return "Command name cannot be empty.";
  if (!COMMAND_NAME_RE.test(name)) {
    return `Invalid command name '${name}': use only letters, digits, '_', '-', and '?'.`;
  }
  return null;
}
