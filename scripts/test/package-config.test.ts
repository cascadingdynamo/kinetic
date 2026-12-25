import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { DEV_RESOURCE_PATHS } from "../../apps/desktop/src/main/templates/resource-dir.js";
import {
  STARTER_FONT_RESOURCE,
  STARTER_FONTS,
} from "../../apps/desktop/src/shared/starter-fonts.js";
import {
  listTemplates,
  registerBuiltInTemplates,
} from "../../apps/desktop/src/shared/templates/registry.js";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { stagedPackageJson } = stager as {
  stagedPackageJson: (o: { version: string; esbuildWasm: string }) => Record<string, unknown>;
};

const config = createRequire(import.meta.url)("../../apps/desktop/electron-builder.config.cjs") as {
  appId: string;
  productName: string;
  asar: boolean;
  asarUnpack: string[];
  toolsets: { appimage: string };
  copyright: string;
  linux: {
    target: string[];
    category: string;
    executableName: string;
    extraFiles?: { from: string; to: string }[];
    artifactName?: string;
    maintainer: string;
    vendor?: string;
  };
  appImage: { artifactName: string };
  deb: { depends?: string[]; afterInstall?: string; artifactName: string };
  win: { target: string[]; extraFiles?: { from: string; to: string }[] };
  nsis: { oneClick: boolean; perMachine: boolean; artifactName: string };
  mac: {
    target: string[];
    identity: string | null;
    extraResources?: { from: string; to: string }[];
  };
  dmg: { artifactName: string };
  directories: { app: string; output: string };
  publish?: { provider: string; owner: string; repo: string; releaseType?: string };
  extraFiles?: { from: string; to: string }[];
  files?: string[];
  extraResources?: { from: string; to: string; filter?: string[] }[];
};

describe("electron-builder config", () => {
  it("names the app", () => {
    expect(config.appId).toBe("io.github.cascadingdynamo.kinetic");
    expect(config.productName).toBe("Kinetic");
  });

  it("keeps everything in the asar: the bundler is esbuild-wasm, read by main", () => {
    expect(config.asar).toBe(true);
    expect(config.asarUnpack).toBeUndefined();
  });

  it("builds AppImage and deb with the static AppImage runtime", () => {
    expect(config.linux.target).toEqual(["AppImage", "deb"]);
    expect(config.linux.category).toBe("AudioVideo");
    expect(config.toolsets.appimage).toBe("1.0.3");
    expect(config.linux.executableName).toBe("kinetic");
  });

  it("does not depend on libfuse2 and keeps the default AppArmor after-install", () => {
    expect((config.deb.depends ?? []).join(" ")).not.toContain("libfuse2");
    expect(config.deb.afterInstall).toBeUndefined();
  });

  it("builds a per-user, two-step NSIS installer", () => {
    expect(config.win.target).toEqual(["nsis"]);
    expect(config.nsis.oneClick).toBe(false);
    expect(config.nsis.perMachine).toBe(false);
  });

  it("names the artifacts", () => {
    expect(config.nsis.artifactName).toBe("Kinetic-${version}-windows-x64-setup.exe");
    expect(config.appImage.artifactName).toBe("Kinetic-${version}-linux-x64.AppImage");
    expect(config.deb.artifactName).toBe("kinetic_${version}_amd64.deb");
  });

  it("builds a Mac disk image for the Mac's own chip, signed only ad hoc (no Apple account yet)", () => {
    expect(config.mac.target).toEqual(["dmg"]);
    expect(config.mac.identity).toBe("-");
    expect(config.dmg.artifactName).toBe("Kinetic-${version}-mac-${arch}.dmg");
  });

  it("leaves the staging marker out of the package", () => {
    expect(config.files).toEqual(["**/*", "!.kinetic-stage"]);
  });

  it("packs the staged folder and writes outside it", () => {
    expect(config.directories.app).toBe("apps/desktop/release/app");
    expect(config.directories.output).toBe("apps/desktop/release/out");
  });

  it("writes latest.yml / latest-linux.yml for a future updater, pointing at this repo", () => {
    // npm run package passes --publish never: the workflow uploads, electron-builder never does.
    expect(config.publish).toEqual({
      provider: "github",
      owner: "cascadingdynamo",
      repo: "kinetic",
      releaseType: "release",
    });
  });

  it("ships Kinetic's licence and third-party notices next to the executable", () => {
    // extraFiles land beside Electron's own LICENSE.electron.txt and LICENSES.chromium.html;
    // on a Mac in Contents/Resources, as a file loose in Contents breaks the code signature.
    const licences = [
      { from: "LICENSE", to: "LICENSE" },
      { from: "THIRD_PARTY_NOTICES.md", to: "THIRD_PARTY_NOTICES.md" },
    ];
    expect(config.extraFiles).toBeUndefined();
    expect(config.linux.extraFiles).toEqual(licences);
    expect(config.win.extraFiles).toEqual(licences);
    expect(config.mac.extraResources).toEqual(licences);
  });
});

