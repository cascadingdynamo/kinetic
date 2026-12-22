/** The sound encoder's licence duty (scripts/package/aac-source.mjs), on small repositories made
    here. The real sources are fetched only when packages are built for a release or a dry run. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script
import * as defines from "../../apps/desktop/build-defines.mjs";
// @ts-expect-error plain .mjs script
import * as source from "../package/aac-source.mjs";
import { asar } from "./fake-app.js";

interface Source {
  folder: string;
  url: string;
  commit: string;
  tree: string;
  without: Record<string, string>;
}
interface Encoder {
  version: string;
  file: string;
  sha256: string;
  wasm: string;
  bridge: string;
  sources: Source[];
  emscripten: { version: string; commit: string; texts: Record<string, string> };
}
const { AAC_ENCODER, makeSource, checkSource, missingTexts, packagedProblems, sourceName } =
  source as {
    AAC_ENCODER: Encoder;
    makeSource: (
      dir: string,
      version: string,
      encoder?: Encoder,
      limits?: { seconds: number; pauses: number[] },
    ) => string;
    checkSource: (file: string, encoder?: Encoder) => void;
    missingTexts: (notices: string) => string[];
    packagedProblems: (asar: string, notices: string) => Promise<string[]>;
    sourceName: (version: string) => string;
  };
const { AAC_ADD_ON } = defines as { AAC_ADD_ON: { file: string; worker(): string } };

// The archive is made and checked on Linux only (a Mac can too). Windows has no executable bit for
// chmod to set, and its GNU tar reads "D:\..." as a remote host.
const windows = process.platform === "win32";
const root = join(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(join(root, file));
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const ADD_ON = "node_modules/@mediabunny/aac-encoder";

it("pins the installed version, byte for byte, with the FFmpeg its own words name", () => {
  const { version, file, sha256, bridge, wasm, sources, emscripten } = AAC_ENCODER;
  const lock = JSON.parse(read("package-lock.json").toString()).packages;
  expect(lock[ADD_ON].version).toBe(version);
  expect(lock["apps/desktop"].dependencies["@mediabunny/aac-encoder"]).toBe(version);
  expect(file).toBe(`dist/${AAC_ADD_ON.file}`);
  expect(sha(readFileSync(AAC_ADD_ON.worker()))).toBe(sha256);
  expect(sha(read(`${ADD_ON}/src/bridge.c`))).toBe(bridge);
  const words = read(`${ADD_ON}/README.md`).toString();
  expect(words).toContain(wasm);
  expect(words).toContain(sources.find((s) => s.folder === "ffmpeg")?.commit);
  expect(words).toContain(`Emscripten ${emscripten.version} (\`${emscripten.commit}\`)`);
});

it("pins the WebAssembly that the packaged file really runs", async () => {
  const worker = new Worker(
    `const { parentPort } = require("node:worker_threads");
     WebAssembly.instantiate = async (bytes) => {
       parentPort.postMessage({ wasm: Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength).toString("base64") });
       return new Promise(() => {});
     };
     require(${JSON.stringify(AAC_ADD_ON.worker())});`,
    { eval: true },
  );
  try {
    const data = { numberOfChannels: 2, sampleRate: 48_000, bitrate: 192_000 };
    worker.postMessage({ id: 0, command: { type: "init", data } });
    const { wasm } = await new Promise<{ wasm: string }>((done, no) => {
      worker.once("message", done);
      worker.once("error", no);
    });
    expect(sha(Buffer.from(wasm, "base64"))).toBe(AAC_ENCODER.wasm);
  } finally {
    await worker.terminate();
  }
});

it("has the notice and every licence text in THIRD_PARTY_NOTICES.md", () => {
  const notices = read("THIRD_PARTY_NOTICES.md").toString().replaceAll("\r\n", "\n");
  for (const file of ["LICENSE", "licenses/ffmpeg/COPYING.LGPLv2.1"])
    expect(notices, file).toContain(read(`${ADD_ON}/${file}`).toString().trimEnd());
  expect(notices).toContain(AAC_ENCODER.file);
  expect(notices).toContain(sourceName("<version>"));
  for (const { commit, folder } of AAC_ENCODER.sources)
    if (folder === "ffmpeg") expect(notices).toContain(commit);
  expect(notices).toContain(`Emscripten ${AAC_ENCODER.emscripten.version}`);
  // the npm package has no copy of these
  expect(missingTexts(notices)).toEqual([]);
  expect(missingTexts(notices.replaceAll("\n", "\r\n"))).toEqual([]);
  expect(missingTexts(notices.replace("Emscripten authors", "authors"))).toEqual(["LICENSE"]);
  expect(missingTexts("")).toEqual(["LICENSE", "system/lib/libc/musl/COPYRIGHT"]);
});

const dir = mkdtempSync(join(tmpdir(), "kinetic-aac-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const run = (cmd: string, args: string[], cwd = dir) =>
  execFileSync(cmd, args, { cwd, env, encoding: "utf8" }).trim();
const put = (path: string, body: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
};

it("refuses a packaged app without the text of Emscripten's licence", async () => {
  const [app, notices] = [join(dir, "app.asar"), join(dir, "notices.md")];
  writeFileSync(app, asar([]));
  const own = read("THIRD_PARTY_NOTICES.md").toString();
  put(notices, own);
  expect(await packagedProblems(app, notices)).toEqual([]);
  put(notices, own.replace("#### MIT (Emscripten)\n\n````text", "#### MIT (Emscripten)\n"));
  expect(await packagedProblems(app, notices)).toEqual([
    "THIRD_PARTY_NOTICES.md is not the repo's",
    "THIRD_PARTY_NOTICES.md has no text of Emscripten's LICENSE",
  ]);
});

/** A repository with the files that `fill` makes. */
function repository(name: string, fill: (at: string) => void) {
  const at = join(dir, name);
  mkdirSync(at);
  run("git", ["init", "-q"], at);
  fill(at);
  run("git", ["add", "-A"], at);
  const who = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
  run("git", [...who, "commit", "-q", "--no-verify", "-m", "x"], at);
  const hash = (what: string) => run("git", ["rev-parse", what], at);
  return { at, commit: hash("HEAD"), tree: hash("HEAD^{tree}"), hash };
}

