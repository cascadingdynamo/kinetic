/** What an allowed tool acts with: each power asks again and looks at the folder again itself. */
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createOperationContext, type Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PowerHost, powersOf } from "../../src/main/mcp/powers.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Asked } from "../../src/main/mcp/tool.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const OK = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
let base: string;
let project: string;
let other: string;
let seen: SeenProjects;
beforeEach(() => {
  seen = new SeenProjects();
  base = realTempDir("kinetic-mcp-powers-");
  [project, other] = ["project", "other"].map((name) => join(base, name)) as [string, string];
  for (const dir of [project, other]) cpSync(OK, dir, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const host = { exportMp4: vi.fn<PowerHost["exportMp4"]>() };
beforeEach(() => host.exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] }));
const NO: Refusal = { code: "agentAccess.blocked", message: "No." };
const powers = (o: Partial<Asked> = {}) =>
  powersOf([project], async () => host, seen, { userDataDir: "/none", settings: [] })(
    "agent:test",
    {
      allowed: async () => null,
      signal: new AbortController().signal,
      ...o,
    },
  );

const width = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).settings.width;
/** The read id of an agent that has just looked. */
async function look(dir = project) {
  const bytes = readFileSync(join(dir, "project.json"));
  const reads = seen.of(dir);
  const read = await reads.snapshot(undefined, async () => ({ bytes }));
  if ("code" in read || !read.chain) throw new Error("not read");
  const [readId] = await reads.found(read.chain, bytes, [[]]);
  return readId;
}
const edit = async (o?: Partial<Asked>, dir = project) =>
  powers(o).editing(
    dir,
    [{ type: "updateSettings", payload: { width: 110 } }],
    createOperationContext(null),
    { readId: await look(dir) },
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

  it("needs to know what the agent has seen", async () => {
    const before = width(project);
    const calls = [{ type: "updateSettings", payload: { width: 110 } }];
    const r = await powers().editing(project, calls, createOperationContext(null), {
      readId: undefined,
    });
    expect(r).toMatchObject({ refusal: { code: "arguments.missing", field: "read_id" } });
    expect(width(project)).toBe(before);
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

  /** An edit that has been allowed and waits for another write, while `meanwhile` happens. */
  const afterWaiting = (meanwhile: () => void, allowed: Asked["allowed"] = async () => null) =>
    withWriteLock(project, async () => {
      let asked = () => {};
      const first = new Promise<void>((resolve) => {
        asked = resolve;
      });
      const waiting = edit({
        allowed: async (action) => {
          const answer = await allowed(action);
          asked();
          return answer;
        },
      });
      await first;
      meanwhile();
      return { waiting };
    }).then((r) => r.waiting);

  it("writes nothing once the user says no while it waits for another write", async () => {
    const before = width(project);
    let no: Refusal | null = null;
    const waiting = afterWaiting(
      () => {
        no = NO;
      },
      async () => no,
    );
    expect(await waiting).toMatchObject({ ok: false, refusal: NO });
    expect(width(project)).toBe(before);
  });

  it("looks at the paths again once it has waited", async () => {
    // a file link needs a right on Windows that not everyone has
    if (process.platform === "win32") return;
    const before = width(other);
    const waiting = afterWaiting(() => {
      rmSync(join(project, "project.json"));
      symlinkSync(join(other, "project.json"), join(project, "project.json"));
    });
    expect(await waiting).toMatchObject({ ok: false, refusal: { code: "project.linksOut" } });
    expect(width(other)).toBe(before);
  });

  it("passes the caller's options on, but never another agent's name or a yes of its own", async () => {
    const calls = [{ type: "updateSettings", payload: { width: 110 } }];
    const run = async (o: object, asked?: Partial<Asked>) =>
      powers(asked).editing(project, calls, createOperationContext(null), {
        readId: await look(),
        ...o,
      });
    const before = width(project);
    expect(await run({ dryRun: true })).toMatchObject({ ok: true, dryRun: true, wouldWrite: true });
    expect(width(project)).toBe(before);
    let asked = 0;
    const second = { allowed: async () => (++asked > 1 ? NO : null) };
    expect(await run({ allowed: async () => null }, second)).toMatchObject({ refusal: NO });
    expect(await run({ label: "Make it small", agent: "someone" })).toMatchObject({ ok: true });
    const note = readFileSync(join(project, ".kinetic", "agent-write.json"), "utf8");
    expect(note).toContain("Make it small");
    expect(note).toContain("agent:test");
    expect(note).not.toContain("someone");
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

  it("tells how far it is", async () => {
    host.exportMp4.mockImplementation(async (_project, _file, onProgress) => {
      onProgress?.(3, 30);
      return { problems: [], clipErrors: [] };
    });
    const told = vi.fn();
    await powers().exporting(project, "a.mp4", told);
    expect(told).toHaveBeenCalledWith(3, 30);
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
