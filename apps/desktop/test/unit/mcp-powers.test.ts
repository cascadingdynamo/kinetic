/** What an allowed tool acts with: each power asks again and looks at the folder again itself. */

import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { say } from "@kinetic/engine";
import { createOperationContext, type Refusal, refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimPartial, writeVideoChunk } from "../../src/main/export-partial.js";
import { exportFile } from "../../src/main/mcp/export-file.js";
import { type PowerHost, powersOf } from "../../src/main/mcp/powers.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Asked } from "../../src/main/mcp/tool.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { sharedTempDir } from "../helpers/shared-temp-dir.js";

const freshDir = sharedTempDir("kinetic-mcp-powers-");
const OK = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
let base: string;
let project: string;
let other: string;
let seen: SeenProjects;
beforeEach(() => {
  seen = new SeenProjects();
  base = freshDir();
  [project, other] = ["project", "other"].map((name) => join(base, name)) as [string, string];
  for (const dir of [project, other]) cpSync(OK, dir, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const host = {
  exportMp4: vi.fn<PowerHost["exportMp4"]>(),
  checkExport: async () => ({ software: false }),
};
beforeEach(() => {
  host.exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
});
const NO: Refusal = { code: "agentAccess.blocked", message: say`No.` };
const NO_SETTINGS = { userDataDir: "/none", settings: [] };
const powers = (o: Partial<Asked> = {}) =>
  powersOf(
    [project],
    async () => host,
    seen,
    NO_SETTINGS,
  )("agent:test", {
    categories: [],
    allowed: async () => null,
    signal: new AbortController().signal,
    ...o,
  });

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
  powers(o).exporting(dir, file, {});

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
    expect(await exported({ signal })).toEqual({
      seconds: 1,
      warnings: [],
      sound: null,
      problems: [],
      clipErrors: [],
    });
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
    await powers().exporting(project, "a.mp4", { onProgress: told });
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

describe("the file an export may write", () => {
  const OUTSIDE = { categories: ["exporting", "outsideFiles"] } as const;
  const VIDEO = Buffer.from("a new video");
  const SAVED = { seconds: 1, warnings: [], sound: null, problems: [], clipErrors: [] };
  /** What happens while the video renders. */
  let meanwhile = async () => {};
  beforeEach(() => {
    meanwhile = async () => {};
    host.exportMp4.mockImplementation(async (_project, out, _onProgress, signal, beforeRename) => {
      const claimed = await claimPartial(out, beforeRename ? { beforeRename } : {});
      try {
        await meanwhile();
        signal?.throwIfAborted();
        await writeVideoChunk(claimed.handle, 0, VIDEO, 0);
        await claimed.finish(out);
      } catch (e) {
        await claimed.discard();
        throw e;
      }
      return { problems: [], clipErrors: [] };
    });
  });
  const server = (platform = process.platform) =>
    powersOf([project], async () => host, seen, NO_SETTINGS, platform);
  type Server = ReturnType<typeof server>;
  let its: Server;
  beforeEach(() => {
    its = server();
  });
  const save = (
    file: string,
    o: { overwrite?: boolean } = {},
    asked: Partial<Asked> = {},
    by = its,
  ) =>
    by("agent:test", {
      categories: ["exporting"],
      allowed: async () => null,
      signal: new AbortController().signal,
      ...asked,
    }).exporting(project, file, o);
  const put = (file: string, text = "the user's") => {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  };
  const read = (file: string) => readFileSync(join(project, file), "utf8");
  /** The project uses `path` as an asset. */
  const uses = (path: string) => {
    const file = join(project, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.assets = [{ id: "v", type: "video", path }];
    writeFileSync(file, JSON.stringify(doc));
  };
  const partials = (dir = project) => readdirSync(dir).filter((n) => n.includes(".partial"));

  it.each(["project.json", "a.mov", "a", "a.mp4.txt", "", ".", "components"])(
    "must end in .mp4, and the refusal gives one that does: %j",
    async (name) => {
      const before = read("project.json");
      const r = await save(name, { overwrite: true });
      expect(r).toMatchObject({ code: "export.notMp4", field: "out_file" });
      const [valid] = (r as { accepted: string[] }).accepted;
      expect(valid).toMatch(/[^/]\.mp4$/);
      expect(await save(valid as string)).toEqual(SAVED);
      expect(read("project.json")).toBe(before);
    },
  );

  it("is never one the project uses, however it is spelled, also with overwrite", async () => {
    put("assets/Clip é.mp4");
    put("other/real.mp4");
    linkSync(join(project, "assets/Clip é.mp4"), join(project, "hard.mp4"));
    const spellings = ["assets/Clip é.mp4", "assets/../assets/Clip é.mp4", "hard.mp4"];
    uses("assets/Clip é.mp4");
    // a folder of its own where letter case counts, as on Linux
    if (existsSync(join(project, "ASSETS"))) spellings.push("ASSETS/CLIP É.MP4");
    for (const name of [...spellings, "assets/CLIP É.MP4", "assets/Clip e\u0301.mp4"])
      expect(await save(name, { overwrite: true }), name).toMatchObject({ code: "export.inUse" });
    // one that is missing would be taken for the project's own
    uses("assets/lost.mp4");
    expect(await save("assets/Lost.mp4", { overwrite: true })).toMatchObject({
      code: "export.inUse",
    });
    if (process.platform !== "win32") {
      symlinkSync(join(project, "other/real.mp4"), join(project, "assets/link.mp4"));
      uses("assets/link.mp4");
      for (const name of ["assets/link.mp4", "other/real.mp4"])
        expect(await save(name, { overwrite: true }), name).toMatchObject({ code: "export.inUse" });
    }
    expect(host.exportMp4).not.toHaveBeenCalled();
  });

  it("is never in Kinetic's own folder, nor one that a component uses, under no name", async () => {
    put(".kinetic/old.mp4");
    put("components/intro.mp4");
    linkSync(join(project, "components/intro.mp4"), join(project, "second.mp4"));
    for (const name of [
      ".kinetic/new.mp4",
      ".kinetic/old.mp4",
      "components/intro.mp4",
      "second.mp4",
    ]) {
      const r = await save(name, { overwrite: true });
      expect(r, name).toMatchObject({ code: "export.inUse", accepted: [expect.any(String)] });
      // the guard's own words are for a person, with the path
      expect((r as Refusal).message, name).not.toContain(project);
    }
    const [free] = ((await save(".kinetic/new.mp4")) as { accepted: string[] }).accepted;
    expect(await save(free as string)).toEqual(SAVED);
    expect(read("components/intro.mp4")).toBe("the user's");
  });

  it("is no file that is there, without overwrite; a free name is given", async () => {
    put("out/a.mp4");
    put("out/a-2.mp4");
    const r = await save("out/a.mp4");
    expect(r).toMatchObject({ code: "export.exists", accepted: ["out/a-3.mp4"] });
    expect(await save("out/a-3.mp4")).toEqual(SAVED);
    expect(read("out/a-3.mp4")).toBe(String(VIDEO));
    expect(read("out/a.mp4")).toBe("the user's");
  });

  it.skipIf(process.platform === "win32")(
    "skips a name reserved through an asset link when suggesting a free name",
    async () => {
      put("out.mp4");
      put(".kinetic/out.mp4");
      symlinkSync("out-2.mp4", join(project, "reference.mp4"));
      uses("reference.mp4");
      for (const [name, code] of [
        ["out.mp4", "export.exists"],
        [".kinetic/out.mp4", "export.inUse"],
      ] as const) {
        expect(await save(name)).toMatchObject({ code, accepted: ["out-3.mp4"] });
      }
      expect(await save("out-3.mp4")).toEqual(SAVED);
      expect(existsSync(join(project, "out-2.mp4"))).toBe(false);
    },
  );

  it.skipIf(process.platform === "win32")(
    "checks the suggestion beside the name given",
    async () => {
      put("other/movie.mp4");
      symlinkSync("other/movie.mp4", join(project, "out.mp4"));
      put("out-2.mp4");
      expect(await save("out.mp4")).toMatchObject({
        code: "export.exists",
        accepted: ["out-3.mp4"],
      });
      expect(await save("out-3.mp4")).toEqual(SAVED);
    },
  );

  it("stops looking for alternatives when the numbered names are taken", async () => {
    put("out.mp4");
    put(".kinetic/out.mp4");
    for (let n = 2; n <= 100; n++) put(`out-${n}.mp4`);
    for (const [name, overwrite, code] of [
      ["out.mp4", false, "export.exists"],
      ["out.mp4", true, "export.notYours"],
      [".kinetic/out.mp4", false, "export.inUse"],
    ] as const) {
      const r = (await save(name, { overwrite })) as Refusal;
      expect(r.code).toBe(code);
      expect(r).not.toHaveProperty("accepted");
      expect(r).not.toHaveProperty("fix", expect.stringContaining("listed"));
      expect(refusalLint(r, ["out_file"])).toEqual({ hard: [], defaults: [] });
    }
  });

  it("with overwrite only one this server made and nobody changed since", async () => {
    put("a.mp4");
    expect(await save("a.mp4", { overwrite: true })).toMatchObject({
      code: "export.notYours",
      accepted: ["a-2.mp4"],
    });
    expect(read("a.mp4")).toBe("the user's");

    await save("b.mp4");
    expect(await save("b.mp4")).toMatchObject({ code: "export.exists" });
    expect(await save("b.mp4", { overwrite: true })).toEqual(SAVED);
    expect(await save("b.mp4", { overwrite: true })).toEqual(SAVED);
    writeFileSync(join(project, "b.mp4"), "cut by you");
    expect(await save("b.mp4", { overwrite: true })).toMatchObject({ code: "export.notYours" });
    expect(read("b.mp4")).toBe("cut by you");

    // after a restart it doesn't know its own any more
    await save("c.mp4");
    expect(await save("c.mp4", { overwrite: true }, {}, server())).toMatchObject({
      code: "export.notYours",
    });
  });

  it.each(["dev", "ino", "size", "mtimeNs", "ctimeNs", "birthtimeNs"] as const)(
    "compares the %s of its own",
    async (key) => {
      put("a.mp4");
      const file = join(project, "a.mp4");
      const now = lstatSync(file, { bigint: true });
      const look = (as: typeof now) =>
        exportFile(project, "a.mp4", {
          outside: false,
          overwrite: true,
          made: new Map([[file, as]]),
          json: {},
        });
      expect(await look(now)).toEqual({ file, as: "replace" });
      expect(await look({ ...now, [key]: now[key] + 1n } as typeof now)).toMatchObject({
        code: "export.notYours",
      });
    },
  );

  it("sees a change to its own made while it checks which files the project uses", async () => {
    put("a.mp4");
    const file = join(project, "a.mp4");
    const made = new Map([[file, lstatSync(file, { bigint: true })]]);
    const json = {
      get assets() {
        put("a.mp4", "cut by you");
        return [];
      },
    };
    expect(
      await exportFile(project, "a.mp4", { outside: false, overwrite: true, made, json }),
    ).toMatchObject({ code: "export.notYours" });
    expect(read("a.mp4")).toBe("cut by you");
  });

  describe("with its second name left behind", () => {
    const EDIT = "AN EDIT, as".padEnd(VIDEO.length).slice(0, VIDEO.length);
    let file: string;
    /** Runs while the render window starts. */
    let starting = () => {};
    beforeEach(async () => {
      file = join(project, "a.mp4");
      starting = () => {};
      its = powersOf(
        [project],
        async () => {
          starting();
          return host;
        },
        seen,
        NO_SETTINGS,
      );
      host.exportMp4.mockImplementationOnce(async (_project, out) => {
        writeFileSync(out, VIDEO);
        // whole seconds, so it can be put back to the nanosecond
        utimesSync(out, 1_700_000_000, 1_700_000_000);
        linkSync(out, `${out}.partial`);
        return { problems: [], clipErrors: [] };
      });
      await save("a.mp4");
    });

    it("is known as its own again", async () => {
      expect(await save("a.mp4", { overwrite: true })).toEqual(SAVED);
      expect(partials()).toEqual([]);
    });

    const edits: [string, () => void][] = [
      ["an edit", () => writeFileSync(file, EDIT)],
      [
        "an edit with its time put back",
        () => {
          writeFileSync(file, EDIT);
          utimesSync(file, 1_700_000_000, 1_700_000_000);
        },
      ],
      [
        "another file under both names",
        () => {
          rmSync(file);
          rmSync(`${file}.partial`);
          writeFileSync(file, EDIT);
          linkSync(file, `${file}.partial`);
        },
      ],
    ];
    it.each(edits)("keeps %s made while the render window starts", async (_, edit) => {
      starting = edit;
      expect(await save("a.mp4", { overwrite: true })).toMatchObject({ code: "export.notYours" });
      expect(read("a.mp4")).toBe(EDIT);
    });

    it.each(edits)("keeps %s made while the setting is read", async (_, edit) => {
      let reads = 0;
      const allowed = async () => {
        if (++reads === 1) edit();
        return null;
      };
      expect(await save("a.mp4", { overwrite: true }, { allowed })).toMatchObject({
        code: "export.notYours",
      });
      expect(read("a.mp4")).toBe(EDIT);
    });
  });

  it("never replaces a file made after the last look", async () => {
    let looks = 0;
    const allowed = async () => {
      // the last look's last step
      if (++looks === 2) put("a.mp4");
      return null;
    };
    expect(await save("a.mp4", { overwrite: true }, { allowed })).toMatchObject({
      code: "export.notYours",
    });
    expect(read("a.mp4")).toBe("the user's");
    expect(partials()).toEqual([]);
  });

  it("isn't put there while project.json can't be read: it may have become an asset", async () => {
    await save("a.mp4");
    meanwhile = async () => writeFileSync(join(project, "project.json"), "{");
    const before = lstatSync(join(project, "a.mp4"));
    expect(await save("a.mp4", { overwrite: true })).toMatchObject({ code: "export.blocked" });
    expect(lstatSync(join(project, "a.mp4")).ino).toBe(before.ino);
    expect(partials()).toEqual([]);
  });

  it("needs its folder, also outside", async () => {
    expect(await save("new/a.mp4")).toMatchObject({ code: "export.noFolder", field: "out_file" });
    const gone = join(base, "gone", "a.mp4");
    expect(await save(gone, {}, OUTSIDE)).toMatchObject({ code: "export.noFolder" });
    expect(host.exportMp4).not.toHaveBeenCalled();
  });

  it("may lie outside once that was allowed, by the same rules", async () => {
    const out = join(base, "a.mp4");
    expect(await save(out, {}, OUTSIDE)).toEqual(SAVED);
    expect(readFileSync(out)).toEqual(VIDEO);
    expect(await save("../a.mp4", {}, OUTSIDE)).toMatchObject({ code: "export.exists" });
    writeFileSync(out, "the user's");
    expect(await save(out, { overwrite: true }, OUTSIDE)).toMatchObject({
      code: "export.notYours",
      accepted: [join(base, "a-2.mp4")],
    });
    expect(readFileSync(out, "utf8")).toBe("the user's");
    expect(await save(join(base, "b.mp4"))).toMatchObject({ code: "path.outside" });
  });

  it("isn't reached by a link to nothing", async () => {
    if (process.platform === "win32") return;
    symlinkSync(join(base, "nowhere.mp4"), join(base, "link.mp4"));
    expect(await save("../link.mp4", { overwrite: true }, OUTSIDE)).toMatchObject({
      code: "export.notYours",
    });
    expect(existsSync(join(base, "nowhere.mp4"))).toBe(false);
  });

  it("is looked at again right before it is put there", async () => {
    for (const [change, code] of [
      [() => put("a.mp4"), "export.exists"],
      [() => uses("a.mp4"), "export.inUse"],
    ] as const) {
      meanwhile = async () => change();
      expect(await save("a.mp4")).toMatchObject({ code });
      expect(partials()).toEqual([]);
      rmSync(join(project, "a.mp4"), { force: true });
    }
    meanwhile = async () => {};
    await save("b.mp4");
    meanwhile = async () => put("b.mp4", "changed by the user");
    expect(await save("b.mp4", { overwrite: true })).toMatchObject({ code: "export.notYours" });
    expect(read("b.mp4")).toBe("changed by the user");
  });

  it("isn't put anywhere else when its folder is swapped for a link meanwhile", async () => {
    if (process.platform === "win32") return;
    mkdirSync(join(project, "out"));
    meanwhile = async () => {
      renameSync(join(project, "out"), join(project, "moved"));
      symlinkSync(join(project, "moved"), join(project, "out"));
    };
    expect(await save("out/a.mp4")).toMatchObject({ code: "export.cannotWrite" });
    expect(readdirSync(join(project, "moved"))).toEqual([]);
  });

  it("isn't written once the user said no while it rendered", async () => {
    let no: Refusal | null = null;
    meanwhile = async () => {
      no = NO;
    };
    expect(await save("a.mp4", {}, { allowed: async () => no })).toEqual(NO);
    expect(existsSync(join(project, "a.mp4"))).toBe(false);
    expect(partials()).toEqual([]);
  });

  it("isn't written when the call is stopped, and nothing is left", async () => {
    const stop = new AbortController();
    meanwhile = async () => stop.abort();
    await expect(save("a.mp4", {}, { signal: stop.signal })).rejects.toThrow(/abort/i);
    expect(existsSync(join(project, "a.mp4"))).toBe(false);
    expect(partials()).toEqual([]);
  });

  it("says in a refusal why there is no video", async () => {
    const named = (name: string, message: string) => Object.assign(new Error(message), { name });
    const full = Object.assign(new Error("ENOSPC: no space"), { code: "ENOSPC", syscall: "write" });
    for (const [error, code] of [
      [named("NothingToExportError", "nothing to export"), "export.nothing"],
      [named("RenderBlockedError", "The project cannot be rendered"), "export.blocked"],
      [new Error("cannot write /a.mp4: the folder is not writable"), "export.cannotWrite"],
      [full, "export.cannotWrite"],
    ] as const) {
      host.exportMp4.mockRejectedValueOnce(error);
      const r = (await save("a.mp4")) as Refusal & { fix: string };
      expect(r).toMatchObject({ code });
      if (code === "export.cannotWrite") {
        expect(r.message).not.toContain("/");
        expect(r.message).toMatch(/name not too long.*no other export or file in the way/);
        expect(r.fix).toContain("project and output folders");
        expect(r.fix).toMatch(/if .*name .*taken.*another/i);
        expect(r.fix).not.toMatch(/delete|move|rename/i);
      }
    }
    host.exportMp4.mockRejectedValueOnce(new Error("a fault of Kinetic's"));
    await expect(save("a.mp4")).rejects.toThrow("a fault of Kinetic's");
  });

  it("on Windows is no stream, no device, and no name Windows changes", async () => {
    const windows = server("win32");
    for (const name of [
      "project.json:a.mp4",
      "NUL.mp4",
      "com1.x.mp4",
      "CON .mp4",
      "aux/a.mp4",
      "out./a.mp4",
      "out /a.mp4",
    ])
      expect(await save(name, {}, {}, windows), name).toMatchObject({ code: "export.badName" });
    expect(host.exportMp4).not.toHaveBeenCalled();
    if (process.platform !== "win32")
      expect(await save("NUL.mp4", {}, {}, server("linux"))).toEqual(SAVED);
  });

  it.each(["win32", "linux", "darwin"] as const)("on %s is no name with a NUL", async (system) => {
    expect(await save("a\0.mp4", {}, {}, server(system))).toMatchObject({
      code: "export.badName",
      message: expect.not.stringContaining("\0"),
    });
  });
});
