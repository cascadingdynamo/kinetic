import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve(import.meta.dirname, "../install-dev-launcher.mjs");
let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "kinetic-launcher-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** A fake checkout: an "Electron" file and a built main.cjs (spaces in the path on purpose). */
function fixture(withMain = true) {
  const root = join(tmp, "my repo");
  const electron = join(root, "electron");
  const main = join(root, "apps/desktop/dist/main.cjs");
  mkdirSync(join(root, "apps/desktop/dist"), { recursive: true });
  writeFileSync(electron, "");
  if (withMain) writeFileSync(main, "");
  return { root, electron, main };
}

function run(f: ReturnType<typeof fixture>, dataHome: string) {
  return spawnSync(
    process.execPath,
    [script, "--root", f.root, "--electron", f.electron, "--main", f.main],
    { encoding: "utf8", env: { ...process.env, XDG_DATA_HOME: dataHome, PATH: "/nonexistent" } },
  );
}

describe("dev launcher on Windows", () => {
  it.runIf(process.platform === "win32")("refuses, and says how to start the app", () => {
    const r = run(fixture(), join(tmp, "data"));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/for Linux desktops.*npm run desktop:dev/);
    expect(existsSync(join(tmp, "data"))).toBe(false);
  });
});

// A freedesktop menu entry: Linux only (the script refuses elsewhere, tested above).
describe.runIf(process.platform === "linux")("dev launcher", () => {
  it("launcher Exec runs launch-dev.mjs through Electron as Node, with Terminal=false", () => {
    const f = fixture();
    const data = join(tmp, "data");
    const r = run(f, data);
    expect(r.status).toBe(0);
    const text = readFileSync(join(data, "applications/kinetic-dev.desktop"), "utf8");
    expect(text).toContain("[Desktop Entry]");
    expect(text).toContain("Name=Kinetic (dev)");
    expect(text).toContain("Terminal=false");
    // An unpackaged run's Wayland app_id / X11 WM_CLASS is "kinetic-dev" (DEV_WM_CLASS in
    // app-identity.ts), the same as this file's name; the title bar and taskbar find this entry,
    // and its icon, through it.
    expect(text).toContain("\nStartupWMClass=kinetic-dev\n");
    expect(text).toContain(
      `Exec=env ELECTRON_RUN_AS_NODE=1 "${f.electron}" "${join(f.root, "apps/desktop/bin/launch-dev.mjs")}"`,
    );
    expect(f.electron.startsWith("/")).toBe(true);
  });

  it("is idempotent and quotes awkward characters", () => {
    const f = fixture();
    const data = join(tmp, "data");
    run(f, data);
    const file = join(data, "applications/kinetic-dev.desktop");
    const first = readFileSync(file, "utf8");
    expect(run(f, data).status).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(first);
  });

  it("writes the icon when the app has one", () => {
    const f = fixture();
    mkdirSync(join(f.root, "apps/desktop/assets"), { recursive: true });
    const icon = join(f.root, "apps/desktop/assets/icon.svg");
    writeFileSync(icon, "<svg/>");
    const data = join(tmp, "data");
    run(f, data);
    expect(readFileSync(join(data, "applications/kinetic-dev.desktop"), "utf8")).toContain(
      `Icon=${icon}`,
    );
  });

  it("refuses, saying why, when the app has not been built", () => {
    const f = fixture(false);
    const data = join(tmp, "data");
    const r = run(f, data);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("npm run desktop:install-launcher");
    expect(existsSync(join(data, "applications/kinetic-dev.desktop"))).toBe(false);
  });
});
