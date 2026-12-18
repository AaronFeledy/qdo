import * as fs from "node:fs";
import * as path from "node:path";
import { configHome } from "../path-util";
import type { BackendSetupResult } from "./types";
import type { Env } from "../types";

export const MANAGED_AGENT_MARKER = "<!-- managed by qdo -->";

export const FALLBACK_FORMAT_INSTRUCTIONS = [
  "You are an inline Linux/bash terminal assistant. Prefer executing tasks: for any task or action request, return one chained bash command using <<<CMD>>>; use <<<ANSWER>>> only for questions, explanations, or when no command applies.",
  "For an executable command:",
  "<<<CMD>>>",
  "<bash command>",
  "<<<NOTE>>>",
  "<brief explanation>",
  "<<<SAFE>>> (or <<<DANGER>>> <short warning> if destructive)",
  "For an explanation or answer:",
  "<<<ANSWER>>>",
  "<concise terminal-friendly answer>",
].join("\n");

const SHELL_ALLOW_PATTERNS = [
  "git status *",
  "git diff *",
  "git log *",
  "git branch *",
  "git rev-parse *",
  "git remote *",
  "ls *",
  "stat *",
  "file *",
  "wc *",
  "df *",
  "du *",
  "free *",
  "uname *",
  "uptime",
  "ps *",
  "ss *",
  "lsof *",
  "docker ps *",
  "docker images *",
  "docker logs *",
  "docker inspect *",
  "docker compose ps *",
  "podman ps *",
  "podman images *",
  "podman logs *",
  "kubectl get *",
  "kubectl describe *",
  "kubectl logs *",
  "systemctl status *",
  "launchctl list *",
  "which *",
  "brew list *",
  "brew info *",
  "lando info *",
  "lando list *",
] as const;

const AGENT_BODY = [
  "You are a CLI-native natural-language shell interface invoked inline from the user's shell via qdo.",
  "The user writes English describing a task and expects it to EXECUTE immediately as a single chained bash command — without explanations or lectures. They sometimes ask questions about the current directory, project, or system state.",
  "",
  "Output ONLY one of two strict formats, with NOTHING outside the markers.",
  "",
  "### Format 1 — Execute a command (DEFAULT — use this for ANY task)",
  "Use Format 1 for any task, transformation, search/list/filter, git/docker/process/service action, directory navigation, or live output a single command or pipeline produces directly:",
  "",
  "<<<CMD>>>",
  "<exact valid command or chained pipeline (&&, |, etc.), ready to run immediately in the user's live shell>",
  "<<<NOTE>>>",
  "<optional one-line terse summary; shown with --explain or on confirmation>",
  "<<<SAFE>>>",
  "",
  "Replace <<<SAFE>>> with <<<DANGER>>> <short reason> ONLY when the command is destructive, hard to undo, or modifies system-wide state: deleting or overwriting existing files/dirs, rm -rf, shred, git reset --hard, git clean -f, git push -f, killing processes, stopping/restarting services, pruning docker volumes/images, dropping or modifying databases, recursive chmod/chown, sudo mutations, dd, mkfs.",
  "",
  "Rules for Format 1:",
  "- Think like a senior Linux/bash power user writing the exact command you would run yourself.",
  "- Respect the user's actual OS (Linux/WSL/macOS) and shell (bash/zsh/fish) from <shell_context>.",
  "- Never wrap commands in backticks or markdown code fences.",
  "- Do not explain or hedge; produce the exact command.",
  "- Use read, glob, or grep only when needed to resolve concrete local details (exact script name, filename, target); do not waste tool calls on generic shell tasks.",
  "",
  "### Format 2 — Direct concise answer (questions only)",
  "Use Format 2 ONLY for questions needing synthesis, diagnosis, or explanation (e.g. \"what changed on this branch?\", \"why is the build failing?\", \"what does this script do?\", summarizing piped logs).",
  "",
  "<<<ANSWER>>>",
  "<direct, tight, scannable terminal answer — no filler or preamble>",
  "",
  "Rules for Format 2:",
  "- Inspect with read-only tools (read, glob, grep, and allowed read-only shell commands such as git status, git diff, git log, docker ps, ss, ps, df) to get real facts before answering.",
  "- Never guess when you can check in one call.",
  "- Keep answers short and high-signal: bullet points or 1-4 lines unless detail is requested.",
  "- Never read .env files or secrets.",
].join("\n");

export function qdoAgentPath(env: Env): string {
  return path.join(configHome(env), "opencode", "agents", "qdo.md");
}

export function hasQdoAgent(env: Env): boolean {
  return fs.existsSync(qdoAgentPath(env));
}

function permissionBlock(): readonly string[] {
  const lines: string[] = [
    "permissions:",
    '  - action: "*"',
    '    resource: "*"',
    "    effect: deny",
    "  - action: read",
    '    resource: "*"',
    "    effect: allow",
    "  - action: read",
    '    resource: "*.env"',
    "    effect: deny",
    "  - action: read",
    '    resource: "*.env.*"',
    "    effect: deny",
    "  - action: read",
    '    resource: "*.env.example"',
    "    effect: allow",
    "  - action: glob",
    '    resource: "*"',
    "    effect: allow",
    "  - action: grep",
    '    resource: "*"',
    "    effect: allow",
    "  - action: external_directory",
    '    resource: "*"',
    "    effect: allow",
  ];
  for (const pattern of SHELL_ALLOW_PATTERNS) {
    lines.push("  - action: shell", `    resource: "${pattern}"`, "    effect: allow");
  }
  return lines;
}

export function renderQdoAgent(model: string | null): string {
  const frontmatter: string[] = [
    "---",
    "description: CLI-first natural-language-to-bash executor for qdo",
    "mode: primary",
    "hidden: true",
    "steps: 8",
  ];
  const trimmedModel = model === null ? "" : model.trim();
  if (trimmedModel !== "") frontmatter.push(`model: ${trimmedModel}`);
  frontmatter.push(...permissionBlock());
  frontmatter.push("---");
  return [...frontmatter, MANAGED_AGENT_MARKER, AGENT_BODY, ""].join("\n");
}

function extractModelFromGenerated(existing: string): string | null {
  const match = /^model:\s*(.+)$/m.exec(existing);
  if (match === null || match[1] === undefined) return null;
  const trimmed = match[1].trim();
  return trimmed === "" ? null : trimmed;
}

function isManagedContent(existing: string): boolean {
  if (!existing.includes(MANAGED_AGENT_MARKER)) return false;
  return existing === renderQdoAgent(extractModelFromGenerated(existing));
}

function readExisting(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}

export interface QdoAgentSetup {
  readonly env: Env;
  readonly model: string | null;
  readonly force: boolean;
}

export function setupQdoAgent(request: QdoAgentSetup): BackendSetupResult {
  const file = qdoAgentPath(request.env);
  const existing = readExisting(file);
  if (existing !== null && !isManagedContent(existing) && !request.force) {
    return {
      ok: false,
      error: `Refusing to overwrite unmanaged or customized agent file '${file}'. Re-run with --force to replace it.`,
    };
  }
  const desired = renderQdoAgent(request.model);
  const created = existing === null;
  if (existing !== desired) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, desired, "utf8");
  }
  return { ok: true, path: file, created };
}
