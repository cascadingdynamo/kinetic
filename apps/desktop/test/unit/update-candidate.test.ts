import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { machineFactsFrom } from "../../src/main/machine-facts.js";
import { updateCandidate } from "../../src/main/update-candidate.js";

const config = createRequire(import.meta.url)("../../electron-builder.config.cjs") as Record<
  "nsis" | "appImage" | "deb" | "dmg",
  { artifactName: string }
> & { publish: { owner: string; repo: string } };
const { owner, repo } = config.publish;
const releases = `https://github.com/${owner}/${repo}/releases`;
const packages = [
  { platform: "win32", arch: "x64", target: "nsis" },
  { platform: "linux", arch: "x64", target: "appImage" },
  { platform: "linux", arch: "x64", target: "deb" },
  { platform: "darwin", arch: "arm64", target: "dmg" },
] as const;

function asset({ target, arch }: (typeof packages)[number], version = "0.10.0") {
  const name = config[target].artifactName
    .replace(/\$\{version\}/, version)
    .replace(/\$\{arch\}/, arch);
  return {
    name,
    state: "uploaded",
    size: name.length,
    digest: `sha256:${createHash("sha256").update(name).digest("hex")}`,
    browser_download_url: `${releases}/download/v${version}/${name}`,
  };
}

function published(version = "0.10.0") {
  const tag = `v${version}`;
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: "2026-01-01T00:00:00Z",
    html_url: `${releases}/tag/${tag}`,
    target_commitish: "main",
    assets: packages.map((p) => asset(p, version)),
  };
}

const installed = { version: "0.9.9", os: "windows", install: "installer", arch: "x64" } as const;
const release = published();
const windows = asset(packages[0]);

describe("update candidates", () => {
  it.each(packages)("selects the published $platform $arch $target", (p) => {
    const facts = machineFactsFrom({
      platform: p.platform,
      isPackaged: true,
      sandboxOff: false,
      env: p.target === "appImage" ? { APPIMAGE: "Kinetic.AppImage" } : {},
    });
    const result = updateCandidate({ ...facts, arch: p.arch, version: installed.version }, release);
    const expected = asset(p);
    expect(result).toEqual({
      kind: "unverified",
      tag: release.tag_name,
      name: expected.name,
      bytes: expected.size,
      sha256: expected.digest.slice("sha256:".length),
    });
  });

  it("compares stable versions numerically", () => {
    for (const version of ["0.9.10", "0.10.0", "1.0.0", "65535.65535.65535"])
      expect(updateCandidate(installed, published(version)).kind).toBe("unverified");
    for (const version of ["0.9.9", "0.8.999", "0.0.0"])
      expect(updateCandidate(installed, published(version)).kind).toBe("current");
  });

  it("requires canonical release versions on both sides", () => {
    for (const version of [
      "1.0",
      "1.0.0-0",
      "1.0.0-43",
      "1.0.0-rc",
      "01.0.0",
      "1.0.00",
      "1.0.0\n",
      "65536.0.0",
    ]) {
      expect(updateCandidate(installed, published(version)).kind).toBe("unavailable");
      expect(updateCandidate({ ...installed, version }, release).kind).toBe("unsupported");
    }
  });

  it("excludes development, portable and unsupported installs", () => {
    for (const change of [
      { install: "dev" },
      { install: "portable" },
      { arch: "ia32" },
      { arch: "arm64" },
      { os: "mac" },
      { os: "linux" },
      { os: "linux", install: "deb", arch: "arm64" },
    ] as const)
      expect(updateCandidate({ ...installed, ...change }, release).kind).toBe("unsupported");
  });

  it("keeps a missing Mac upload distinct from being current without delaying Windows", () => {
    const earlier = { ...release, assets: release.assets.slice(0, 3) };
    const mac = { ...installed, os: "mac", arch: "arm64" } as const;
    expect(updateCandidate(installed, earlier).kind).toBe("unverified");
    expect(updateCandidate(mac, earlier).kind).toBe("unavailable");
    expect(updateCandidate(mac, release).kind).toBe("unverified");
  });

  it("does not treat missing, malformed or unpublished release metadata as current", () => {
    expect(updateCandidate(installed, null).kind).toBe("unavailable");
    for (const change of [
      { draft: true },
      { prerelease: true },
      { draft: undefined },
      { published_at: null },
      { published_at: "not a date" },
      { tag_name: "0.10.0" },
      { html_url: release.html_url.replace(owner, "other") },
      { assets: null },
      { assets: [null] },
      { assets: [] },
      { assets: release.assets.slice(1) },
      { assets: [...release.assets, windows] },
      { assets: [...release.assets, { ...windows, state: "open" }] },
    ]) {
      expect(updateCandidate(installed, { ...release, ...change }).kind).toBe("unavailable");
    }
  });

  it("requires one exact uploaded asset and valid size, digest and repository URL", () => {
    for (const change of [
      { state: "open" },
      { size: 0 },
      { size: 1.5 },
      { size: 2 ** 53 },
      { digest: null },
      { digest: windows.digest.slice("sha256:".length) },
      { digest: `${windows.digest}00` },
      { digest: `sha256:${"z".repeat(64)}` },
      { name: `${windows.name}.partial` },
      { browser_download_url: windows.browser_download_url.replace(owner, "other") },
      { browser_download_url: windows.browser_download_url.replace("https:", "http:") },
      { browser_download_url: windows.browser_download_url.replace("0.10.0", "0.9.9") },
      { browser_download_url: `${windows.browser_download_url}?other` },
    ]) {
      const assets = [{ ...windows, ...change }];
      expect(updateCandidate(installed, { ...release, assets }).kind).toBe("unavailable");
    }
  });
});
