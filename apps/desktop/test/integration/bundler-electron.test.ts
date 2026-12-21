/**
 * The built bundler process in Electron's Node mode, as the app starts it. Electron's `fs` opens
 * `.asar` archives as folders and plain Node's doesn't, so only here can a path into one get past
 * the project boundary (ADR 0019). Opens no window: Electron runs as Node only.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as bundle } from "esbuild";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { BuildOutcome } from "../../src/main/bundler/types.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const electron = createRequire(import.meta.url)("electron") as unknown as string;
const desktop = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const worker = join(desktop, "dist/bundler-worker.cjs");
const base = realTempDir("kinetic-bundler-electron-");
const host = join(base, "host.cjs");
const root = join(base, "proj");
const write = (file: string, data: string | Buffer) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};

/** An archive whose files lie beside it, in `<name>.unpacked`: here a link to a folder outside. */
function archive(at: string, files: Record<string, string>) {
  const entries = Object.entries(files).map(([name, text]) => [
    name,
    { size: Buffer.byteLength(text), unpacked: true },
  ]);
  const header = JSON.stringify({ files: Object.fromEntries(entries) });
  const length = Buffer.byteLength(header);
  const padded = (length + 3) & ~3;
  const data = Buffer.alloc(16 + padded);
  for (const [i, n] of [4, 8 + padded, 4 + padded, length].entries()) data.writeUInt32LE(n, i * 4);
  data.write(header, 16);
  write(at, data);
  for (const [name, text] of Object.entries(files)) write(join(base, "outside", name), text);
  symlinkSync(join(base, "outside"), `${at}.unpacked`, "junction");
}

beforeAll(async () => {
  const file = join(desktop, "src/main/bundler/esbuild-wasm-guarded.ts");
  await bundle({
    entryPoints: [file],
    bundle: true,
    platform: "node",
    format: "cjs",
    define: { "import.meta.url": JSON.stringify(pathToFileURL(file).href) }, // finds esbuild.wasm
    logLevel: "error",
    outfile: host,
  });
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** A build by the process of `workerFile`. Its host runs in Electron's Node mode too, as in the app:
    the two exchange V8's own format, which the Node that runs the tests may not read. */
function inElectron(
  workerFile: string,
  entry: string,
  { before = "", dir = root } = {},
): BuildOutcome {
  const code = `${before}
    const { guardedWasmBundler } = require(${JSON.stringify(host)});
    guardedWasmBundler(${JSON.stringify(workerFile)})
      .build(${JSON.stringify({ root: dir, projectDir: dir, entry })})
      .then((v) => process.stdout.write(JSON.stringify(v)), (e) => { console.error(e); process.exit(1); });`;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const r = spawnSync(electron, ["-e", code], { env, encoding: "utf8" });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout) as BuildOutcome;
}
const build = (entry: string, dir = root) => {
  const out = inElectron(worker, entry, { dir });
  const [code = "", map = ""] = (out.code ?? "").split("base64,");
  const asar = [...new Set(out.asar.map(([, item]) => item))];
  return { errors: out.errors, asar, code, map: Buffer.from(map, "base64").toString() };
};

it("takes nothing from outside through an archive's unpacked files", () => {
  archive(join(root, "x.asar"), {
    "tsconfig.json": '{"compilerOptions":{"jsx":"react","jsxFactory":"OUTSIDE_SETTINGS"}}',
  });
  write(join(root, "tsconfig.json"), '{"extends":"./x.asar/tsconfig.json"}');
  write(join(root, "components", "j.jsx"), "console.log(<a/>);");
  const pkg = join(root, "node_modules", "pkg");
  archive(join(pkg, "y.asar"), {
    "m.map":
      '{"version":3,"sources":["o.js"],"sourcesContent":["OUTSIDE_MAP"],"names":[],"mappings":"AAAA"}',
  });
  write(join(pkg, "index.js"), "console.log(1);\n//# sourceMappingURL=y.asar/m.map\n");

  const { asar, code, map } = build('import "./components/j.jsx"; import "pkg";');
  expect(code).toContain("console.log(1)");
  expect(code).not.toContain("OUTSIDE_SETTINGS");
  expect(map).toContain("pkg/index.js");
  expect(map).not.toContain("OUTSIDE_MAP");
  expect(asar.sort()).toEqual(["node_modules/pkg/y.asar", "x.asar"]);
});

it("refuses a folder and a file named .asar, and names each", () => {
  write(join(root, "lib.asar", "one.js"), 'export const one = "IN_FOLDER";');
  write(join(root, "note.asar"), "PLAIN_FILE");
  const { errors, code, asar } = build(
    'import { one } from "./lib.asar/one.js"; import note from "./note.asar" with { type: "text" }; console.log(one, note);',
  );
  expect(code).toBe("");
  expect(errors.map((e) => e.text)).toEqual([
    'Could not resolve "./lib.asar/one.js"',
    'Could not resolve "./note.asar"',
  ]);
  expect(asar).toEqual(expect.arrayContaining(["lib.asar", "note.asar"]));
});

it("builds a project in a real folder named so, whose files are plain ones", () => {
  const inside = join(base, "real.asar", "proj");
  write(join(inside, "one.js"), 'console.log("IN_FOLDER");');
  const { errors, code } = build('import "./one.js";', inside);
  expect(errors).toEqual([]);
  expect(code).toContain("IN_FOLDER");
});

it("also turns archives off in the process, should a path ever get past that refusal", () => {
  const code = `process.send = () => true;
    require(${JSON.stringify(worker)});
    process.stdout.write(String(process.noAsar), () => process.exit(0));`;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  expect(spawnSync(electron, ["-e", code], { env, encoding: "utf8" }).stdout).toBe("true");
});

it("starts the process without Node's own variables: Electron's fork gave it NODE_V8_COVERAGE back", () => {
  const standIn = join(base, "stand-in.cjs");
  write(
    standIn,
    `process.once("message", () => process.on("message", ({ id }) => {
  const code = Object.keys(process.env).filter((k) => /^NODE_/i.test(k)).join();
  process.send({ id, outcome: { code, inputs: [], errors: [], reads: [], refused: [], asar: [] }, last: false });
}));
process.on("disconnect", () => process.exit(0));`,
  );
  const names = ["NODE_V8_COVERAGE", "NODE_COMPILE_CACHE", "NODE_OPTIONS"];
  const set = names.map((n) => `process.env.${n} = ${JSON.stringify(join(base, n))};`).join("");
  expect(inElectron(standIn, "", { before: set }).code).toBe("");
});

it("would not start with a flag Electron's V8 doesn't know, so the builds above prove it takes ours", () => {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const run = (flag: string) => spawnSync(electron, [flag, "-e", "0"], { env }).status;
  expect(run("--wasm-tiering-budget=1000000000")).toBe(0);
  expect(run("--wasm-tiering-budgets=1000000000")).not.toBe(0);
});