describe("electron-builder config: template resources", () => {
  registerBuiltInTemplates();
  const resources = listTemplates().flatMap((t) =>
    t.source.kind === "resource" ? [{ id: t.id, path: t.source.path }] : [],
  );
  const root = join(import.meta.dirname, "../..");

  it("has a resource template to check", () => {
    expect(resources.length).toBeGreaterThan(0);
  });

  it.each(resources)("ships the $id template's folder at its path", ({ path }) => {
    const entry = (config.extraResources ?? []).find((e) => e.to === path);
    expect(entry, `no extraResources entry with to "${path}"`).toBeDefined();
    expect(entry?.from).toBe(DEV_RESOURCE_PATHS[path]);
    expect(existsSync(join(root, ...(entry?.from ?? "").split("/"), "project.json"))).toBe(true);
  });

  it.each(resources)("leaves out what creating a project skips for $id", ({ path }) => {
    const filter = (config.extraResources ?? []).find((e) => e.to === path)?.filter;
    expect(filter).toEqual(["**/*", "!.kinetic/**", "!project.json.backup*"]);
  });
});

describe("electron-builder config: the starter fonts", () => {
  const root = join(import.meta.dirname, "../..");
  const files = STARTER_FONTS.flatMap((f) =>
    [f.font, f.licence].map((path) => ({ resource: f.resource, path })),
  );

  it("ships them and their licences, and nothing else, from the folder dev reads", () => {
    const entry = (config.extraResources ?? []).find((e) => e.to === STARTER_FONT_RESOURCE);
    expect(entry).toEqual({
      from: DEV_RESOURCE_PATHS[STARTER_FONT_RESOURCE],
      to: STARTER_FONT_RESOURCE,
    });
    const from = join(root, entry?.from ?? "");
    const there = readdirSync(from, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name !== ".DS_Store")
      .map((e) => relative(from, join(e.parentPath, e.name)).split(sep).join("/"));
    const own = files.filter((f) => f.resource === STARTER_FONT_RESOURCE).map((f) => f.path);
    expect(there.sort()).toEqual(own.sort());
  });

  it.each(files)("ships $resource/$path", ({ resource, path }) => {
    const entry = (config.extraResources ?? []).find((e) => e.to === resource);
    expect(entry?.from).toBe(DEV_RESOURCE_PATHS[resource]);
    expect(existsSync(join(root, entry?.from ?? "", path))).toBe(true);
  });

  it("names each in the notices, with its copyright line", () => {
    const notices = readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
    for (const f of STARTER_FONTS) {
      const licence = join(root, DEV_RESOURCE_PATHS[f.resource] ?? "", f.licence);
      const copyright = readFileSync(licence, "utf8").split(/\r?\n/)[0] as string;
      expect(notices).toContain(copyright);
      expect(notices).toContain(basename(f.font));
    }
  });
});

describe("package metadata (the .deb control file, the Windows file properties)", () => {
  it("names the maintainer and the copyright holder by the public GitHub handle", () => {
    expect(config.linux.maintainer).toBe(
      "cascadingdynamo <cascadingdynamo@users.noreply.github.com>",
    );
    expect(config.linux.vendor ?? config.linux.maintainer).toContain("cascadingdynamo");
    expect(config.copyright).toBe("Copyright (C) 2026 cascadingdynamo");
  });

  it("stages the licence and the homepage electron-builder copies into the .deb", () => {
    const pkg = stagedPackageJson({ version: "1.2.3-4", esbuildWasm: "0.28.2" });
    expect(pkg).toMatchObject({
      name: "kinetic",
      productName: "Kinetic",
      version: "1.2.3-4",
      license: "GPL-3.0-or-later",
      homepage: "https://github.com/cascadingdynamo/kinetic",
      main: "dist/main.cjs",
      desktopName: "kinetic.desktop",
      dependencies: { "esbuild-wasm": "0.28.2" },
    });
  });

  it("stages the repo's own licence", () => {
    const root = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../package.json"), "utf8"),
    ) as { license: string };
    expect(stagedPackageJson({ version: "1.2.3", esbuildWasm: "0" }).license).toBe(root.license);
  });
});

describe("electron-builder config: Windows file version", () => {
  const load = (env: Record<string, string>) => {
    const r = spawnSync(
      process.execPath,
      [
        "-e",
        'const c = require("./apps/desktop/electron-builder.config.cjs"); console.log(JSON.stringify({ v: c.buildVersion ?? null, n: c.buildNumber ?? null }))',
      ],
      {
        cwd: join(import.meta.dirname, "../.."),
        env: { ...process.env, ...env },
        encoding: "utf8",
      },
    );
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout) as { v: string | null; n: string | null };
  };
  it("uses the four numbers npm run package passes for the Windows build", () => {
    expect(load({ KINETIC_WINDOWS_FILE_VERSION: "0.6.0.42" })).toEqual({ v: "0.6.0.42", n: "42" });
  });
  it("leaves the Linux build's version alone", () => {
    expect(load({ KINETIC_WINDOWS_FILE_VERSION: "" })).toEqual({ v: null, n: null });
  });
});
