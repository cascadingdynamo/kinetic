/** What an allowed tool acts with: each power asks again and looks at the folder again itself. */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createOperationContext, type Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PowerHost, powersOf } from "../../src/main/mcp/powers.js";
import type { Asked } from "../../src/main/mcp/tool.js";
import { withWriteLock } from "../../src/main/write-lock.js";

const OK = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
let base: string;
let project: string;
let other: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "kinetic-mcp-powers-")));
  [project, other] = ["project", "other"].map((name) => join(base, name)) as [string, string];
  for (const dir of [project, other]) cpSync(OK, dir, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const host = { exportMp4: vi.fn<PowerHost["exportMp4"]>() };
beforeEach(() => host.exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] }));
const NO: Refusal = { code: "agentAccess.blocked", message: "No." };
const powers = (o: Partial<Asked> = {}) =>
  powersOf([project], async () => host)("agent:test", {
    allowed: async () => null,
    signal: new AbortController().signal,
    ...o,
  });

const width = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).settings.width;
const edit = (o?: Partial<Asked>, dir = project) =>
  powers(o).editing(
    dir,
    [{ type: "updateSettings", payload: { width: 110 } }],
    createOperationContext(null),
  );
const exported = (o?: Partial<Asked>, file = "a.mp4", dir = project) =>
  powers(o).exporting(dir, file);

describe("editing", () => {
  it("writes as the client's agent", async () => {
    expect(await edit()).toMatchObject({ ok: true, written: true });
    expect(width(project)).toBe(110);
    expect(readFileSync(join(project, ".kinetic", "agent-write.json"), "utf8")).toContain(
      "agent:test",
    );
  });

  it("reaches only the server's projects", async () => {
    const before = width(other);
    expect(await edit({}, other)).toMatchObject({ refusal: { code: "project.notReachable" } });
    expect(width(other)).toBe(before);
  });

  it("asks again, last of all, and writes nothing on a no", async () => {
    const before = width(project);
    expect(await edit({ allowed: async () => NO })).toMatchObject({ ok: false, refusal: NO });
    expect(width(project)).toBe(before);
  });

  it("stops waiting for another write when the call is stopped", async () => {
    const before = width(project);
    const stop = new AbortController();
    await withWriteLock(project, async () => {
      const waiting = edit({
        signal: stop.signal,
        allowed: async () => {
          setImmediate(() => stop.abort());
          return null;
        },
      });
      await expect(waiting).rejects.toThrow(/abort/i);
    });
    expect(width(project)).toBe(before);
  });

  it("doesn't write through a link out of the project", async () => {
    // a file link needs a right on Windows that not everyone has: there the folder's is enough
    const name = process.platform === "win32" ? ".kinetic" : "project.json";
    mkdirSync(join(other, ".kinetic"), { recursive: true });
    const before = width(other);
    rmSync(join(project, name), { recursive: true, force: true });
    symlinkSync(join(other, name), join(project, name), "junction");
    expect(await edit()).toMatchObject({ ok: false, refusal: { code: "project.linksOut" } });
    expect(width(other)).toBe(before);
  });
});

describe("exporting", () => {
  it("exports into the project, with the call's own signal", async () => {
    const { signal } = new AbortController();
    expect(await exported({ signal })).toEqual({ problems: [], clipErrors: [] });
    const [loaded, file, , given] = host.exportMp4.mock.calls[0] ?? [];
    expect(loaded?.dir).toBe(project);
    expect(file).toBe(join(project, "a.mp4"));
    expect(given).toBe(signal);
  });

  it("starts nothing outside the project, in another one, or on a no", async () => {
    expect(await exported({}, "../a.mp4")).toMatchObject({ code: "path.outside" });
    expect(await exported({}, "a.mp4", other)).toMatchObject({ code: "project.notReachable" });
    expect(await exported({ allowed: async () => NO })).toEqual(NO);
    renameSync(project, join(base, "moved"));
    expect(await exported()).toMatchObject({ code: "project.gone" });
    expect(host.exportMp4).not.toHaveBeenCalled();
  });
});
