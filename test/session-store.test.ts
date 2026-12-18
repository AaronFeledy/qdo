import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionStore, sessionScope } from "../src/session-store";
import { isRecord } from "../src/guards";

let directory = "";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-session-test-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("sessionScope", () => {
  it("prefers tmux pane, then shell pid, then cwd", () => {
    expect(sessionScope({ TMUX_PANE: "%3", QDO_SHELL_PID: "42" }, "/work")).toBe("tmux:%3");
    expect(sessionScope({ QDO_SHELL_PID: "42" }, "/work")).toBe("shell:42");
    expect(sessionScope({}, "/work")).toBe("cwd:/work");
  });
});

describe("SessionStore", () => {
  it("resolves the scoped session for the requested backend or the latest matching backend record", () => {
    const file = path.join(directory, "sessions.json");
    const store = new SessionStore(file);
    store.set("tmux:%1", { backend: "opencode", sessionId: "ses_a", cwd: "/work/a" });
    store.set("cwd:/work/b", { backend: "opencode", sessionId: "ses_b", cwd: "/work/b" });
    store.set("cwd:/work/c", { backend: "other", sessionId: "ses_c", cwd: "/work/c" });

    expect(store.resolve("tmux:%1", "opencode")).toBe("ses_a");
    expect(store.resolve("cwd:/work/b", "opencode")).toBe("ses_b");
    expect(store.resolve("cwd:/work/missing", "opencode")).toBe("ses_b");
    expect(store.resolve("tmux:%1", "other")).toBe("ses_c");
    expect(store.resolve("cwd:/work/missing", "unknown")).toBeNull();

    expect(store.previousCwd("ses_a", "tmux:%1")).toBe("/work/a");
    expect(store.previousCwd("ses_b", "unrelated")).toBe("/work/b");
    expect(store.previousCwd("ses_missing", "tmux:%1")).toBeNull();

    const reloaded = new SessionStore(file);
    expect(reloaded.resolve("tmux:%1", "opencode")).toBe("ses_a");
    expect(reloaded.resolve("cwd:/missing", "opencode")).toBe("ses_b");
    expect(reloaded.get("cwd:/work/c")).toBe("ses_c");
  });

  it("writes the store with 0600 permissions and leaves no temporary files", () => {
    const file = path.join(directory, "sessions.json");
    new SessionStore(file).set("cwd:/x", { backend: "opencode", sessionId: "ses_x", cwd: "/x" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(directory).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("prunes the oldest scopes beyond 50 records", () => {
    const file = path.join(directory, "sessions.json");
    const store = new SessionStore(file);
    for (let i = 0; i < 55; i += 1) {
      store.set(`cwd:/scope-${i}`, { backend: "opencode", sessionId: `ses_${i}`, cwd: `/scope-${i}` });
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!isRecord(parsed)) throw new Error("invalid store shape");
    const scopes = parsed["scopes"];
    if (!isRecord(scopes)) throw new Error("invalid scopes shape");
    const expected = Array.from({ length: 50 }, (_, index) => `cwd:/scope-${index + 5}`).sort();
    expect(Object.keys(scopes).sort()).toEqual(expected);
  });

  it("starts empty when the store file is corrupt and recovers on the next write", () => {
    const file = path.join(directory, "sessions.json");
    fs.writeFileSync(file, "{not json");
    const store = new SessionStore(file);
    expect(store.resolve("cwd:/x", "opencode")).toBeNull();
    store.set("cwd:/x", { backend: "opencode", sessionId: "ses_new", cwd: "/x" });
    expect(new SessionStore(file).resolve("cwd:/x", "opencode")).toBe("ses_new");
  });

  it("ignores malformed records while keeping valid ones", () => {
    const file = path.join(directory, "sessions.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        scopes: {
          "cwd:/good": { backend: "opencode", sessionId: "ses_good", updatedAt: 10, cwd: "/good" },
          "cwd:/bad-backend": { backend: 7, sessionId: "ses_bad", updatedAt: 20, cwd: "/bad" },
          "cwd:/bad-session": { backend: "opencode", sessionId: "", updatedAt: 30, cwd: "/bad" },
          "cwd:/bad-time": { backend: "opencode", sessionId: "ses_bad", updatedAt: "soon", cwd: "/bad" },
        },
      }),
    );
    const store = new SessionStore(file);
    expect(store.resolve("cwd:/good", "opencode")).toBe("ses_good");
    expect(store.resolve("cwd:/bad-backend", "opencode")).toBe("ses_good");
    expect(store.get("cwd:/bad-session")).toBeNull();
    expect(store.get("cwd:/bad-time")).toBeNull();
  });

  it("computes the default file path from XDG_STATE_HOME or HOME", () => {
    expect(SessionStore.defaultFilePath({ HOME: "/home/a", XDG_STATE_HOME: "/state" })).toBe(
      path.join("/state", "qdo", "sessions.json"),
    );
    expect(SessionStore.defaultFilePath({ HOME: "/home/a" })).toBe(
      path.join("/home/a", ".local", "state", "qdo", "sessions.json"),
    );
  });
});
