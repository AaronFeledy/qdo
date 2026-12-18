import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord, numberField, stringField } from "./guards";
import { homeDir } from "./path-util";
import type { Env, SessionRecord } from "./types";

const MAX_SCOPE_RECORDS = 50;

interface PersistedStore {
  readonly version: number;
  readonly scopes: Readonly<Record<string, SessionRecord>>;
}

export interface SessionEntry {
  readonly backend: string;
  readonly sessionId: string;
  readonly cwd: string | null;
}

function loadRecords(filePath: string): Map<string, SessionRecord> {
  const records = new Map<string, SessionRecord>();
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error) return records;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return records;
    throw error;
  }
  if (!isRecord(parsed)) return records;
  const scopes = parsed["scopes"];
  if (!isRecord(scopes)) return records;
  for (const [scope, value] of Object.entries(scopes)) {
    if (!isRecord(value)) continue;
    const backend = stringField(value, "backend");
    const sessionId = stringField(value, "sessionId");
    const updatedAt = numberField(value, "updatedAt");
    const cwd = stringField(value, "cwd");
    if (backend === null || backend === "" || sessionId === null || sessionId === "" || updatedAt === null) continue;
    records.set(scope, { backend, sessionId, updatedAt, cwd });
  }
  return records;
}

export function sessionScope(env: Env, cwd: string): string {
  const pane = env["TMUX_PANE"];
  if (pane !== undefined && pane !== "") return `tmux:${pane}`;
  const shellPid = env["QDO_SHELL_PID"];
  if (shellPid !== undefined && shellPid !== "") return `shell:${shellPid}`;
  return `cwd:${cwd}`;
}

export class SessionStore {
  private readonly filePath: string;
  private records: Map<string, SessionRecord>;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.records = loadRecords(filePath);
  }

  static defaultFilePath(env: Env = process.env): string {
    const home = homeDir(env);
    const stateHome = env["XDG_STATE_HOME"];
    const base = stateHome !== undefined && stateHome.trim() !== "" ? stateHome : path.join(home, ".local", "state");
    return path.join(base, "qdo", "sessions.json");
  }

  get(scope: string): string | null {
    return this.records.get(scope)?.sessionId ?? null;
  }

  resolve(scope: string, backend: string): string | null {
    const scoped = this.records.get(scope);
    if (scoped !== undefined && scoped.backend === backend) return scoped.sessionId;
    let latest: SessionRecord | null = null;
    for (const record of this.records.values()) {
      if (record.backend !== backend) continue;
      if (latest === null || record.updatedAt >= latest.updatedAt) latest = record;
    }
    return latest?.sessionId ?? null;
  }

  previousCwd(sessionId: string, scope: string): string | null {
    const scoped = this.records.get(scope);
    if (scoped !== undefined && scoped.sessionId === sessionId && scoped.cwd !== null) return scoped.cwd;
    for (const record of this.records.values()) {
      if (record.sessionId === sessionId && record.cwd !== null) return record.cwd;
    }
    return null;
  }

  set(scope: string, entry: SessionEntry): void {
    let latest = 0;
    for (const record of this.records.values()) {
      if (record.updatedAt > latest) latest = record.updatedAt;
    }
    const updatedAt = Math.max(Date.now(), latest + 1);
    this.records.delete(scope);
    this.records.set(scope, { backend: entry.backend, sessionId: entry.sessionId, updatedAt, cwd: entry.cwd });
    this.prune();
    this.save();
  }

  private prune(): void {
    if (this.records.size <= MAX_SCOPE_RECORDS) return;
    const sorted = [...this.records.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    this.records = new Map(sorted.slice(0, MAX_SCOPE_RECORDS));
  }

  private save(): void {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const data: PersistedStore = { version: 1, scopes: Object.fromEntries(this.records) };
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, this.filePath);
    fs.chmodSync(this.filePath, 0o600);
  }
}
