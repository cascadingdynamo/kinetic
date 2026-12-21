/**
 * The bundler's process (esbuild-wasm-guarded.ts): esbuild-wasm whose Go runtime reaches the disk only
 * through the project boundary. Main sends the project folder and esbuild.wasm's bytes once, then
 * builds; the process ends with main (when the channel to it closes, or main is gone).
 */
import { Worker } from "node:worker_threads";
import type { BuildFailure, Message } from "esbuild-wasm";
import { projectFs } from "../project-boundary.js";
import { componentsPlugin, PLUGIN_NAME, type Refusal } from "./components-plugin.js";
import type { FromWorker } from "./esbuild-wasm-guarded.js";
import type { BuildMessage, BuildOutcome, ComponentBuild } from "./types.js";

interface Init {
  root: string;
  platform: NodeJS.Platform;
  wasm: Uint8Array<ArrayBuffer>;
}

// The boundary refuses names ending in .asar (way-out.ts); this is the second layer. Electron's fs opens
// an .asar archive as a folder, and the files beside it in `.asar.unpacked` through any link: not the
// path the boundary checked. Off, every path means what it says. Electron asks at
// each call, so the functions imported above follow it too; this file is already out of the app's archive.
process.noAsar = true;
const send = process.send?.bind(process);
if (!send) throw new Error("the bundler runs in a process main started");
process.on("disconnect", () => process.exit(0));
// a build that hangs never hears that: a thread of its own looks whether main is still there. A process
// whose parent ended gets another one, except on Windows, where the id itself is asked about.
new Worker(
  `const main = ${process.ppid};
const gone = () => {
  if (process.platform !== "win32") return process.ppid !== main;
  try { return !process.kill(main, 0); } catch { return true; }
};
setInterval(() => gone() && process.kill(process.pid, "SIGKILL"), 1000);`,
  { eval: true },
);
// Go's runtime may call process.chdir; a worker thread refused it, so a process does too
process.chdir = () => {
  throw Object.assign(new Error("not implemented"), { code: "ENOSYS" });
};

const wire = (m: Message): BuildMessage => {
  const own = m.pluginName === PLUGIN_NAME ? (m.detail as { kinetic?: Refusal } | null) : null;
  const l = m.location;
  return {
    text: m.text,
    pluginName: m.pluginName,
    location: l && { file: l.file, line: l.line, column: l.column, lineText: l.lineText },
    ...(own?.kinetic && { kinetic: own.kinetic }),
  };
};

async function start({ root, platform, wasm }: Init) {
  const refused: string[] = [];
  const asar: BuildOutcome["asar"] = [];
  const unsure: BuildOutcome["unsure"] = [];
  const touched: string[] = [];
  let tracing = 0;
  const fs = projectFs(root, {
    platform,
    refused: (p) => refused.push(p),
    asar: (p, item) => asar.push([p, item]),
    unsure: (p, why) => unsure.push([p, why]),
    touched: (p) => tracing > 0 && touched.push(p),
  });
  const g = globalThis as { fs?: unknown; self?: unknown };
  g.fs = fs;
  g.self ??= globalThis; // browser.js looks for it
  const esbuild = await import("esbuild-wasm/lib/browser.js");
  await esbuild.initialize({ wasmModule: await WebAssembly.compile(wasm), worker: false });
  let active = 0;

  return async (request: ComponentBuild): Promise<BuildOutcome> => {
    if (active++ === 0) {
      fs.resetLinks();
      refused.length = asar.length = unsure.length = touched.length = 0;
    }
    if (request.trace) tracing++;
    const from = {
      refused: refused.length,
      asar: asar.length,
      unsure: unsure.length,
      touched: touched.length,
    };
    const reads: BuildOutcome["reads"] = [];
    const { projectDir, entry, openingMaxBytes } = request;
    try {
      const outcome = {
        code: null as string | null,
        inputs: [] as string[],
        errors: [] as BuildMessage[],
      };
      try {
        const result = await esbuild.build({
          stdin: { contents: entry, resolveDir: projectDir, sourcefile: "<stdin>", loader: "js" },
          absWorkingDir: projectDir,
          platform: "browser",
          format: "esm",
          bundle: true,
          sourcemap: "inline",
          write: false,
          metafile: true,
          logLevel: "silent",
          plugins: [
            componentsPlugin({
              root,
              projectDir,
              platform,
              ...(openingMaxBytes !== undefined && {
                opening: { maxBytes: openingMaxBytes, reads },
              }),
            }),
          ],
        });
        outcome.code = result.outputFiles?.[0]?.text ?? null;
        outcome.inputs = Object.keys(result.metafile.inputs);
      } catch (e) {
        const errors = (e as Partial<BuildFailure>).errors;
        if (!errors) throw e;
        outcome.errors = errors.map(wire);
      }
      return {
        ...outcome,
        reads,
        refused: refused.slice(from.refused),
        asar: asar.slice(from.asar),
        unsure: unsure.slice(from.unsure),
        ...(request.trace && { touched: touched.slice(from.touched) }),
      };
    } finally {
      active--;
      if (request.trace) tracing--;
    }
  };
}

const reply = (m: FromWorker) => send(m, undefined, {}, () => m.last && process.exit(1));
let ready: ReturnType<typeof start> | undefined;
process.on("message", async (m: Init | { id: number; request: ComponentBuild }) => {
  if (!ready) {
    ready = start(m as Init);
    return;
  }
  const { id, request } = m as { id: number; request: ComponentBuild };
  try {
    const outcome = await (await ready)(request);
    // esbuild's Go runtime doesn't survive a panic: end, so the next build gets a new process
    reply({ id, outcome, last: outcome.errors.some((e) => e.text.startsWith("panic:")) });
  } catch (e) {
    // nor a thrown error (a stack overflow in its code, a failed start)
    reply({ id, failure: e instanceof Error ? e.message : String(e), last: true });
  }
});