let encoder: Encoder;
let good: string;
beforeAll(() => {
  if (windows) return;
  const ffmpeg = repository("ffmpeg-repo", (at) => {
    put(join(at, "configure"), "#!/bin/sh\n");
    chmodSync(join(at, "configure"), 0o755);
    // git sorts "lib.c" before the folder "lib"
    put(join(at, "lib/aac.c"), "int aac;\n");
    put(join(at, "lib.c"), "int lib;\n");
    symlinkSync("lib.c", join(at, "link.c"));
  });
  const addOn = "packages/aac-encoder";
  const mediabunny = repository("mediabunny-repo", (at) => {
    put(join(at, addOn, "package.json"), '{"version":"9.9.9"}');
    put(join(at, addOn, "src/bridge.c"), "int bridge;\n");
    put(join(at, addOn, "README.md"), `Built from ${ffmpeg.commit}: wasm-hash\n`);
    put(join(at, "docs/guide.md"), "guide");
    put(join(at, "docs/assets/song.mp3"), "song");
    put(join(at, "test/film.mp4"), "film");
  });
  const from = (folder: string, r: typeof ffmpeg, without = {}) => ({
    folder,
    url: `file://${r.at}`,
    commit: r.commit,
    tree: r.tree,
    without,
  });
  encoder = {
    ...AAC_ENCODER,
    version: "9.9.9",
    wasm: "wasm-hash",
    bridge: sha("int bridge;\n"),
    sources: [
      from("ffmpeg", ffmpeg),
      from("mediabunny", mediabunny, {
        test: mediabunny.hash("HEAD:test"),
        "docs/assets": mediabunny.hash("HEAD:docs/assets"),
      }),
    ],
  };
  good = makeSource(join(dir, "out"), "1.2.3", encoder);
});

it.skipIf(windows)("makes an archive of both sources and the build steps, without the rest", () => {
  expect(good).toBe(join(dir, "out", "Kinetic-1.2.3-aac-encoder-source.tar.gz"));
  const files = run("tar", ["-tzf", good])
    .split("\n")
    .filter((f) => !f.endsWith("/"))
    .map((f) => f.replace("aac-encoder-source/", ""))
    .sort();
  expect(files).toEqual([
    "README.md",
    "ffmpeg/configure",
    "ffmpeg/lib.c",
    "ffmpeg/lib/aac.c",
    "ffmpeg/link.c",
    "mediabunny/docs/guide.md",
    "mediabunny/packages/aac-encoder/README.md",
    "mediabunny/packages/aac-encoder/package.json",
    "mediabunny/packages/aac-encoder/src/bridge.c",
  ]);
  checkSource(good, encoder);
});

