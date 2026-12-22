/**
 * The package verifier on fake packages built here: a 7z "setup.exe" holding $PLUGINSDIR/app-64.7z
 * (the NSIS layout), a shell-script "AppImage" answering --appimage-extract, and an ar/tar .deb.
 * Linux only (it builds them with tar, ar and sh, as the release runner has).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as verifier from "../package/verify.mjs";

interface Expected {
  kind: "release" | "build";
  next: string;
  latest: string | null;
}
const { verify, versionProblems } = verifier as {
  verify: (dir: string, opts: { minBytes?: number; expected: Expected }) => Promise<string[]>;
  versionProblems: (
    dir: string,
    expected: Expected,
    targets?: ("linux" | "win")[],
  ) => Promise<string[]>;
};

/** The fakes default to a release of 1.2.3 after v1.2.2. */
const RELEASE: Expected = { kind: "release", next: "1.2.3", latest: "1.2.2" };
const BUILD: Expected = { kind: "build", next: "1.2.3", latest: "1.2.2" };

const APPRUN_OK = `#!/bin/bash
NO_SANDBOX=()
if [ $HAVE_NO_SANDBOX -eq 0 ] && ! unshare -Ur true 2>/dev/null ; then
  NO_SANDBOX=(--no-sandbox)
fi
exec "$BIN" "\${NO_SANDBOX[@]}" "\${args[@]}"
`;

/** The .desktop entry electron-builder writes (Name, Icon, StartupWMClass are what verify reads). */
const DESKTOP_OK = `[Desktop Entry]
Name=Kinetic
Exec=AppRun %U
Terminal=false
Type=Application
Icon=kinetic
StartupWMClass=kinetic
Categories=AudioVideo;
`;

const dirs: string[] = [];
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), `kinetic-verify-${name}-`));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

let sevenZip = "";
beforeAll(async () => {
  const lib = createRequire(import.meta.url)("app-builder-lib/out/toolsets/7zip.js") as {
    getPath7za(): Promise<string>;
  };
  sevenZip = await lib.getPath7za();
}, 120_000);

function run(cmd: string, args: string[], cwd?: string) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
}

function put(root: string, rel: string, body: string | Buffer = "x") {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
}

/** The packaged UI bundle: React's production build (issue #40). */
const UI_PRODUCTION =
  "// node_modules/react/cjs/react.production.js\nthrow Error('Minified React error #' + c);\n";
/** The UI bundle as an unminified dev build ships it: React's development build. */
const UI_DEVELOPMENT =
  '// node_modules/react-dom/cjs/react-dom-client.development.js\nvar n = "react-stack-top-frame";\n';

/**
 * A minimal asar archive listing `files` (paths with "/"), all empty, plus `contents` (path ->
 * text). dist/ui.js is the production UI unless `contents` says otherwise.
 */
function asar(files: string[], contents: Record<string, string> = {}): Buffer {
  const all: Record<string, string> = {
    "dist/ui.js": UI_PRODUCTION,
    ...Object.fromEntries(files.map((f) => [f, ""])),
    ...contents,
  };
  const header: { files: Record<string, unknown> } = { files: {} };
  const data: Buffer[] = [];
  let offset = 0;
  for (const [f, body] of Object.entries(all)) {
    let node = header;
    const parts = f.split("/");
    for (const dir of parts.slice(0, -1)) {
      node.files[dir] ??= { files: {} };
      node = node.files[dir] as typeof header;
    }
    const bytes = Buffer.from(body);
    node.files[parts.at(-1) as string] = { size: bytes.length, offset: String(offset) };
    data.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify(header));
  const aligned = json.length + ((4 - (json.length % 4)) % 4);
  const head = Buffer.alloc(16 + aligned);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + aligned, 4);
  head.writeUInt32LE(4 + aligned, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, ...data]);
}

