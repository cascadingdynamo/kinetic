import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { ProjectSession } from "../../src/main/project-session.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-session-"));
  temps.push(d);
  return d;
}

describe("ProjectSession", () => {
  it("open sends one payload with reason 'open' and the folder name", async () => {
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(fx("ok"), (p) => got.push(p));
    expect(got).toHaveLength(1);
    expect(got[0]?.reason).toBe("open");
    expect(got[0]?.name).toBe(basename(fx("ok")));
    expect(got[0]?.dir).toBe(fx("ok"));
    expect(got[0]?.load).not.toBeNull();
    expect(s.dir).toBe(fx("ok"));
    s.close();
  });

  it("open on a folder without project.json → ok:false, message 'No project.json in this folder'", async () => {
    await expect(ProjectSession.open(temp(), () => {})).rejects.toThrow(
      "No project.json in this folder",
    );
  });

  it("open on a missing folder says the folder is missing", async () => {
    await expect(ProjectSession.open(join(temp(), "nope"), () => {})).rejects.toThrow(
      "This folder doesn't exist",
    );
  });

  it("a project that cannot render still opens, with load null and its problems", async () => {
    const dir = temp();
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    const got: ProjectPayload[] = [];
    await ProjectSession.open(dir, (p) => got.push(p));
    expect(got[0]?.load).toBeNull();
    expect(got[0]?.problems.some((p) => p.severity === "error")).toBe(true);
  });
});

describe("buildLoadPayload", () => {
  it("returns null for a project.json error (here a syntax error)", async () => {
    const dir = temp();
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    expect(await buildLoadPayload(await loadProjectFolder(dir))).toBeNull();
  });

  it("returns the project, component code and assets for a good project", async () => {
    const load = await buildLoadPayload(await loadProjectFolder(fx("ok")));
    expect(load?.componentCode).toEqual(expect.any(String));
    expect(load?.assets).toEqual([]);
  });
});
