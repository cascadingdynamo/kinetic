import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const config = createRequire(import.meta.url)("../../apps/desktop/electron-builder.config.cjs") as {
  appId: string;
  productName: string;
  asar: boolean;
  asarUnpack: string[];
  toolsets: { appimage: string };
  linux: { target: string[]; category: string; executableName: string; artifactName?: string };
  appImage: { artifactName: string };
  deb: { depends?: string[]; afterInstall?: string; artifactName: string };
  win: { target: string[] };
  nsis: { oneClick: boolean; perMachine: boolean; artifactName: string };
  directories: { app: string; output: string };
  publish?: { provider: string; owner: string; repo: string; releaseType?: string };
  extraFiles?: { from: string; to: string }[];
  files?: string[];
};

describe("electron-builder config", () => {
  it("names the app", () => {
    expect(config.appId).toBe("io.github.cascadingdynamo.kinetic");
    expect(config.productName).toBe("Kinetic");
  });

  it("unpacks esbuild's binary from the asar", () => {
    expect(config.asar).toBe(true);
    expect(config.asarUnpack).toContain("node_modules/esbuild/**");
    expect(config.asarUnpack).toContain("node_modules/@esbuild/**");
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
    // extraFiles land beside Electron's own LICENSE.electron.txt and LICENSES.chromium.html.
    expect(config.extraFiles).toEqual([
      { from: "LICENSE", to: "LICENSE" },
      { from: "THIRD_PARTY_NOTICES.md", to: "THIRD_PARTY_NOTICES.md" },
    ]);
  });
});
