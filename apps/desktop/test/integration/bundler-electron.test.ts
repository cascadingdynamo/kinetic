/**
 * The built bundler process in Electron's Node mode, as the app starts it. Electron's `fs` opens
 * `.asar` archives as folders and plain Node's doesn't, so only here can a path into one get past
 * the project boundary (ADR 0019). Opens no window: Electron runs as Node only.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { guardedWasmBundler } from "../../src/main/bundler/esbuild-wasm-guarded.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const electron = createRequire(import.meta.url)("electron") as unknown as string;
const worker = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist/bundler-worker.cjs");
const base = realTempDir("kinetic-bundler-electron-");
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

const node = process.execPath;
beforeAll(() => {
  process.execPath = electron; // the bundler starts this executable, as Node
});
afterAll(() => {
  process.execPath = node;
  rmSync(base, { recursive: true, force: true });
});

const bundler = guardedWasmBundler(worker);
const build = async (entry: string) => {
  const out = await bundler.build({ root, projectDir: root, entry });
  const [code = "", map = ""] = (out.code ?? "").split("base64,");
  return { errors: out.errors, code, map: Buffer.from(map, "base64").toString() };
};

it("takes nothing from outside through an archive's unpacked files", async () => {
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

  const { code, map } = await build('import "./components/j.jsx"; import "pkg";');
  expect(code).toContain("console.log(1)");
  expect(code).not.toContain("OUTSIDE_SETTINGS");
  expect(map).toContain("pkg/index.js");
  expect(map).not.toContain("OUTSIDE_MAP");
});

it("reads a folder and a file named .asar as a plain folder and a plain file", async () => {
  write(join(root, "lib.asar", "one.js"), 'export const one = "IN_FOLDER";');
  write(join(root, "note.asar"), "PLAIN_FILE");
  const { errors, code } = await build(
    'import { one } from "./lib.asar/one.js"; import note from "./note.asar" with { type: "text" }; console.log(one, note);',
  );
  expect(errors).toEqual([]);
  expect(code).toContain("IN_FOLDER");
  expect(code).toContain("PLAIN_FILE");
});

it("would not start with a flag Electron's V8 doesn't know, so the builds above prove it takes ours", () => {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const run = (flag: string) => spawnSync(electron, [flag, "-e", "0"], { env }).status;
  expect(run("--wasm-tiering-budget=1000000000")).toBe(0);
  expect(run("--wasm-tiering-budgets=1000000000")).not.toBe(0);
});
