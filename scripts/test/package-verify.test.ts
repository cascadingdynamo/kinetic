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

const { verify } = verifier as {
  verify: (dir: string, opts?: { minBytes?: number }) => Promise<string[]>;
};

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

/** A minimal asar archive listing `files` (paths with "/"), all empty. */
function asar(files: string[]): Buffer {
  const header: { files: Record<string, unknown> } = { files: {} };
  for (const f of files) {
    let node = header;
    const parts = f.split("/");
    for (const dir of parts.slice(0, -1)) {
      node.files[dir] ??= { files: {} };
      node = node.files[dir] as typeof header;
    }
    node.files[parts.at(-1) as string] = { size: 0, offset: "0" };
  }
  const json = Buffer.from(JSON.stringify(header));
  const aligned = json.length + ((4 - (json.length % 4)) % 4);
  const head = Buffer.alloc(16 + aligned);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + aligned, 4);
  head.writeUInt32LE(4 + aligned, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return head;
}

interface AppTree {
  esbuild: "win32-x64" | "linux-x64";
  /** The embedded kinetic.desktop (Linux packages; default DESKTOP_OK, null for none). */
  desktop?: string | null;
  extra?: string[];
  asarFiles?: string[];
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

/** An installed app folder: resources/app.asar plus the unpacked esbuild binary. */
function appTree(root: string, t: AppTree) {
  put(root, "resources/app.asar", asar(t.asarFiles ?? ["dist/main.cjs", "package.json"]));
  const bin = t.esbuild === "win32-x64" ? "esbuild.exe" : "bin/esbuild";
  put(root, `resources/app.asar.unpacked/node_modules/@esbuild/${t.esbuild}/${bin}`);
  for (const e of t.extra ?? []) put(root, e);
  for (const l of LICENCES) if (!(t.without ?? []).includes(l)) put(root, l);
}

interface Fake {
  win?: AppTree;
  appImage?: AppTree & { appRun?: string };
  deb?: AppTree;
  /** The update metadata files and the `path:` each names (default: the 1.2.3 packages). */
  metadata?: Partial<Record<"latest.yml" | "latest-linux.yml", string | null>>;
}

const METADATA = {
  "latest.yml": "Kinetic-1.2.3-windows-x64-setup.exe",
  "latest-linux.yml": "Kinetic-1.2.3-linux-x64.AppImage",
};

const GOOD: Required<Omit<Fake, "metadata">> = {
  win: { esbuild: "win32-x64" },
  appImage: { esbuild: "linux-x64" },
  deb: { esbuild: "linux-x64" },
};

function fakeOut(f: Fake = GOOD): string {
  const out = temp("out");
  const work = temp("work");
  if (f.win) {
    const app = join(work, "win-app");
    appTree(app, f.win);
    const nsis = join(work, "nsis");
    mkdirSync(join(nsis, "$PLUGINSDIR"), { recursive: true });
    run(sevenZip, ["a", "-bd", "-t7z", join(nsis, "$PLUGINSDIR", "app-64.7z"), "."], app);
    run(
      sevenZip,
      ["a", "-bd", "-t7z", join(out, "Kinetic-1.2.3-windows-x64-setup.exe"), "."],
      nsis,
    );
  }
  if (f.appImage) {
    const app = join(work, "appimage-root");
    appTree(app, f.appImage);
    put(app, "AppRun", f.appImage.appRun ?? APPRUN_OK);
    const entry = f.appImage.desktop === undefined ? DESKTOP_OK : f.appImage.desktop;
    if (entry !== null) put(app, "kinetic.desktop", entry);
    const file = join(out, "Kinetic-1.2.3-linux-x64.AppImage");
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
    run("tar", ["-cJf", join(parts, "control.tar.xz"), "-C", data, "."]);
    run("tar", ["-cJf", join(parts, "data.tar.xz"), "-C", data, "."]);
    run(
      "ar",
      [
        "rc",
        join(out, "kinetic_1.2.3_amd64.deb"),
        "debian-binary",
        "control.tar.xz",
        "data.tar.xz",
      ],
      parts,
    );
  }
  for (const [name, dflt] of Object.entries(METADATA)) {
    const path =
      f.metadata && name in f.metadata ? f.metadata[name as keyof typeof METADATA] : dflt;
    if (path)
      writeFileSync(join(out, name), `version: 1.2.3\nfiles:\n  - url: ${path}\npath: ${path}\n`);
  }
  return out;
}

const check = (out: string) => verify(out, { minBytes: 0 });

describe.skipIf(process.platform !== "linux")("verify", () => {
  it("passes correct packages", async () => {
    expect(await check(fakeOut())).toEqual([]);
  }, 60_000);

  it("catches a Windows package carrying the Linux esbuild", async () => {
    const problems = await check(fakeOut({ ...GOOD, win: { esbuild: "linux-x64" } }));
    expect(problems.join("\n")).toMatch(/windows-x64-setup\.exe.*win32-x64/);
    expect(problems.join("\n")).toMatch(/windows-x64-setup\.exe.*linux-x64/);
  }, 60_000);

  it("catches a Linux package carrying the Windows esbuild", async () => {
    const problems = await check(fakeOut({ ...GOOD, deb: { esbuild: "win32-x64" } }));
    expect(problems.join("\n")).toMatch(/amd64\.deb.*linux-x64/);
  }, 60_000);

  it("catches test files shipped, on disk or in the asar", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: { esbuild: "linux-x64", extra: ["resources/test-driver.cjs"] },
        win: { esbuild: "win32-x64", asarFiles: ["dist/main.cjs", "dist/test-driver.cjs"] },
      }),
    );
    expect(problems.join("\n")).toMatch(/AppImage.*test-driver\.cjs/);
    expect(problems.join("\n")).toMatch(/setup\.exe.*test-driver\.cjs/);
  }, 60_000);

  it("catches an asar without dist/main.cjs", async () => {
    const problems = await check(
      fakeOut({ ...GOOD, deb: { esbuild: "linux-x64", asarFiles: [] } }),
    );
    expect(problems.join("\n")).toMatch(/amd64\.deb.*dist\/main\.cjs/);
  }, 60_000);

  it("catches an AppRun that turns the sandbox off without the unshare check", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: { esbuild: "linux-x64", appRun: '#!/bin/bash\nexec "$BIN" --no-sandbox "$@"\n' },
      }),
    );
    expect(problems.join("\n")).toMatch(/AppRun.*unshare -Ur true/);
  }, 60_000);

  it("requires each Linux package's .desktop entry to name the app id, the name and the icon", async () => {
    const problems = await check(
      fakeOut({
        ...GOOD,
        appImage: {
          esbuild: "linux-x64",
          desktop: DESKTOP_OK.replace(/^StartupWMClass=.*\n/m, ""),
        },
        deb: { esbuild: "linux-x64", desktop: null },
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
          esbuild: "linux-x64",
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

  it("requires the licence files in the unpacked trees electron-builder leaves", async () => {
    const out = fakeOut();
    appTree(join(out, "win-unpacked"), { esbuild: "win32-x64", without: ["LICENSE"] });
    appTree(join(out, "linux-unpacked"), {
      esbuild: "linux-x64",
      without: ["THIRD_PARTY_NOTICES.md"],
    });
    expect(await check(out)).toEqual([
      "win-unpacked: no LICENSE next to the executable",
      "linux-unpacked: no THIRD_PARTY_NOTICES.md next to the executable",
    ]);
  }, 60_000);

  it("names a missing package and one too small", async () => {
    const out = fakeOut({ win: GOOD.win, appImage: GOOD.appImage });
    const problems = await verify(out);
    expect(problems.join("\n")).toMatch(/missing.*amd64\.deb/);
    expect(problems.join("\n")).toMatch(/windows-x64-setup\.exe.*50 MB/);
  }, 60_000);
});
