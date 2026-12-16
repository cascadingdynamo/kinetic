/**
 * The go-between for `kinetic mcp` on Windows, where Electron closes its own standard input and
 * writes a line end to standard output before anything else. The client starts Kinetic's own
 * program in Electron's Node mode with this script (`kinetic mcp --config` prints how); it starts
 * Kinetic with the arguments after it and passes the bytes both ways. It holds no rules.
 */
"use strict";
const { spawn } = require("node:child_process");
const { Transform } = require("node:stream");

const CRASH = 70;
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const app = spawn(process.execPath, process.argv.slice(2), {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
  env,
});

/** Drops line ends until the first other byte, then passes everything on as it is. */
let started = false;
const dropBlankStart = new Transform({
  transform(chunk, _encoding, done) {
    let i = 0;
    while (!started && i < chunk.length && (chunk[i] === 13 || chunk[i] === 10)) i++;
    started ||= i < chunk.length;
    done(null, chunk.subarray(i));
  },
});

process.stdin.pipe(app.stdin);
app.stdout.pipe(dropBlankStart).pipe(process.stdout);
// the client is gone: closing Kinetic's input ends it, and its end ends this
const end = () => app.stdin.end();
process.stdin.on("error", end);
process.stdout.on("error", () => {
  end();
  // nobody reads it now, but Kinetic must get rid of it to end
  app.stdout.unpipe(dropBlankStart).resume();
});
// Kinetic is gone: "close" below
app.stdin.on("error", () => {});
app.on("error", (e) => {
  process.stderr.write(`kinetic: could not start: ${e.message}\n`);
  process.exit(CRASH);
});
// once everything it wrote has been passed on
app.on("close", (code) => {
  process.stdout.write("", () => process.exit(code ?? CRASH));
});
