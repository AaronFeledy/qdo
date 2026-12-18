#!/usr/bin/env node
import { runCli } from "./cli";

runCli(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    // no-excuse-ok: catch - top-level CLI boundary
    if (error instanceof Error) process.stderr.write(`error: ${error.message}\n`);
    else process.stderr.write(`error: ${String(error)}\n`);
    process.exitCode = 1;
  });
