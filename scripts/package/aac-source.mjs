// The licence duty of the sound encoder that every package carries (@mediabunny/aac-encoder,
// MPL-2.0, with FFmpeg's AAC encoder, LGPL-2.1-or-later): a release has the exact source beside it.
// Usage: node scripts/package/aac-source.mjs make <dir>
//          fetches both sources by commit into <dir>/Kinetic-<v>-aac-encoder-source.tar.gz (the
//          version of the staged app), then checks that file
//        node scripts/package/aac-source.mjs packaged <app.asar> <THIRD_PARTY_NOTICES.md>
//          checks the encoder and the notices of one packaged app
// release-evidence.mjs checks the draft's own copy again before it is published. Uses only Node,
// git and tar: the job that publishes installs nothing.
//
// What ties the source to the binary, link by link:
//   packaged file = AAC_ENCODER.sha256 = the installed pinned version's (unit test)
//   the WebAssembly in that file = AAC_ENCODER.wasm (unit test)
//   Mediabunny's source at that version says that this WebAssembly was built from its bridge.c and
//   from FFmpeg at the commit in `sources`, and how (checked in the archive)
//   both source trees are complete and unchanged: git's own hash of the commit's files (likewise)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../is-main.mjs";
import { asarBytes } from "./asar.mjs";

const repo = resolve(fileURLToPath(import.meta.url), "../../..");

/** A new version of the add-on needs every value here anew; the unit test fails until they fit. */
export const AAC_ENCODER = {
  version: "1.66.8",
  /** In app.asar, and its SHA-256. */
  file: "dist/mediabunny-aac-encoder.worker.js",
  sha256: "d4e60010ff12b0ebc1c06e6866b1183542b36498396e6a1a1f94d992b5c0d968",
  /** SHA-256 of the WebAssembly inside it. */
  wasm: "023cd419e4cf6d95ca3342f0d5b5e0ee3678bef3c393bc1bf7a8fa94f2a33b0f",
  bridge: "fcc0fddf1cb32c384d7807f18902c8d5f2dd5fd2708fa212c27e7688edab23ed",
  /** `tree`: git's hash of all files of the commit. `without`: folders left out, with theirs:
      Mediabunny's tests (code and media), development pages and website media. No build uses them. */
  sources: [
    {
      folder: "ffmpeg",
      url: "https://github.com/FFmpeg/FFmpeg.git",
      commit: "60a2818f76dcd1fee3155b1791304af104a0fc1b",
      tree: "ebd9c9837715adf94112572e7b1b44a363984068",
      without: {},
    },
    {
      folder: "mediabunny",
      url: "https://github.com/Vanilagy/mediabunny.git",
      commit: "4a470008c6ec73c0ae614d7446e84374f78770ac",
      tree: "e2e2c1c5d85560496e62011aa83b3fa703520643",
      without: {
        dev: "673df3501d92e222177855e159b781dc2409ee15",
        "docs/assets": "92b48934f5e6e3e83852b3b5e404d792742a06de",
        "docs/public": "c61fb7bc8f4db931861cd05236c37a3e1a7d3b8c",
        test: "e37dc56135e54f5c853530500a6e728cb70db5d2",
      },
    },
  ],
  /** What compiled it, by the add-on's README.md. Parts of its runtime and of its C library, musl,
      are in the file. `texts`: their licences in https://github.com/emscripten-core/emscripten at
      that commit, and the SHA-256 of each. The npm package has no copy of them. */
  emscripten: {
    version: "4.0.21",
    commit: "d6f42310010ddec0753a69bab01a4b33aae255b7",
    texts: {
      LICENSE: "620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86",
      "system/lib/libc/musl/COPYRIGHT":
        "f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af",
    },
  },
};

/** For one fetch, in seconds: its longest time, and the pause before each new try. Two sources that
    never answer take 21 minutes of the package job's 45. */
const FETCH = { seconds: 180, pauses: [20, 60] };

/** The archive's name in a release of `version`, and its one folder. */
export const sourceName = (version) => `Kinetic-${version}-aac-encoder-source.tar.gz`;
const ROOT = "aac-encoder-source";

const readme = ({ version, file, sources }) => `# The source of Kinetic's sound encoder

Kinetic's packages contain \`${file}\` in \`resources/app.asar\`. It is the worker file of the npm
package @mediabunny/aac-encoder ${version}, unchanged. This archive has the source it was built from:

${sources.map((s) => `- \`${s.folder}/\`: ${s.url} at commit ${s.commit}${Object.keys(s.without).length ? `, without ${Object.keys(s.without).join(", ")} (its tests with their code and media, development pages and the media of its website; the build uses none of them)` : ", complete"}`).join("\n")}

