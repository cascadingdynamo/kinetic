import {
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { validateProject } from "@kinetic/project";
import { describe, expect, it, vi } from "vitest";
import { loadProjectFolder, openProjectAsset } from "../../src/main/project-folder.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

function snapshot(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      out[f] = statSync(f).mtimeMs;
      if (e.isDirectory()) walk(f);
    }
  };
  walk(dir);
  return out;
}

describe("loadProjectFolder", () => {
  it("loads the ok fixture", async () => {
    const r = await loadProjectFolder(fx("ok"));
    expect(r.componentFiles).toEqual(["components/Badge.ts"]);
    expect(r.problems).toEqual([]);
    expect(r.json).not.toBeNull();
    expect(r.componentCode).not.toBeNull();
    expect(r.projectFile).toBe(join(fx("ok"), "project.json"));
  });

  it("keeps a newer file intact for refusal without building code or resolving assets", async () => {
    const bytes = Buffer.from(
      JSON.stringify({
        schemaVersion: 99,
        settings: null,
        assets: [{ id: "logo", type: "image", path: "missing.png" }],
      }),
    );
    const bundle = vi.fn(async () => ({ code: "unused", files: [], problems: [] }));
    const loaded = await loadProjectFolder(fx("ok"), { bytes, bundle });
    expect(bundle).not.toHaveBeenCalled();
    expect(loaded.bytes).toBe(bytes);
    expect(loaded.componentFiles).toEqual([]);
    expect(loaded.assetFiles.size).toBe(0);
    expect(loaded.problems).toEqual([]);
    // CLI and agent validation still see the actual version, not an empty current project.
    const read = validateProject(loaded.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    expect(read.project).toBeNull();
    expect(read.problems).toMatchObject([
      { code: "newer-version", message: expect.stringContaining("99") },
    ]);
  });

  it("only records file details when asked and notices a same-size replacement (#417)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-stamp-"));
    try {
      const file = join(dir, "cover.png");
      const other = join(dir, "next.png");
      for (const [path, text] of [
        [file, "old"],
        [other, "new"],
      ] as const) {
        writeFileSync(path, text);
        utimesSync(path, 10, 10);
      }
      const bytes = Buffer.from(
        JSON.stringify({
          schemaVersion: 3,
          assets: [{ id: "a", type: "image", path: "cover.png" }],
        }),
      );
      const bundle = async () => ({ code: "", files: [], problems: [] });
      const read = async () =>
        (await loadProjectFolder(dir, { bytes, bundle, trackAssets: true })).assetStamp;
      expect((await loadProjectFolder(dir, { bytes, bundle })).assetStamp).toBeUndefined();
      const first = await read();
      expect(first).toEqual({ hash: expect.stringMatching(/^[a-f0-9]{64}$/), incomplete: false });
      expect(await read()).toEqual(first);
      renameSync(other, file);
      expect(await read()).not.toEqual(first);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports a missing asset file with the asset id", async () => {
    const r = await loadProjectFolder(fx("missing-asset"));
    const pr = r.problems.find((x) => x.code === "missing-asset-file");
    expect(pr?.severity).toBe("error");
    expect(pr?.asset).toBe("logo");
    expect(pr?.message).toContain("logo");
    expect(r.assetFiles.has("logo")).toBe(false);
  });

  it("stops before opening an asset when the caller gives up during a path lookup", async () => {
    const root = fx("ok");
    const stop = new AbortController();
    const gave = vi.fn(() => stop.abort());
    const pending = openProjectAsset(root, join(root, "project.json"), "token", {
      most: 1024,
      signal: stop.signal,
      gave,
    });
    await expect(pending.then((file) => file?.close())).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(gave).toHaveBeenCalledTimes(1);
  });

  it("rejects asset paths that escape the project folder", async () => {
    const r = await loadProjectFolder(fx("escape-asset"), { trackAssets: true });
    expect(r.assetStamp?.incomplete).toBe(true);
    const escapes = r.problems.filter((x) => x.code === "schema");
    expect(escapes).toHaveLength(2);
    for (const e of escapes) {
      expect(e.severity).toBe("error");
      expect(e.message).toContain("asset path must stay inside the project folder");
      expect(e.asset).toEqual(expect.any(String));
    }
    expect(r.assetFiles.size).toBe(0);
  });

  it("reports a missing project.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-empty-"));
    try {
      const r = await loadProjectFolder(dir);
      expect(r.json).toBeNull();
      expect(r.problems[0]?.code).toBe("schema");
      expect(r.problems[0]?.message).toBe("project.json not found");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("reports invalid JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-bad-"));
    try {
      writeFileSync(join(dir, "project.json"), "{ nope");
      const r = await loadProjectFolder(dir);
      expect(r.json).toBeNull();
      expect(r.problems[0]?.code).toBe("json-syntax");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("does not write anything into the project folder", async () => {
    const before = snapshot(fx("ok"));
    await loadProjectFolder(fx("ok"));
    expect(snapshot(fx("ok"))).toEqual(before);
  });
});