interface AppTree {
  /** A native esbuild file planted in the unpacked folder (none belongs). */
  native?: string;
  /** Leave out what the component bundler needs in the asar. */
  noBundler?: boolean;
  /** The embedded kinetic.desktop (Linux packages; default DESKTOP_OK, null for none). */
  desktop?: string | null;
  extra?: string[];
  asarFiles?: string[];
  /** File contents in the asar (path -> text; default: a production dist/ui.js). */
  asarContents?: Record<string, string>;
  /** Bytes cut off the end of the asar (a truncated archive). */
  asarCut?: number;
  /** Licence files left out of the app folder (default: all four are there). */
  without?: string[];
}

/** The licence files every package must carry next to the executable. */
const LICENCES = [
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "LICENSE.electron.txt",
  "LICENSES.chromium.html",
];

/** What `extraResources` puts under the app's resources: the Example template's project file, and
    the starter font with its licence. */
const RESOURCES = [
  "resources/templates/example/project.json",
  "resources/fonts/Inter-Bold.ttf",
  "resources/fonts/LICENSE.txt",
];

/** What the component bundler needs in the asar. */
const BUNDLER = ["dist/bundler-worker.cjs", "node_modules/esbuild-wasm/esbuild.wasm"];

/** An installed app folder: resources/app.asar and the files beside it. */
function appTree(root: string, t: AppTree) {
  const files = [
    ...(t.asarFiles ?? ["dist/main.cjs", "package.json"]),
    ...(t.noBundler ? [] : BUNDLER),
  ];
  put(
    root,
    "resources/app.asar",
    asar(files, t.asarContents).subarray(0, t.asarCut ? -t.asarCut : undefined),
  );
  if (t.native) put(root, `resources/app.asar.unpacked/node_modules/${t.native}`);
  for (const e of t.extra ?? []) put(root, e);
  for (const l of LICENCES) if (!(t.without ?? []).includes(l)) put(root, l);
  for (const r of RESOURCES) if (!(t.without ?? []).includes(r)) put(root, r);
}

interface Fake {
  win?: AppTree;
  appImage?: AppTree & { appRun?: string };
  deb?: AppTree;
  /** The update metadata files and the `path:` each names (default: the 1.2.3 packages). */
  metadata?: Partial<Record<"latest.yml" | "latest-linux.yml", string | null>>;
  /** The version in the file names and update metadata (default 1.2.3). */
  version?: string;
  /** The `version:` the update metadata states (default: `version`). */
  metadataVersion?: string;
  /** The .deb's control file (default: debControl(version); null for none). */
  control?: string | null;
}

/** The control file electron-builder writes into the .deb (a build's -N becomes ~N). */
const debControl = (v: string, license = "GPL-3.0-or-later") => `Package: kinetic
Version: ${v.replace(/-(\d+)$/, "~$1")}
License: ${license}
Vendor: cascadingdynamo <cascadingdynamo@users.noreply.github.com>
Architecture: amd64
Maintainer: cascadingdynamo <cascadingdynamo@users.noreply.github.com>
Homepage: https://github.com/cascadingdynamo/kinetic
Description: Code-first video editor
`;

const metadataFor = (v: string) => ({
  "latest.yml": `Kinetic-${v}-windows-x64-setup.exe`,
  "latest-linux.yml": `Kinetic-${v}-linux-x64.AppImage`,
});

const GOOD: Required<Pick<Fake, "win" | "appImage" | "deb">> = {
  win: {},
  appImage: {},
  deb: {},
};

