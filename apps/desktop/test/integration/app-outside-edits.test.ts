/**
 * Outside edits in the real app (plan Task 19, Review Focus 2): the app's own writes and another
 * program's saves of project.json, interleaved. Each of the app's writes is one `you` entry and
 * never an outside one; each outside save reaches the history (alone or with the next), touches
 * only what that program changed, and nothing is lost. Run under load by
 * `test:integration:stress` (the reloads then land anywhere among the writes).
 */
import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOperationContext, migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { REAL_IO, renameWithRetry } from "../../src/main/atomic-file.js";
import { applyCalls } from "../../src/main/cli-apply.js";
import { keepRevision } from "../../src/main/revisions.js";
import { listSnapshots } from "../../src/main/snapshots.js";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type AppHarness, launchApp, OPEN_WAIT_MS, slowWritesMs } from "./app-harness.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir, runCli } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const OWN = "test.own.n";

/** A copy of hello-short (upgraded to the current format, with the app's pref), opened in a fresh window;
    its project.json path, document and bytes as opened. */
async function openCopy(
  size?: [number, number],
  beforeOpen?: (a: AppHarness) => Promise<void>,
): Promise<{
  file: string;
  doc: { prefs: Record<string, number> };
  original: Buffer;
  a: AppHarness;
}> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-outside-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const v2 = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v2) throw new Error(v2.problem.message);
  // the app's pref there from the start, so each of its writes changes that one value
  const doc = JSON.parse(v2.text);
  doc.prefs = { [OWN]: -1 };
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  const original = readFileSync(file);
  app = await launchApp({ size: size ?? [1280, 800] });
  if (size) await verifyEditingSize(app, size);
  await beforeOpen?.(app);
  await app.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  return { file, doc, original, a: app };
}

/**
 * Another program's save, as editors make it: the whole document written to a temp file, renamed
 * into place, again for a moment while the target is busy (Windows: a scanner or the indexer
 * holding the file the app just wrote; editors retry as the app's own writes do). The test keeps
 * the document itself (the app's own value in it as the app wrote it), so nothing reads the file
 * while the app may be writing it.
 */