FFmpeg is under the LGPL 2.1 or later (\`ffmpeg/COPYING.LGPLv2.1\`), Mediabunny under the MPL 2.0
(\`mediabunny/LICENSE\`). Kinetic's THIRD_PARTY_NOTICES.md has both.

## Build it

1. Install Emscripten and compile FFmpeg and \`mediabunny/packages/aac-encoder/src/bridge.c\` by the
   commands under "Building and development" in \`mediabunny/packages/aac-encoder/README.md\`, with
   FFMPEG_PATH set to \`ffmpeg\` here. "Provenance" there names the Emscripten version.
2. In \`mediabunny\`, run \`npm ci\` and \`npm run build\`. The result is
   \`packages/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js\`.

## Use your own in Kinetic

Unpack \`resources/app.asar\` with \`npx @electron/asar extract\`, replace \`${file}\` and pack the
folder again with \`npx @electron/asar pack\`. On a Mac, sign the app again after that:
\`codesign --force --deep --sign - Kinetic.app\`. Or build Kinetic from its source with your file.
`;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const gitHash = (type, data) =>
  createHash("sha1").update(`${type} ${data.length}\0`).update(data).digest();

/** Git's hash of the files in `dir`, counting the folders in `without` as if they were there. */
export function treeHash(dir, without = {}, at = "") {
  const entries = readdirSync(dir, { withFileTypes: true }).map((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return ["40000", e.name, treeHash(path, without, `${at}${e.name}/`)];
    if (e.isSymbolicLink())
      return ["120000", e.name, gitHash("blob", Buffer.from(readlinkSync(path)))];
    const mode = statSync(path).mode & 0o100 ? "100755" : "100644";
    return [mode, e.name, gitHash("blob", readFileSync(path))];
  });
  for (const [path, hash] of Object.entries(without)) {
    const name = path.slice(at.length);
    if (path.startsWith(at) && !name.includes("/"))
      entries.push(["40000", name, Buffer.from(hash, "hex")]);
  }
  // git sorts by bytes, a folder as if its name ended in "/"
  const key = ([mode, name]) => Buffer.from(mode === "40000" ? `${name}/` : name);
  entries.sort((a, b) => Buffer.compare(key(a), key(b)));
  const data = entries.flatMap(([mode, name, hash]) => [Buffer.from(`${mode} ${name}\0`), hash]);
  const tree = gitHash("tree", Buffer.concat(data));
  return at ? tree : tree.toString("hex");
}

/** Runs git or tar without the caller's git settings, or a hook's GIT_DIR. */
function run(cmd, args, timeout) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
  // no "._" files from a Mac's tar
  env.COPYFILE_DISABLE = "1";
  return execFileSync(cmd, args, {
    env,
    timeout,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function inTemp(work) {
  const tmp = mkdtempSync(join(tmpdir(), "kinetic-aac-source-"));
  try {
    return work(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Throws unless the archive `file` is the source that the packaged encoder was built from. */
export function checkSource(file, encoder = AAC_ENCODER) {
  const refuse = (why) => {
    throw new Error(`${file} is not the source of the packaged sound encoder: ${why}`);
  };
  if (!existsSync(file)) refuse("there is no such file");
  inTemp((tmp) => {
    run("tar", ["-xzf", resolve(file), "-C", tmp]);
    const root = join(tmp, ROOT);
    const want = ["README.md", ...encoder.sources.map((s) => s.folder)].sort().join(", ");
    const found = existsSync(root) ? readdirSync(root).sort().join(", ") : "nothing";
    if (readdirSync(tmp).length !== 1 || found !== want) refuse(`it holds ${found}, not ${want}`);
    if (readFileSync(join(root, "README.md"), "utf8") !== readme(encoder))
      refuse("README.md, the build steps, is another");
    for (const { folder, commit, tree, without } of encoder.sources)
      if (treeHash(join(root, folder), without) !== tree)
        refuse(`${folder} is not complete and unchanged from commit ${commit}`);
    // so far the pins fit the archive; that they fit each other, the add-on's own words say
    const addOn = join(root, "mediabunny/packages/aac-encoder");
    const { version } = JSON.parse(readFileSync(join(addOn, "package.json"), "utf8"));
    if (version !== encoder.version) refuse(`it is version ${version}, not ${encoder.version}`);
    if (sha256(readFileSync(join(addOn, "src/bridge.c"))) !== encoder.bridge)
      refuse("bridge.c is not the published version's");
    const steps = readFileSync(join(addOn, "README.md"), "utf8");
    const ffmpeg = encoder.sources.find((s) => s.folder === "ffmpeg").commit;
    for (const fact of [ffmpeg, encoder.wasm])
      if (!steps.includes(fact)) refuse(`the add-on's README.md does not name ${fact}`);
  });
}

/** Fetches `commit` from `url` into the repository `into`. */
function fetchCommit(into, url, commit, { seconds, pauses }) {
  for (let tried = 1; ; tried++) {
    try {
      run("git", ["-C", into, "fetch", "-q", "--depth", "1", url, commit], seconds * 1000);
      return;
    } catch (e) {
      const why =
        e.code === "ETIMEDOUT" ? `no end after ${seconds} s` : (e.stderr || e.message).trim();
      const pause = pauses[tried - 1];
      if (pause === undefined)
        throw new Error(
          `could not fetch ${commit} from ${url}, tried ${tried} times: ${why}\n` +
            "Nothing is released without this source. Re-run the failed job later. If the repository " +
            'is gone, see "The sound encoder\'s source" in docs/guide/packaging.md.',
        );
      console.error(`fetching from ${url} failed, trying again in ${pause} s: ${why}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause * 1000);
    }
  }
}

/** Fetches the sources by commit and writes the checked archive for `version` into `dir`. */
export function makeSource(dir, version, encoder = AAC_ENCODER, limits = FETCH) {
  const out = join(resolve(dir), sourceName(version));
  inTemp((tmp) => {
    const root = join(tmp, ROOT);
    mkdirSync(root);
    for (const { folder, url, commit, tree, without } of encoder.sources) {
      const git = (...args) => run("git", ["-C", join(root, folder), ...args]);
      run("git", ["init", "-q", join(root, folder)]);
      fetchCommit(join(root, folder), url, commit, limits);
      const got = git("rev-parse", `${commit}^{tree}`).trim();
      if (got !== tree) throw new Error(`${url} at ${commit} has the files ${got}, not ${tree}`);
      git("checkout", "-q", commit);
      for (const path of [".git", ...Object.keys(without)])
        rmSync(join(root, folder, path), { recursive: true });
    }
    writeFileSync(join(root, "README.md"), readme(encoder));
    run("tar", ["-czf", join(tmp, "source.tar.gz"), "-C", tmp, ROOT]);
    checkSource(join(tmp, "source.tar.gz"), encoder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(out, readFileSync(join(tmp, "source.tar.gz")));
  });
  return out;
}

/** The licence texts of Emscripten that `notices` doesn't have, whole and unchanged, in a block. */
export function missingTexts(notices) {
  const blocks = notices.replaceAll("\r\n", "\n").matchAll(/^````text\n(.*?)^````$/gms);
  const found = new Set(Array.from(blocks, ([, text]) => sha256(text)));
  return Object.entries(AAC_ENCODER.emscripten.texts)
    .filter(([, hash]) => !found.has(hash))
    .map(([path]) => path);
}

/** What is wrong with the encoder and the notices in one packaged app. */
export async function packagedProblems(asar, notices) {
  const { file, sha256: want, version } = AAC_ENCODER;
  const problems = [];
  const bytes = await asarBytes(asar, file);
  if (!bytes) problems.push(`app.asar has no ${file}`);
  else if (sha256(bytes) !== want)
    problems.push(`${file} is not the one of @mediabunny/aac-encoder ${version}`);
  // the unit tests keep the encoder's notice and the licence texts of its npm package in the repo's
  const own = readFileSync(join(repo, "THIRD_PARTY_NOTICES.md"));
  const packaged = existsSync(notices) ? readFileSync(notices) : Buffer.alloc(0);
  if (!own.equals(packaged)) problems.push("THIRD_PARTY_NOTICES.md is not the repo's");
  for (const path of missingTexts(packaged.toString()))
    problems.push(`THIRD_PARTY_NOTICES.md has no text of Emscripten's ${path}`);
  return problems;
}

if (isMain(import.meta.url)) {
  const [step, a, b] = process.argv.slice(2);
  try {
    if (step === "make" && a) {
      const staged = join(repo, "apps/desktop/release/app/package.json");
      const out = makeSource(a, JSON.parse(readFileSync(staged, "utf8")).version);
      console.log(`ok: ${out}, ${(statSync(out).size / 1024 / 1024).toFixed(1)} MB`);
    } else if (step === "packaged" && a && b) {
      const problems = await packagedProblems(a, b);
      if (problems.length > 0) throw new Error(problems.join("; "));
    } else throw new Error("usage: make <dir> | packaged <app.asar> <THIRD_PARTY_NOTICES.md>");
  } catch (e) {
    console.error(`aac-source: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