function fakeOut(f: Fake = GOOD): string {
  const v = f.version ?? "1.2.3";
  const METADATA = metadataFor(v);
  const out = temp("out");
  const work = temp("work");
  if (f.win) {
    const app = join(work, "win-app");
    appTree(app, f.win);
    const nsis = join(work, "nsis");
    mkdirSync(join(nsis, "$PLUGINSDIR"), { recursive: true });
    run(sevenZip, ["a", "-bd", "-t7z", join(nsis, "$PLUGINSDIR", "app-64.7z"), "."], app);
    run(sevenZip, ["a", "-bd", "-t7z", join(out, `Kinetic-${v}-windows-x64-setup.exe`), "."], nsis);
  }
  if (f.appImage) {
    const app = join(work, "appimage-root");
    appTree(app, f.appImage);
    put(app, "AppRun", f.appImage.appRun ?? APPRUN_OK);
    const entry = f.appImage.desktop === undefined ? DESKTOP_OK : f.appImage.desktop;
    if (entry !== null) put(app, "kinetic.desktop", entry);
    const file = join(out, `Kinetic-${v}-linux-x64.AppImage`);
    writeFileSync(
      file,
      `#!/bin/sh\n[ "$1" = --appimage-extract ] || exit 2\ncp -R '${app}' squashfs-root\n`,
    );
    chmodSync(file, 0o755);
  }
  if (f.deb) {
    const data = join(work, "deb-data");
    appTree(join(data, "opt", "Kinetic"), f.deb);
    const entry = f.deb.desktop === undefined ? DESKTOP_OK : f.deb.desktop;
    if (entry !== null) put(data, "usr/share/applications/kinetic.desktop", entry);
    const parts = join(work, "deb-parts");
    mkdirSync(parts);
    writeFileSync(join(parts, "debian-binary"), "2.0\n");
    const control = join(work, "deb-control");
    mkdirSync(control);
    const text = f.control === undefined ? debControl(v) : f.control;
    if (text !== null) writeFileSync(join(control, "control"), text);
    run("tar", ["-cJf", join(parts, "control.tar.xz"), "-C", control, "."]);
    run("tar", ["-cJf", join(parts, "data.tar.xz"), "-C", data, "."]);
    run(
      "ar",
      ["rc", join(out, `kinetic_${v}_amd64.deb`), "debian-binary", "control.tar.xz", "data.tar.xz"],
      parts,
    );
  }
  for (const [name, dflt] of Object.entries(METADATA)) {
    const path =
      f.metadata && name in f.metadata ? f.metadata[name as keyof typeof METADATA] : dflt;
    if (path)
      writeFileSync(
        join(out, name),
        `version: ${f.metadataVersion ?? v}\nfiles:\n  - url: ${path}\npath: ${path}\n`,
      );
  }
  return out;
}

const check = (out: string, expected = RELEASE) => verify(out, { minBytes: 0, expected });