/** The good archive after `change`. */
function changed(change: (at: string) => void) {
  const work = mkdtempSync(join(dir, "changed-"));
  run("tar", ["-xzf", good, "-C", work]);
  change(join(work, "aac-encoder-source"));
  const file = `${work}.tar.gz`;
  run("tar", ["-czf", file, "-C", work, "aac-encoder-source"]);
  return file;
}
it.skipIf(windows).each<[string, string, (at: string) => void]>([
  ["a changed file", "ffmpeg is not", (at) => put(join(at, "ffmpeg/lib/aac.c"), "int bad;\n")],
  ["a missing file", "ffmpeg is not", (at) => rmSync(join(at, "ffmpeg/lib.c"))],
  ["a file too many", "mediabunny is not", (at) => put(join(at, "mediabunny/x"), "x")],
  ["another mode", "ffmpeg is not", (at) => chmodSync(join(at, "ffmpeg/configure"), 0o644)],
  [
    "no bridge.c",
    "mediabunny is not",
    (at) => rmSync(join(at, "mediabunny/packages/aac-encoder/src/bridge.c")),
  ],
  ["no FFmpeg", "it holds", (at) => rmSync(join(at, "ffmpeg"), { recursive: true })],
  ["no build steps", "it holds", (at) => rmSync(join(at, "README.md"))],
  ["other build steps", "README.md", (at) => put(join(at, "README.md"), "make")],
])("refuses an archive with %s", (_, why, change) => {
  expect(() => checkSource(changed(change), encoder)).toThrow(why);
});

it.skipIf(windows)(
  "refuses a missing archive, no archive, and the source of another version",
  () => {
    expect(() => checkSource(join(dir, "none.tar.gz"), encoder)).toThrow("no such file");
    put(join(dir, "page.tar.gz"), "<html>not found</html>");
    expect(() => checkSource(join(dir, "page.tar.gz"), encoder)).toThrow();
    expect(() => checkSource(good)).toThrow("is not the source");
    // pins that don't fit each other: a new version with half of them changed
    const old = { ...encoder, version: "9.9.8" };
    expect(() => makeSource(join(dir, "none"), "1.2.3", old)).toThrow("it is version 9.9.9");
    for (const [other, why] of [
      [{ bridge: sha("another") }, "bridge.c"],
      [{ wasm: "another" }, "does not name another"],
    ] as const)
      expect(() => checkSource(good, { ...encoder, ...other })).toThrow(why);
  },
);

const quick = { seconds: 30, pauses: [0] };
it.skipIf(windows)("makes nothing from a commit with other files, or one that isn't there", () => {
  const [ffmpeg, mediabunny] = encoder.sources as [Source, Source];
  for (const wrong of [{ tree: mediabunny.tree }, { commit: "a".repeat(40) }]) {
    const out = join(dir, "none");
    const sources = [{ ...ffmpeg, ...wrong }, mediabunny];
    expect(() => makeSource(out, "1.2.3", { ...encoder, sources }, quick)).toThrow();
    expect(() => readFileSync(join(out, sourceName("1.2.3")))).toThrow("ENOENT");
  }
});

it.skipIf(windows).each([
  ["never answers", true, 0.5, "no end after 0.5 s"],
  ["refuses the connection", false, 30, "unable to access"],
])(
  "gives up on a server that %s, after pauses, and says what to do",
  async (_, open, seconds, why) => {
    // the fetch blocks this process, so an open server here takes the connection and says nothing
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x.git`;
    const close = () => new Promise((done) => server.close(done));
    if (!open) await close();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const wait = vi.spyOn(Atomics, "wait");
    try {
      const sources = encoder.sources.map((s) => ({ ...s, url }));
      const limits = { seconds, pauses: [0.1, 0.2] };
      const make = () => makeSource(join(dir, "none"), "1.2.3", { ...encoder, sources }, limits);
      expect(make).toThrow(
        new RegExp(`from ${url}, tried 3 times: .*${why}[^]*Re-run[^]*docs/guide/packaging.md`),
      );
      expect(wait.mock.calls.map(([, , , ms]) => ms)).toEqual([100, 200]);
      expect(log.mock.calls.map(([line]) => /again in [\d.]+ s/.exec(line)?.[0])).toEqual([
        "again in 0.1 s",
        "again in 0.2 s",
      ]);
    } finally {
      log.mockRestore();
      wait.mockRestore();
      if (open) await close();
    }
  },
);
