/**
 * Main's checks of project paths in Electron's Node mode. Electron's `node:fs` reads a path through
 * a name ending in .asar as one into an archive and plain Node's doesn't, so only here can the
 * refusals be told from what the disk alone would do. Opens no window: Electron runs as Node only.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, it } from "vitest";
import { realTempDir } from "../helpers/real-temp-dir.js";

const electron = createRequire(import.meta.url)("electron") as unknown as string;
const main = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "main");
const base = realTempDir("kinetic-asar-electron-");
const root = join(base, "project");
const outside = join(base, "outside");
const script = join(base, "main.cjs");
const write = (file: string, data: string | Buffer) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};

/** An archive whose files lie beside it, in `<name>.unpacked`: here a link to a folder outside. */
function archive(at: string, names: string[]) {
  const files = Object.fromEntries(
    names.map((name) => [name, { size: readFileSync(join(outside, name)).length, unpacked: true }]),
  );
  const header = JSON.stringify({ files });
  const length = Buffer.byteLength(header);
  const padded = (length + 3) & ~3;
  const data = Buffer.alloc(16 + padded);
  for (const [i, n] of [4, 8 + padded, 4 + padded, length].entries()) data.writeUInt32LE(n, i * 4);
  data.write(header, 16);
  write(at, data);
  symlinkSync(outside, `${at}.unpacked`, "junction");
}

/** What `body` returns in Electron's Node mode, with main's modules as `m` and Electron's `fs`. */
function inElectron<T>(body: string): T {
  const code = `const m = require(${JSON.stringify(script)}), fs = require("node:fs");
    const root = ${JSON.stringify(root)};
    (async () => { ${body} })().then((v) => process.stdout.write(JSON.stringify(v)), (e) => { console.error(e); process.exit(1); });`;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const r = spawnSync(electron, ["-e", code], { env, encoding: "utf8" });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout) as T;
}

beforeAll(async () => {
  // Node mode has no `electron` module, and the temp folder no packages
  const noElectron = join(base, "no-electron.js");
  write(noElectron, "export const app = undefined;");
  const modules = ["project-folder", "load-payload", "code-files", "output-guard"];
  await build({
    stdin: {
      contents: modules.map((f) => `export * from "./${f}.ts";`).join("\n"),
      resolveDir: main,
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    alias: { electron: noElectron },
    external: ["esbuild"], // loaded only by a real component build, which no case here makes
    logLevel: "error",
    outfile: script,
  });
  for (const name of ["a.png", "a.ts", "out.png"]) write(join(outside, name), "OUTSIDE");
  archive(join(root, "media", "x.asar"), ["a.png", "out.png"]);
  archive(join(root, "components", "x.asar"), ["a.ts"]);
  symlinkSync(outside, join(root, "media", "link"), "junction");
  write(join(root, "real.asar", "a.png"), "INSIDE");
  write(join(root, "ok.png"), "INSIDE");
  const paths = {
    archive: "media/x.asar/a.png",
    link: "media/link/a.png",
    folder: "real.asar/a.png",
    plain: "ok.png",
  };
  const assets = Object.entries(paths).map(([id, path]) => ({ id, type: "image", path }));
  write(join(root, "project.json"), JSON.stringify({ schemaVersion: 1, assets }));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

it("Electron does read such a path as an archive, so the refusals below prove something", () => {
  expect(inElectron('return fs.readFileSync(root + "/media/x.asar/a.png", "utf8");')).toBe(
    "OUTSIDE",
  );
});

it("uses no asset through such a name, nor through an ordinary link outside", () => {
  const { used, problems } = inElectron<{ used: [string, string][]; problems: string[] }>(`
    const bundle = async () => ({ code: "", files: [], problems: [] });
    const loaded = await m.loadProjectFolder(root, { bundle });
    const { assets } = await m.buildLoadPayload(loaded);
    return {
      used: assets.map((a) => [a.id, Buffer.from(a.bytes).toString()]),
      problems: loaded.problems.map((p) => p.message),
    };`);
  expect(used).toEqual([["plain", "INSIDE"]]);
  expect(problems).toEqual([
    expect.stringContaining('Rename "media/x.asar"'),
    expect.stringContaining("must stay inside the project folder"),
    expect.stringContaining('Rename "real.asar"'),
  ]);
});

it("lists the name but nothing in it, and reads no code through it", () => {
  expect(
    inElectron(`return [
      await m.listCodeFiles(root),
      (await m.readCodeFile(root, "components/x.asar/a.ts")).refusal?.code,
    ];`),
  ).toEqual([["components/x.asar"], "code.asarName"]);
});

it("allows no output through such a name", () => {
  expect(
    inElectron(
      'return await m.whyNotWrite(root + "/media/x.asar/out.png", { dir: root, json: null });',
    ),
  ).toContain('Rename "media/x.asar"');
  expect(readFileSync(join(outside, "out.png"), "utf8")).toBe("OUTSIDE");
});