describe.skipIf(process.platform !== "linux")("verify", () => {
  it("passes correct packages", async () => {
    expect(await check(fakeOut())).toEqual([]);
  }, 60_000);

  it("catches a package carrying a native esbuild, unpacked or in the asar", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        win: { native: "@esbuild/win32-x64/esbuild.exe" },
        deb: { asarFiles: ["dist/main.cjs", "node_modules/esbuild/lib/main.js"] },
      }),
    );
    expect(problems).toEqual([
      "Kinetic-1.2.3-windows-x64-setup.exe: carries the native @esbuild/win32-x64",
      "kinetic_1.2.3_amd64.deb: carries the native esbuild",
    ]);
  }, 60_000);

  it("catches a package without what the component bundler needs", async () => {
    const problems = await check(fakeOut({ ...GOOD, appImage: { noBundler: true } }));
    expect(problems).toEqual(
      BUNDLER.map((f) => `Kinetic-1.2.3-linux-x64.AppImage: app.asar has no ${f}`),
    );
  }, 60_000);

  it("catches test files shipped, on disk or in the asar", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: { extra: ["resources/test-driver.cjs"] },
        win: { asarFiles: ["dist/main.cjs", "dist/test-driver.cjs"] },
      }),
    );
    expect(problems.join("\n")).toMatch(/AppImage.*test-driver\.cjs/);
    expect(problems.join("\n")).toMatch(/setup\.exe.*test-driver\.cjs/);
  }, 60_000);

  it("catches TypeScript's build cache in the asar", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        win: { asarFiles: ["dist/main.cjs", "dist/.tsbuildinfo"] },
      }),
    );
    expect(problems).toEqual([
      "Kinetic-1.2.3-windows-x64-setup.exe: ships app.asar/dist/.tsbuildinfo",
    ]);
  }, 60_000);

  it("catches a test run's claim on dist in the asar", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        win: { asarFiles: ["dist/main.cjs", "dist/.in-use-4242.json"] },
      }),
    );
    expect(problems).toEqual([
      "Kinetic-1.2.3-windows-x64-setup.exe: ships app.asar/dist/.in-use-4242.json",
    ]);
  }, 60_000);

  // #40: esbuild bundled React's development build into the packaged UI until package builds
  // defined process.env.NODE_ENV as "production" (apps/desktop/build-defines.mjs).
  it("catches React's development build in the packaged UI", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        deb: { asarContents: { "dist/ui.js": UI_DEVELOPMENT } },
      }),
    );
    expect(problems).toEqual([
      "kinetic_1.2.3_amd64.deb: dist/ui.js holds React's development build (react-stack-top-frame, .development.js); package builds must define NODE_ENV as production",
    ]);
  }, 60_000);

  // A short read leaves the buffer's zero-filled tail, which holds no marker: fail closed.
  it("catches an asar cut short inside dist/ui.js", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        deb: { asarContents: { "dist/ui.js": UI_DEVELOPMENT }, asarCut: 40 },
      }),
    );
    const n = Buffer.byteLength(UI_DEVELOPMENT);
    expect(problems).toEqual([
      `kinetic_1.2.3_amd64.deb: app.asar is cut short in dist/ui.js (read ${n - 40} of ${n} bytes)`,
    ]);
  }, 60_000);

  it("catches an empty dist/ui.js", async () => {
    const problems = await check(fakeOut({ ...GOOD, win: { asarContents: { "dist/ui.js": "" } } }));
    expect(problems).toEqual([
      "Kinetic-1.2.3-windows-x64-setup.exe: app.asar has an empty dist/ui.js",
    ]);
  }, 60_000);

  it("catches an asar without dist/main.cjs", async () => {
    const problems = await check(fakeOut({ ...GOOD, deb: { asarFiles: [] } }));
    expect(problems.join("\n")).toMatch(/amd64\.deb.*dist\/main\.cjs/);
  }, 60_000);

  it("catches an AppRun that turns the sandbox off without the unshare check", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: { appRun: '#!/bin/bash\nexec "$BIN" --no-sandbox "$@"\n' },
      }),
    );
    expect(problems.join("\n")).toMatch(/AppRun.*unshare -Ur true/);
  }, 60_000);

  it("requires each Linux package's .desktop entry to name the app id, the name and the icon", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: {
          desktop: DESKTOP_OK.replace(/^StartupWMClass=.*\n/m, ""),
        },
        deb: { desktop: null },
      }),
    );
    expect(problems).toEqual([
      "Kinetic-1.2.3-linux-x64.AppImage: kinetic.desktop has no StartupWMClass=kinetic",
      "kinetic_1.2.3_amd64.deb: no usr/share/applications/kinetic.desktop",
    ]);
    const renamed = await check(
      fakeOut({
        ...GOOD,
        deb: {
          desktop: DESKTOP_OK.replace("Name=Kinetic", "Name=kinetic").replace(/^Icon=.*\n/m, ""),
        },
      }),
    );
    expect(renamed).toEqual([
      "kinetic_1.2.3_amd64.deb: kinetic.desktop has no Name=Kinetic",
      "kinetic_1.2.3_amd64.deb: kinetic.desktop has no Icon=kinetic",
    ]);
  }, 60_000);

  it("requires the update metadata, naming this build's packages", async () => {
    const missing = await check(fakeOut({ ...GOOD, metadata: { "latest.yml": null } }));
    expect(missing).toEqual(["missing latest.yml (update metadata)"]);
    const stale = await check(
      fakeOut({ ...GOOD, metadata: { "latest-linux.yml": "Kinetic-1.2.2-linux-x64.AppImage" } }),
    );
    expect(stale).toEqual([
      'latest-linux.yml: path is "Kinetic-1.2.2-linux-x64.AppImage", expected "Kinetic-1.2.3-linux-x64.AppImage"',
    ]);
  }, 60_000);

  it.each(LICENCES)(
    "requires %s in every package",
    async (missing) => {
      const problems = await check(
        fakeOut({
          win: { ...GOOD.win, without: [missing] },
          appImage: { ...GOOD.appImage, without: [missing] },
          deb: { ...GOOD.deb, without: [missing] },
        }),
      );
      expect(problems).toEqual([
        `Kinetic-1.2.3-windows-x64-setup.exe: no ${missing} next to the executable`,
        `Kinetic-1.2.3-linux-x64.AppImage: no ${missing} next to the executable`,
        `kinetic_1.2.3_amd64.deb: no ${missing} next to the executable`,
      ]);
    },
    60_000,
  );

  it("requires the Example template, the starter font and its licence in every package", async () => {
    const problems = await check(
      fakeOut({
        win: { ...GOOD.win, without: RESOURCES },
        appImage: { ...GOOD.appImage, without: RESOURCES },
        deb: { ...GOOD.deb, without: RESOURCES },
      }),
    );
    expect(problems).toEqual(
      [
        "Kinetic-1.2.3-windows-x64-setup.exe",
        "Kinetic-1.2.3-linux-x64.AppImage",
        "kinetic_1.2.3_amd64.deb",
      ].flatMap((f) => RESOURCES.map((r) => `${f}: no ${r}`)),
    );
  }, 60_000);

  it("requires the licence files in the unpacked trees electron-builder leaves", async () => {
    const out = fakeOut();
    appTree(join(out, "win-unpacked"), { without: ["LICENSE"] });
    appTree(join(out, "linux-unpacked"), {
      without: ["THIRD_PARTY_NOTICES.md"],
    });
    expect(await check(out)).toEqual([
      "win-unpacked: no LICENSE next to the executable",
      "linux-unpacked: no THIRD_PARTY_NOTICES.md next to the executable",
    ]);
  }, 60_000);

  it("checks the .deb control file's Version and License", async () => {
    expect(await check(fakeOut({ ...GOOD, control: debControl("1.2.3", "unknown") }))).toEqual([
      'kinetic_1.2.3_amd64.deb: control License is "unknown", expected "GPL-3.0-or-later"',
    ]);
    expect(await check(fakeOut({ ...GOOD, control: debControl("1.2.3-5") }))).toEqual([
      'kinetic_1.2.3_amd64.deb: control Version is "1.2.3~5", expected "1.2.3"',
    ]);
    expect(await check(fakeOut({ ...GOOD, control: null }))).toEqual([
      "kinetic_1.2.3_amd64.deb: no control file in control.tar.*",
    ]);
  }, 60_000);

  it("expects a build's .deb Version as X.Y.Z~N", async () => {
    const out = fakeOut({ ...GOOD, version: "1.2.3-7", control: debControl("1.2.3-7") });
    expect(await check(out, BUILD)).toEqual([]);
    const wrong = fakeOut({ ...GOOD, version: "1.2.3-7", control: debControl("1.2.3") });
    expect(await check(wrong, BUILD)).toEqual([
      'kinetic_1.2.3-7_amd64.deb: control Version is "1.2.3", expected "1.2.3~7"',
    ]);
  }, 60_000);

  it("names a missing package and one too small", async () => {
    const out = fakeOut({ win: GOOD.win, appImage: GOOD.appImage });
    const problems = await verify(out, { expected: RELEASE });
    expect(problems.join("\n")).toMatch(/missing.*amd64\.deb/);
    expect(problems.join("\n")).toMatch(/windows-x64-setup\.exe.*50 MB/);
  }, 60_000);
});

