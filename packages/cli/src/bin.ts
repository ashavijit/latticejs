#!/usr/bin/env node
import { run } from "./cli.js"
import { ExitCode } from "./command.js"

/**
 * Sets `exitCode` rather than calling `process.exit`, so buffered stdout is flushed before
 * the process ends — `lattice graph -f json > file` truncates otherwise.
 *
 * Written without top-level await so the same source builds to both ESM and CJS.
 */
void run({ argv: process.argv.slice(2) })
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`)
    process.exitCode = ExitCode.Failure
  })
