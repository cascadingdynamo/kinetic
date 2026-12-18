/**
 * Request ledgers (#248): `kinetic apply --request <id>` keeps, per agent and request, the revision
 * its last step left, what others changed since its read and the revisions it knows, in
 * `.kinetic/requests/<agent>/<id>.json`. Agent names and ids may hold ".." ":" and spaces, so
 * neither is ever a path part as given; nothing is read or written through a link.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type RequestLedger,
  readRequest,
  recordRequest,
  stageRequestStep,
} from "../../src/main/agent-requests.js";

const dirs: string[] = [];
const project = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-requests-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ledger: RequestLedger = {
  last: "fedcba9876543210",
  known: ["0123456789abcdef", "fedcba9876543210"],
  theirs: [{ clip: "title", path: ["props", "text"] }, { file: "components/a.tsx" }],
};
const requests = (dir: string) => join(dir, ".kinetic", "requests");

describe("request ledgers", () => {
  it("a recorded ledger reads back; another request or agent has none", async () => {
    const dir = project();
    await recordRequest(dir, "Claude", "r-1", ledger);
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(ledger);
    expect(await readRequest(dir, "Claude", "r-2")).toBeNull();
    expect(await readRequest(dir, "Other", "r-1")).toBeNull();
  });

  it("a pending step never exposes a proposed revision, including one left by an older version", async () => {
    const dir = project();
    const proposed = { ...ledger, last: "0123456789abcdef" };
    await recordRequest(dir, "Claude", "r-1", ledger);
    const finish = await stageRequestStep(dir, "Claude", "r-1", proposed, {});
    const blocked = { last: null, known: [], theirs: [] };
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(blocked);
    await finish(false);
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(ledger);
    await recordRequest(dir, "Claude", "r-1", { ...proposed, time: Number.MAX_SAFE_INTEGER });
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(blocked);
  });

  it("a new step cannot replace a marker left by an interrupted step", async () => {
    const dir = project();
    await recordRequest(dir, "Claude", "r-1", ledger);
    const pending = { last: null, known: [], theirs: [], time: 1_765_900_000_000 };
    await recordRequest(dir, "Claude", "r-1", pending);
    await expect(stageRequestStep(dir, "Claude", "r-1", ledger, {})).rejects.toThrow();
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(pending);
  });

  it("pruning a marker never exposes an older request whose deletion failed", async () => {
    const dir = project();
    await recordRequest(dir, "Claude", "r-1", ledger);
    await stageRequestStep(dir, "Claude", "r-1", ledger, {});
    const folder = join(requests(dir), Buffer.from("Claude").toString("hex"));
    const old = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
    for (const name of readdirSync(folder)) utimesSync(join(folder, name), old, old);
    await recordRequest(dir, "Claude", "r-new", ledger, {
      unlink: async (path) => {
        if (path.endsWith(".json")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        rmSync(path);
      },
    });
    expect(await readRequest(dir, "Claude", "r-1")).toMatchObject({ last: null });
  });

  it("a ledger holds read ids beside bare revisions, so one from before read ids still reads", async () => {
    const dir = project();
    // as written before read ids: bare revisions only
    const old = { ...ledger, refusedAt: "0123456789abcdef" };
    await recordRequest(dir, "Claude", "r-old", old);
    expect(await readRequest(dir, "Claude", "r-old")).toEqual(old);
    const ids = {
      ...ledger,
      time: 1_765_900_000_000,
      known: [...ledger.known, "0123456789abcdef-019b24a1c3ff0a1"],
    };
    await recordRequest(dir, "Claude", "r-1", ids);
    expect(await readRequest(dir, "Claude", "r-1")).toEqual(ids);
  });

  it('"..", ":" and spaces never make a path: agent and id stay inside the requests folder', async () => {
    const dir = project();
    for (const [agent, id] of [
      ["..", ".."],
      ["a:b", "c:d"],
      ["my agent", "my request"],
    ] as const) {
      await recordRequest(dir, agent, id, ledger);
      expect(await readRequest(dir, agent, id)).toEqual(ledger);
    }
    // nothing beside .kinetic/requests: only hex names, three agent folders
    expect(readdirSync(join(dir, ".kinetic")).sort()).toEqual([".gitignore", "requests"]);
    const agents = readdirSync(requests(dir));
    expect(agents).toHaveLength(3);
    for (const a of agents) {
      expect(a).toMatch(/^[0-9a-f]+$/);
      for (const f of readdirSync(join(requests(dir), a))) expect(f).toMatch(/^[0-9a-f]+\.json$/);
    }
    // the raw names are kept inside
    const [a] = readdirSync(requests(dir)).filter((n) => Buffer.from(n, "hex").toString() === "..");
    const [f] = readdirSync(join(requests(dir), a as string));
    expect(JSON.parse(readFileSync(join(requests(dir), a as string, f as string), "utf8"))).toEqual(
      { agent: "..", id: "..", ...ledger },
    );
  });

  it("a bad id or agent is refused: written never, read as none", async () => {
    const dir = project();
    for (const [agent, id] of [
      ["Claude", "../x"],
      ["Claude", "x".repeat(65)],
      ["Claude", " x"],
      ["a/b", "r"],
    ] as const) {
      await expect(recordRequest(dir, agent, id, ledger)).rejects.toThrow();
      expect(await readRequest(dir, agent, id)).toBeNull();
    }
    expect(existsSync(requests(dir))).toBe(false);
  });

  it("a malformed ledger, or one naming another request, reads as none", async () => {
    const dir = project();
    await recordRequest(dir, "Claude", "r-1", ledger);
    const folder = join(requests(dir), Buffer.from("Claude").toString("hex"));
    const file = join(folder, `${Buffer.from("r-1").toString("hex")}.json`);
    writeFileSync(file, "{ nope");
    expect(await readRequest(dir, "Claude", "r-1")).toBeNull();
    for (const bad of [
      { last: "../x" },
      { theirs: [{}] },
      { theirs: undefined }, // a ledger from before it was kept: never read as "nothing changed"
      { known: ["../x"] },
      { known: ["0123456789abcdef-nope"] },
      { last: "0123456789abcdef-019b24a1c3ff0a1" }, // names a revision's file, never a read
      { known: undefined },
      { refusedAt: 1 },
      { time: "1" },
    ]) {
      writeFileSync(file, JSON.stringify({ ...ledger, agent: "Claude", id: "r-1", ...bad }));
      expect(await readRequest(dir, "Claude", "r-1"), JSON.stringify(bad)).toBeNull();
    }
    writeFileSync(file, JSON.stringify({ ...ledger, agent: "Claude", id: "r-2" }));
    expect(await readRequest(dir, "Claude", "r-1")).toBeNull();
  });

  it("a link in place of the requests or the agent folder is never followed", async () => {
    const dir = project();
    const outside = project();
    mkdirSync(join(dir, ".kinetic"));
    symlinkSync(outside, requests(dir), "dir");
    await expect(recordRequest(dir, "Claude", "r-1", ledger)).rejects.toThrow();
    expect(await readRequest(dir, "Claude", "r-1")).toBeNull();
    expect(readdirSync(outside)).toEqual([]);
    rmSync(requests(dir));
    mkdirSync(requests(dir));
    symlinkSync(outside, join(requests(dir), Buffer.from("Claude").toString("hex")), "dir");
    await expect(recordRequest(dir, "Claude", "r-1", ledger)).rejects.toThrow();
    expect(readdirSync(outside)).toEqual([]);
  });

  it("recording prunes ledgers older than 7 days, of any agent", async () => {
    const dir = project();
    await recordRequest(dir, "Old", "r-1", ledger);
    await recordRequest(dir, "Claude", "r-old", ledger);
    const old = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
    for (const [agent, id] of [
      ["Old", "r-1"],
      ["Claude", "r-old"],
    ] as const) {
      const hex = (s: string) => Buffer.from(s).toString("hex");
      utimesSync(join(requests(dir), hex(agent), `${hex(id)}.json`), old, old);
    }
    await recordRequest(dir, "Claude", "r-new", ledger);
    expect(await readRequest(dir, "Old", "r-1")).toBeNull();
    expect(await readRequest(dir, "Claude", "r-old")).toBeNull();
    expect(await readRequest(dir, "Claude", "r-new")).toEqual(ledger);
  });
});