/** An output folder of empty files with these names (version checks read only names and yml). */
function namesOnly(files: Record<string, string>): string {
  const out = temp("names");
  for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
  return out;
}
const yml = (v: string, path: string) => `version: ${v}\npath: ${path}\n`;
const fakeNames = (v: string, meta = v) =>
  namesOnly({
    [`Kinetic-${v}-windows-x64-setup.exe`]: "",
    [`Kinetic-${v}-linux-x64.AppImage`]: "",
    [`kinetic_${v}_amd64.deb`]: "",
    "latest.yml": yml(meta, `Kinetic-${v}-windows-x64-setup.exe`),
    "latest-linux.yml": yml(meta, `Kinetic-${v}-linux-x64.AppImage`),
  });

describe("package versions (the build-version rule)", () => {
  it("a release must be the plain next version", async () => {
    expect(await versionProblems(fakeNames("1.2.3"), RELEASE)).toEqual([]);
    const problems = await versionProblems(fakeNames("1.2.3-42"), RELEASE);
    expect(problems).toEqual([
      'Kinetic-1.2.3-42-windows-x64-setup.exe: "1.2.3-42": a release must be 1.2.3',
      'Kinetic-1.2.3-42-linux-x64.AppImage: "1.2.3-42": a release must be 1.2.3',
      'kinetic_1.2.3-42_amd64.deb: "1.2.3-42": a release must be 1.2.3',
      'latest.yml: version "1.2.3-42": a release must be 1.2.3',
      'latest-linux.yml: version "1.2.3-42": a release must be 1.2.3',
    ]);
  });

  it("a build must be next-<number>", async () => {
    expect(await versionProblems(fakeNames("1.2.3-42"), BUILD)).toEqual([]);
    expect(await versionProblems(fakeNames("1.2.3-0"), BUILD)).toEqual([]);
    const plain = await versionProblems(fakeNames("1.2.3"), BUILD);
    expect(plain).toHaveLength(5);
    expect(plain[0]).toBe(
      'Kinetic-1.2.3-windows-x64-setup.exe: "1.2.3": a build must be 1.2.3-<number>',
    );
    const old = await versionProblems(fakeNames("1.2.2-5"), BUILD);
    expect(old[0]).toMatch(/a build must be 1\.2\.3-<number>/);
  });

  it("refuses words", async () => {
    const problems = await versionProblems(fakeNames("1.2.3-dev"), BUILD);
    expect(problems).toHaveLength(5);
    for (const p of problems) expect(p).toMatch(/no words/);
  });

  it("refuses a next version that is not greater than the latest tag", async () => {
    const problems = await versionProblems(fakeNames("1.2.2-1"), {
      kind: "build",
      next: "1.2.2",
      latest: "1.2.2",
    });
    expect(problems[0]).toMatch(/not greater than the latest tag v1\.2\.2/);
  });

  it("requires every package and the update metadata to state one version", async () => {
    const problems = await versionProblems(fakeNames("1.2.3-42", "1.2.3-41"), BUILD);
    expect(problems).toEqual([
      "versions differ: 1.2.3-42 (packages), 1.2.3-41 (latest.yml, latest-linux.yml)",
    ]);
  });

  it("checks only the given targets (npm run package -- --linux)", async () => {
    const out = namesOnly({
      "Kinetic-1.2.3-0-linux-x64.AppImage": "",
      "kinetic_1.2.3-0_amd64.deb": "",
      "latest-linux.yml": yml("1.2.3-0", "Kinetic-1.2.3-0-linux-x64.AppImage"),
      // An earlier Windows build stays when only Linux is built.
      "Kinetic-1.2.2-0-windows-x64-setup.exe": "",
    });
    expect(await versionProblems(out, BUILD, ["linux"])).toEqual([]);
    expect(await versionProblems(out, BUILD, ["win"])).toEqual([
      'Kinetic-1.2.2-0-windows-x64-setup.exe: "1.2.2-0": a build must be 1.2.3-<number>',
      "missing latest.yml (update metadata)",
    ]);
  });

  it.skipIf(process.platform !== "linux")(
    "verify fails packages of the wrong kind and needs the expected kind",
    async () => {
      const out = fakeOut({ ...GOOD, version: "1.2.3-7" });
      expect(await check(out, BUILD)).toEqual([]);
      expect((await check(out, RELEASE)).join("\n")).toMatch(/a release must be 1\.2\.3/);
      await expect(
        verify(out, { minBytes: 0 } as unknown as { expected: Expected }),
      ).rejects.toThrow(/expected/);
    },
    60_000,
  );
});