async function saveOutside(file: string, doc: object): Promise<void> {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(doc, null, 2)}\n`);
  await renameWithRetry(REAL_IO, `${file}.tmp`, file);
}

type Seen = {
  by: string;
  track: string;
  title?: string;
  request?: string;
  touched: { path: string[] }[];
  done: boolean;
  seq: number;
};
const ENTRIES = "window.__kineticTest.history.entries()";
const ROUNDS = 12;
/**
 * The first test's bound: the runner's, plus what its ROUNDS project writes, one after another,
 * add in the slow-disk mode (KINETIC_SLOW_IO, which the launch checks the app takes).
 */
const ROUNDS_TIMEOUT_MS =
  INTEGRATION_TIMEOUT_MS + slowWritesMs(ROUNDS, Number(process.env.KINETIC_SLOW_IO || 0));

describe("outside edits", () => {
  it(
    "own write never becomes an outside entry under load",
    async () => {
      const { file, doc, a } = await openCopy();
      for (let i = 0; i < ROUNDS; i++) {
        // the app's write has landed when its answer comes; the outside save follows at once,
        // before the reload the write asked for, or after it, as the load decides
        await a.ui(
          `window.__kineticTest.history.applyBatch([{ type: "setProjectPref", payload: { id: ${JSON.stringify(OWN)}, value: ${i} } }], { by: "you" })`,
        );
        doc.prefs[OWN] = i;
        doc.prefs[`test.outside.k${i}`] = i;
        await saveOutside(file, doc);
      }
      const keys = Array.from({ length: ROUNDS }, (_, i) => `test.outside.k${i}`);
      // every outside save reaches the history: the last one with the reload its watch asks for
      await a.waitFor(
        `${ENTRIES}.filter((e) => e.by === "outside").flatMap((e) => e.touched.map((t) => t.path[1])).includes(${JSON.stringify(keys.at(-1))})`,
        { label: "the last outside save in the history", timeoutMs: 30_000 },
      );
      await a.whenSettled();
      const seen = (await a.ui(ENTRIES)) as Seen[];
      const mine = seen.filter((e) => e.by === "you");
      const theirs = seen.filter((e) => e.by === "outside");
      expect(mine).toHaveLength(ROUNDS);
      expect(mine.every((e) => e.track === "you")).toBe(true);
      expect(mine.flatMap((e) => e.touched)).toEqual(
        Array.from({ length: ROUNDS }, () => ({ path: ["prefs", OWN] })),
      );
      expect(theirs.every((e) => e.track === "others")).toBe(true);
      expect(theirs.length).toBeGreaterThan(0);
      expect(theirs.length).toBeLessThanOrEqual(ROUNDS);
      // only what the other program changed, each of its saves once, none of the app's writes
      expect(theirs.flatMap((e) => e.touched.map((t) => t.path.join("."))).sort()).toEqual(
        keys.map((k) => `prefs.${k}`).sort(),
      );
      const prefs = JSON.parse(readFileSync(file, "utf8")).prefs;
      expect(prefs[OWN]).toBe(ROUNDS - 1);
      for (const [i, k] of keys.entries()) expect(prefs[k]).toBe(i);
    },
    ROUNDS_TIMEOUT_MS,
  );

  it("kinetic apply with the project open is one entry of its agent on others, which Undo takes back", async () => {
    const { file, original, a } = await openCopy();
    await a.whenSettled();
    const dir = mkdtempSync(join(tmpdir(), "kinetic-apply-"));
    temps.push(dir);
    const batch = join(dir, "batch.json");
    writeFileSync(
      batch,
      JSON.stringify({
        label: "Name the chart",
        calls: [
          { type: "setClipMeta", payload: { clip: "chart", name: "Chart" } },
          { type: "setProjectPref", payload: { id: "test.cli.applied", value: 1 } },
        ],
      }),
    );
    const r = await runCli(["apply", join(file, ".."), batch, "--as", "Claude", "--json"], {
      cwd: dir,
      env: { KINETIC_DIAGNOSTICS_DIR: join(dir, "diagnostics") },
    });
    expect(r.code, r.stderr).toBe(0);
    await a.waitFor(`${ENTRIES}.some((e) => e.by === "agent:Claude")`, {
      label: "the agent's entry",
      timeoutMs: 30_000,
    });
    await a.whenSettled();
    const seen = (await a.ui(ENTRIES)) as Seen[];
    // the agent's, by name, on the others track: never another program's save
    expect(seen.filter((e) => e.by === "outside")).toEqual([]);
    const theirs = seen.filter((e) => e.by === "agent:Claude");
    expect(theirs).toHaveLength(1);
    expect(theirs[0]).toMatchObject({ track: "others", title: "Name the chart" });
    expect(theirs[0]?.touched.map((t) => t.path.join(".")).sort()).toEqual(
      ["name", "prefs.test.cli.applied"].sort(),
    );
    await a.ui("window.__kineticTest.history.undo('others')");
    await a.whenSettled();
    expect(readFileSync(file).equals(original)).toBe(true);
  });

  it("Redo Agent Change after Undo puts a three-step request back byte for byte in one write", async () => {
    const { file, a } = await openCopy();
    await a.whenSettled();
    const dir = mkdtempSync(join(tmpdir(), "kinetic-apply-"));
    temps.push(dir);
    const env = { KINETIC_DIAGNOSTICS_DIR: join(dir, "diagnostics") };
    const project = join(file, "..");
    /** The agent's workflow: one read, then each step of the request (`docs/guide/ax.md`). */
    const step = async (value: number, ...base: string[]) => {
      const batch = join(dir, `batch-${value}.json`);
      const calls = [1, 2, 3]
        .filter((n) => n === value || value > 3)
        .map((n) => ({ type: "setProjectPref", payload: { id: `test.req.step${n}`, value } }));
      writeFileSync(batch, JSON.stringify({ label: `Step ${value}`, calls }));
      const as = ["--as", "Claude", "--request", "req-1", "--json"];
      return runCli(["apply", project, batch, ...base, ...as], { cwd: dir, env });
    };
    const read = await runCli(["inspect", project, "--json"], { cwd: dir, env });
    expect(read.code, read.stderr).toBe(0);
    const { revision } = JSON.parse(read.stdout) as { revision: string };
    for (let i = 1; i <= 3; i++) {
      const r = await step(i, ...(i === 1 ? ["--base", revision] : []));
      expect(r.code, r.stderr).toBe(0);
      await a.waitFor(`${ENTRIES}.filter((e) => e.by === "agent:Claude").length === ${i}`, {
        label: `the agent's step ${i}`,
        timeoutMs: 30_000,
      });
    }
    await a.whenSettled();
    const applied = readFileSync(file);
    const agent = async () =>
      ((await a.ui(ENTRIES)) as Seen[]).filter((e) => e.by === "agent:Claude");
    expect(new Set((await agent()).map((e) => e.seq)).size).toBe(3);
    await a.ui("window.__kineticTest.history.undo('others')");
    await a.whenSettled();
    expect((await agent()).every((e) => !e.done)).toBe(true);
    await a.ui("window.__kineticTest.history.redo('others')");
    await a.whenSettled();
    const redone = await agent();
    expect(redone.every((e) => e.done)).toBe(true);
    // one write: every step redone by the same one
    expect(new Set(redone.map((e) => e.seq)).size).toBe(1);
    expect(readFileSync(file).equals(applied)).toBe(true);
    // a value changed since by someone else is kept: the request's next step is refused whole
    const doc = JSON.parse(applied.toString("utf8"));
    await saveOutside(file, { ...doc, prefs: { ...doc.prefs, "test.req.step2": 99 } });
    await a.whenSettled();
    const kept = readFileSync(file);
    const refused = await step(4);
    await a.whenSettled();
    expect(refused.code).not.toBe(0);
    expect(refused.stdout + refused.stderr).toContain("conflict.changedSince");
    expect(readFileSync(file).equals(kept)).toBe(true);
  });

  it("agents' writes the app sees at one look are theirs, and Undo Agent Change takes back the last request only (#398)", async () => {
    const { file, original, a } = await openCopy();
    await a.whenSettled();
    const project = join(file, "..");
    // made in a copy, then put in place by one rename: the app looks once, after all of them
    const dir = mkdtempSync(join(tmpdir(), "kinetic-run-"));
    temps.push(dir);
    const copy = join(dir, "copy");
    cpSync(project, copy, { recursive: true });
    const at = join(copy, "project.json");
    const step = async (agent: string, request: string, n: number, base: string) => {
      const r = await applyCalls(
        copy,
        [{ type: "setProjectPref", payload: { id: `test.run.step${n}`, value: n } }],
        createOperationContext(),
        {},
        undefined,
        { agent, request, base },
      );
      if (!r.ok || r.revision === null) throw new Error(`step ${n} was not written`);
      return r.revision;
    };
    let base = await step("Other", "r-1", 1, await keepRevision(copy, original));
    const other = join(dir, "other.json");
    copyFileSync(at, other);
    base = await step("Claude", "r-2", 2, base);
    await step("Claude", "r-2", 3, base);
    for (const name of ["revisions", "agent-write.json"])
      cpSync(join(copy, ".kinetic", name), join(project, ".kinetic", name), { recursive: true });
    copyFileSync(at, `${file}.tmp`);
    await renameWithRetry(REAL_IO, `${file}.tmp`, file);
    await a.waitFor(`${ENTRIES}.length === 3`, { label: "the three writes" });
    await a.whenSettled();
    const seen = async () =>
      ((await a.ui(ENTRIES)) as Seen[]).map((e) => [e.by, e.request, e.done]);
    expect(await seen()).toEqual([
      ["agent:Other", "r-1", true],
      ["agent:Claude", "r-2", true],
      ["agent:Claude", "r-2", true],
    ]);
    await a.ui("window.__kineticTest.history.undo('others')");
    await a.whenSettled();
    expect((await seen()).map(([, , done]) => done)).toEqual([true, false, false]);
    expect(readFileSync(file).equals(readFileSync(other))).toBe(true);
  });

  it("two steps of one request at once both land, as the agent's request (#398)", async () => {
    const { file, original, a } = await openCopy();
    await a.whenSettled();
    const dir = mkdtempSync(join(tmpdir(), "kinetic-apply-"));
    temps.push(dir);
    const env = { KINETIC_DIAGNOSTICS_DIR: join(dir, "diagnostics") };
    const project = join(file, "..");
    const { revision } = JSON.parse(
      (await runCli(["inspect", project, "--json"], { cwd: dir, env })).stdout,
    ) as { revision: string };
    const done = await Promise.all(
      [1, 2].map((n) => {
        const batch = join(dir, `batch-${n}.json`);
        const call = { type: "setProjectPref", payload: { id: `test.req.step${n}`, value: n } };
        writeFileSync(batch, JSON.stringify([call]));
        const as = ["--as", "Claude", "--request", "req-1", "--base", revision, "--json"];
        return runCli(["apply", project, batch, ...as], { cwd: dir, env });
      }),
    );
    for (const r of done) expect(r.code, r.stderr).toBe(0);
    await a.waitFor(`${ENTRIES}.length === 2`, { label: "both steps" });
    await a.whenSettled();
    expect(((await a.ui(ENTRIES)) as Seen[]).map((e) => [e.by, e.request])).toEqual([
      ["agent:Claude", "req-1"],
      ["agent:Claude", "req-1"],
    ]);
    await a.ui("window.__kineticTest.history.undo('others')");
    await a.whenSettled();
    expect(readFileSync(file).equals(original)).toBe(true);
  });

  it.each(editingSizes)(
    "M3 acceptance $title outside save is one entry and Undo restores the bytes",
    async ({ size }) => {
      const { file, doc, original, a } = await openCopy(size);
      await a.whenSettled();
      await saveOutside(file, { ...doc, prefs: { ...doc.prefs, "test.outside.one": 1 } });
      await a.waitFor(`${ENTRIES}.some((e) => e.by === "outside")`, {
        label: "the outside entry",
      });
      await a.whenSettled();
      expect(await a.ui(`${ENTRIES}.filter(e => e.by === "outside").length`)).toBe(1);
      await a.ui("window.__kineticTest.history.undo('others')");
      await a.whenSettled();
      expect(readFileSync(file).equals(original)).toBe(true);
    },
  );
});

