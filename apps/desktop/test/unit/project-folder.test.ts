import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { validateProject } from "@kinetic/project";
import { describe, expect, it, vi } from "vitest";
import { loadProjectFolder } from "../../src/main/project-folder.js";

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

  it("reports a missing asset file with the asset id", async () => {
    const r = await loadProjectFolder(fx("missing-asset"));
    const pr = r.problems.find((x) => x.code === "missing-asset-file");
    expect(pr?.severity).toBe("error");
    expect(pr?.message).toContain("logo");
    expect(r.assetFiles.has("logo")).toBe(false);
  });

  it("rejects asset paths that escape the project folder", async () => {
    const r = await loadProjectFolder(fx("escape-asset"));
    const escapes = r.problems.filter((x) => x.code === "schema");
    expect(escapes).toHaveLength(2);
    for (const e of escapes) {
      expect(e.severity).toBe("error");
      expect(e.message).toContain("asset path must stay inside the project folder");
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
