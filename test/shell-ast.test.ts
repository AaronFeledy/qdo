import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  extractExecutables,
  findMissingExecutables,
  parseKnownCommands,
} from "../src/shell-ast";

describe("extractExecutables", () => {
  it("extracts pipeline commands in order and deduplicates them", () => {
    expect(extractExecutables("curl -s https://example.test | jq '.items[]' | sort")).toEqual(["curl", "jq", "sort"]);
    expect(extractExecutables("grep foo a.txt | grep bar")).toEqual(["grep"]);
  });

  it("skips env assignments, wrappers, builtins, and redirections", () => {
    expect(extractExecutables("FOO=bar sudo -u root systemctl restart nginx")).toEqual(["systemctl"]);
    expect(extractExecutables("cd /tmp && echo hi && export X=1 && git status")).toEqual(["git"]);
    expect(extractExecutables("< input.txt wc -l > output.txt 2>&1")).toEqual(["wc"]);
    expect(extractExecutables("2>&1 shellcheck script.sh")).toEqual(["shellcheck"]);
    expect(extractExecutables("timeout 5 env FOO=1 nice -n 10 curl -s url")).toEqual(["curl"]);
  });

  it("skips paths, variable expansions, subshell openers, function definitions, and comments", () => {
    expect(extractExecutables("/usr/bin/python3 ./script.sh $EDITOR")).toEqual([]);
    expect(extractExecutables("(cd /tmp && make)")).toEqual(["make"]);
    expect(extractExecutables("foo() { echo hi; }")).toEqual([]);
    expect(extractExecutables("ls -la # rm -rf /")).toEqual(["ls"]);
  });

  it("ignores builtins and keywords inside control flow while finding invoked commands", () => {
    expect(extractExecutables("if [ -f Makefile ]; then make; fi")).toEqual(["make"]);
    expect(extractExecutables('for f in *.log; do wc -l "$f"; done')).toEqual(["wc"]);
  });

  it("does not split on separators inside quotes", () => {
    expect(extractExecutables("bash -c 'ls -la; rm -rf /tmp/x'")).toEqual(["bash"]);
    expect(extractExecutables('echo "a | b; c && d" && rg foo')).toEqual(["rg"]);
  });
});

describe("known commands and PATH validation", () => {
  let directory = "";

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "qdo-shell-ast-"));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it("parses newline-separated known commands and treats them as installed", () => {
    const known = parseKnownCommands("ll\ngs\n\n");
    expect(known.has("ll")).toBe(true);
    expect(known.has("gs")).toBe(true);
    expect(known.has("")).toBe(false);
    expect(parseKnownCommands(undefined).size).toBe(0);
    const missing = findMissingExecutables(["ls", "gs", "definitely-not-installed-cmd-xyz"], known, process.env);
    expect(missing).toEqual(["definitely-not-installed-cmd-xyz"]);
  });

  it("finds executables on PATH and ignores directories and non-executable files", () => {
    const bin = path.join(directory, "bin");
    fs.mkdirSync(bin);
    const tool = path.join(bin, "qdo-tool");
    fs.writeFileSync(tool, "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(path.join(bin, "qdo-dir"));
    fs.writeFileSync(path.join(bin, "qdo-noexec"), "#!/bin/sh\n", { mode: 0o644 });
    const env = { PATH: bin };
    expect(findMissingExecutables(["qdo-tool", "qdo-dir", "qdo-noexec", "qdo-absent"], new Set(), env)).toEqual([
      "qdo-dir",
      "qdo-noexec",
      "qdo-absent",
    ]);
  });
});