describe("the project ends while writes are under way (#283)", () => {
  const steps = (agent: string, n: number) => ({
    ids: Array.from({ length: n }, (_, i) => `test.${agent}.step${i}`),
    async run(dir: string) {
      for (const [i, id] of this.ids.entries()) {
        const call = { type: "setProjectPref", payload: { id, value: i } };
        const r = await applyCalls(dir, [call], createOperationContext(), {}, undefined, { agent });
        if (!r.ok) throw new Error(`${id} was not written: ${JSON.stringify(r.refusal)}`);
      }
    },
  });
  const leftovers = (dir: string) => [
    ...readdirSync(join(dir, ".kinetic")).filter((n) => n === "write.lock"),
    ...readdirSync(join(dir, ".kinetic", "snapshots")).filter((n) => n.startsWith(".")),
  ];

  it("a quit right after the open waits for the opening copy", async () => {
    const { file, original, a } = await openCopy(undefined, (app) =>
      app.holdWrites(true, "snapshots"),
    );
    const dir = join(file, "..");
    // the harness fails a normal-speed quit this late, once the app has exited: expected here
    const quitting = a.quit().catch((e: unknown) => {
      if (!String(e).includes("outlived the shown bound")) throw e;
    });
    // the shown bound has passed with the copy half made: the quit waits on, hidden
    await expect
      .poll(async () => (await a.endingNotes()).join("\n"), { timeout: OPEN_WAIT_MS })
      .toContain("outlived the shown bound");
    await a.holdWrites(false);
    await quitting;
    app = undefined;
    expect(leftovers(dir)).toEqual([]);
    const copies = await listSnapshots(dir);
    expect(copies).toHaveLength(1);
    const copy = join(dir, ".kinetic", "snapshots", copies[0] ?? "", "project.json");
    expect(readFileSync(copy)).toEqual(original);
  });

  it("a cleanup quit leaves the opening copy unfinished (the harness's own, not the app's)", async () => {
    const { file, a } = await openCopy(undefined, (app) => app.holdWrites(true, "snapshots"));
    app = undefined;
    // the copy is held for good: a quit that waited for it would fail at its bound
    await a.quit("cleanup");
    expect(await listSnapshots(join(file, ".."))).toEqual([]);
  });

  it.each(["close", "quit"])(
    "%s keeps your last edits and an agent's, and leaves no lock or half copy",
    async (how) => {
      const { file, a } = await openCopy();
      const dir = join(file, "..");
      // one write each for a quit: the page sends a second edit only after the first is answered,
      // and more than that outlasts the ending's shown bound on the slow disk
      const agent = steps("agent", how === "close" ? 8 : 1);
      const agentDone = agent.run(dir);
      // unanswered as the project ends
      const mine = how === "close" ? [1, 2] : [1];
      await a.ui(`(() => {
        for (const n of ${JSON.stringify(mine)})
          void window.__kineticTest.history.applyBatch([{ type: "setProjectPref",
            payload: { id: "test.mine.n" + n, value: n } }], { by: "you" });
        return 0;
      })()`);
      if (how === "close") {
        const open = () => a.ui("!!window.__kineticPreview.store.getState().project");
        // on the slow disk a close may answer that it is still saving: asked again, as a user would
        for (let i = 0; i < 4 && (await open()); i++)
          await a.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
        expect(await open()).toBe(false);
      } else {
        app = undefined;
        await a.quit();
      }
      await agentDone;
      const { prefs } = JSON.parse(readFileSync(file, "utf8"));
      for (const n of mine) expect(prefs[`test.mine.n${n}`]).toBe(n);
      for (const [i, id] of agent.ids.entries()) expect(prefs[id]).toBe(i);
      expect(leftovers(dir)).toEqual([]);
    },
  );
});
