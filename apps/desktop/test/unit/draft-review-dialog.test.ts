/**
 * The draft review dialog itself (#401): what its controls do, over real drafts and main's own review
 * and write. There is no DOM here: React's hooks are replaced by a small stand-in, and the dialog's
 * elements are read and pressed as it returns them.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { discardForCreator } from "../../src/main/draft-review.js";
import type { DraftReview, ProjectBatchMeta } from "../../src/shared/bridge.js";
import { t } from "../../src/shared/strings/index.js";
import { getOverlays } from "../../src/ui/commands/overlay-registry.js";
import { registerDraftReviewOverlay } from "../../src/ui/drafts/DraftReviewDialog.js";
import { Checkbox } from "../../src/ui/look/kit/Checkbox.js";
import { Dialog } from "../../src/ui/look/kit/Dialog.js";
import { SectionList } from "../../src/ui/look/kit/SectionList.js";
import { SegmentedControl } from "../../src/ui/look/kit/SegmentedControl.js";
import { Announce } from "../../src/ui/look/kit/VisuallyHidden.js";
import {
  acceptIn,
  draftApi,
  height,
  stage,
  title,
  valuesIn,
  width,
  writeProject,
} from "../helpers/drafts.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Hook = { value?: unknown; deps?: unknown[] | undefined; clean?: (() => void) | undefined };
const page = vi.hoisted(() => ({
  hooks: [] as Hook[],
  at: 0,
  effects: [] as (() => void)[],
  project: null as unknown,
  apply: (async () => ({})) as (calls: never, o: never) => Promise<unknown>,
}));
vi.mock("react", async (original) => {
  const hook = (first: () => Hook) => (page.hooks[page.at++] ??= first());
  return {
    ...(await original<typeof import("react")>()),
    useState: (first: () => unknown) => [hook(() => ({ value: first() })).value],
    useRef: (current: unknown) => hook(() => ({ value: { current } })).value,
    useId: () => hook(() => ({ value: `id${page.at}` })).value,
    useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
    useEffect(run: () => (() => void) | undefined, deps: unknown[]) {
      const h = hook(() => ({}));
      if (h.deps && deps.every((d, i) => Object.is(d, h.deps?.[i]))) return;
      h.deps = deps;
      page.effects.push(() => {
        h.clean?.();
        h.clean = run();
      });
    },
  };
});
vi.mock("../../src/ui/store.js", async (original) => ({
  ...(await original<object>()),
  useStore: (pick: (s: unknown) => unknown) => pick({ project: page.project }),
}));
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<object>()),
  applyBatchResult: (calls: never, o: never) => page.apply(calls, o),
}));
vi.mock("../../src/ui/look/kit/confirm.js", () => ({ confirm: async () => true }));

type El = ReactElement<Record<string, unknown>>;
const tick = (ms = 0) => new Promise((done) => setTimeout(done, ms));
let dir: string;
let dirs: string[];
let open = false;
let mounted: El | null = null;
/** The last review main answered for each draft: what the page has of it. */
let reviews: Record<string, DraftReview>;
let sent: ProjectBatchMeta["draft"][];
let failing: "" | "refused" | "throws" | "list";

function unmount() {
  for (const h of page.hooks) h.clean?.();
  page.hooks = [];
  mounted = null;
}
/** Every element on screen, as React would have it now. */
function screen(): El[] {
  const overlay = getOverlays()[0]?.component as (p: object) => El | null;
  const el = overlay({ open });
  if (!el || el.type !== mounted?.type || el.key !== mounted.key) unmount();
  mounted = el;
  if (!el) return [];
  page.at = 0;
  const all: El[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) for (const each of n) walk(each);
    if (!n || typeof n !== "object" || !("props" in n)) return;
    all.push(n as El);
    for (const k of ["children", "footer", "said", "actions"]) walk((n as El).props[k]);
  };
  walk((el.type as () => El)());
  for (const run of page.effects.splice(0)) run();
  return all;
}
const marked = (name: string) => screen().find((e) => name in e.props);
const kind = (type: unknown) => screen().filter((e) => e.type === type);
/** A press as the browser gives it: a control that is off or not there takes none. */
function press(name: string) {
  const b = marked(name);
  if (b && !b.props.disabled) (b.props.onClick as () => void)();
}
const pick = (row: string) =>
  kind(SectionList).forEach((e) => {
    (e.props.onChange as (v: string) => void)(row);
  });
const picked = () => kind(SectionList)[0]?.props.value as string;
/** Each row on screen: whether it is on, whether it can be turned, and turning it. */
const rows = () =>
  kind(Checkbox).length + kind(SegmentedControl).length === 0
    ? []
    : screen()
        .filter((e) => e.type === Checkbox || e.type === SegmentedControl)
        .map(({ type, props }) => ({
          on: type === Checkbox ? !!props.checked : props.value === "agents",
          free: !props.disabled,
          turn: (on: boolean) =>
            (props.onChange as (v: unknown) => void)(
              type === Checkbox ? on : on ? "agents" : "yours",
            ),
        }));
const on = () => rows().map((r) => r.on);
/** Until every answer is on screen. */
async function settled() {
  for (let still = 0; still < 2; ) {
    await tick();
    const waits =
      marked("aria-busy")?.props["aria-busy"] === true || kind(Dialog)[0]?.props.busy === true;
    still = waits ? 0 : still + 1;
  }
}
async function reopen() {
  open = false;
  screen();
  open = true;
  screen();
  await settled();
}
const showProject = () => {
  page.project = { dir, load: { project: {} } };
};
function use(folder: string) {
  dir = folder;
  dirs.push(folder);
  writeProject(dir);
  showProject();
}

registerDraftReviewOverlay();
beforeEach(() => {
  dirs = [];
  reviews = {};
  sent = [];
  failing = "";
  use(realTempDir("kinetic-draft-dialog-"));
  const project = {
    drafts: () => (failing === "list" ? Promise.reject(new Error("ipc")) : draftApi(dir).drafts()),
    reviewDraft: async (agent: string, id: string, revision: string, choices: never[]) => {
      const r = await draftApi(dir).reviewDraft(agent, id, revision, choices);
      if (!("refusal" in r)) reviews[`${agent}/${id}`] = r;
      return r;
    },
    discardDraft: (agent: string, id: string, revision: string) =>
      draftApi(dir).discardDraft(agent, id, revision),
  };
  vi.stubGlobal("window", { kinetic: { project } });
  page.apply = async (
    calls: never,
    o: { draft: NonNullable<ProjectBatchMeta["draft"]>; ids: [] },
  ) => {
    if (failing === "throws") throw new Error("broke off");
    if (failing === "refused")
      return { ok: false, refusal: { code: "project.unsaved", message: "" } };
    sent.push(o.draft);
    const r = await acceptIn(dir, calls, o.ids, o.draft);
    if ("problem" in r)
      return { ok: false, refusal: r.refusal ?? { code: "project.write", message: "" } };
    showProject();
    return { ok: true };
  };
});
afterEach(() => {
  open = false;
  screen();
  vi.unstubAllGlobals();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const two = (value = "A") =>
  stage(dir, "a", null, title(value)).then((r) => stage(dir, "a", r, width(340)));

it("sends main the choices on screen, and writes only those", async () => {
  await two();
  await reopen();
  rows()[0]?.turn(false);
  await settled();
  expect(on()).toEqual([false, true]);
  press("data-draft-accept");
  await settled();
  expect(sent).toMatchObject([{ id: "a", choices: ["skip", null] }]);
  expect(valuesIn(dir)).toMatchObject({ text: "Hello", w: 340 });
});

it("starts over in a dialog opened again, and in another project with the same request", async () => {
  await two();
  await reopen();
  rows()[0]?.turn(false);
  await settled();
  await reopen();
  expect(on()).toEqual([true, true]);
  // Proposed over the creator's own title, then a project that has the same draft and title
  writeProject(dir, "Mine");
  await reopen();
  rows()[0]?.turn(true);
  await settled();
  expect(on()).toEqual([true, true]);
  use(realTempDir("kinetic-draft-dialog-"));
  await two();
  writeProject(dir, "Mine");
  screen();
  await settled();
  expect(on()).toEqual([false, true]);
});

it.each(["refused", "throws"] as const)(
  "keeps the draft and its choices when Accept %s",
  async (how) => {
    await two();
    await stage(dir, "b", null, title("B"));
    await reopen();
    pick("Agent/a");
    await settled();
    rows()[0]?.turn(false);
    await settled();
    failing = how;
    press("data-draft-accept");
    await settled();
    expect([picked(), on()]).toEqual(["Agent/a", [false, true]]);
    expect(marked("data-draft-error")).toBeDefined();
    failing = "";
    press("data-draft-accept");
    await settled();
    expect(valuesIn(dir)).toMatchObject({ text: "Hello", w: 340 });
  },
);

it("forgets a draft's choices once it is accepted", async () => {
  await two();
  await stage(dir, "b", null, height(5));
  await reopen();
  pick("Agent/a");
  await settled();
  rows()[0]?.turn(false);
  await settled();
  press("data-draft-accept");
  await settled();
  rmSync(join(dir, ".kinetic", "drafts"), { recursive: true });
  await stage(dir, "a", await stage(dir, "a", null, title("A")), height(7));
  // the pick reads the list again
  pick("Agent/a");
  await settled();
  expect(on()).toEqual([true, true]);
});

it("writes nothing unseen on a second press after the draft grew", async () => {
  const first = await stage(dir, "a", null, title("A"));
  await reopen();
  await stage(dir, "a", first, width(340));
  press("data-draft-accept");
  press("data-draft-accept");
  await settled();
  press("data-draft-accept");
  await settled();
  expect(valuesIn(dir)).toMatchObject({ text: "Hello" });
  expect(marked("data-draft-changed")).toBeDefined();
  // saying that they looked is another button, and it leaves the focus off Accept
  const focus = vi.fn();
  const pane = screen().find((e) => e.props.role === "tabpanel");
  (pane?.props.ref as { current: unknown }).current = { focus };
  press("data-draft-looked");
  expect(focus).toHaveBeenCalledOnce();
  expect(marked("data-draft-looked")).toBeUndefined();
  press("data-draft-accept");
  await settled();
  expect(valuesIn(dir)).toMatchObject({ text: "A", w: 340 });
});

it("lets the creator try again when the drafts didn't load", async () => {
  await two();
  failing = "list";
  await reopen();
  expect(screen().some((e) => e.props.title === t("drafts.unloaded"))).toBe(true);
  failing = "";
  press("data-draft-retry");
  await settled();
  expect(on()).toEqual([true, true]);
});

it("names the pane and says so when no draft is chosen after an accept", async () => {
  await two();
  await stage(dir, "b", null, height(5));
  await reopen();
  const said = () => kind(Announce).map((e) => e.props.children);
  expect(said()).toEqual(["", ""]);
  press("data-draft-accept");
  await settled();
  expect(picked()).toBe("");
  const pane = screen().find((e) => e.props.role === "tabpanel");
  expect(pane?.props).toMatchObject({ "aria-label": t("drafts.changes") });
  expect(said()).toEqual(["", t("drafts.pick")]);
});

/** Pseudo-random numbers from a seed, so that a failure names the run that shows it. */
function random(seed: number) {
  let s = seed;
  return (below: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * below);
  };
}

/**
 * The main rule, over random sequences. The test keeps its own account of what the creator knows of
 * each draft (`known`): what their own picks, choices and looks showed them, while nothing else had
 * changed. Whatever a press writes must be that, and exactly the changes then on.
 */
async function sequence(seed: number, count: { writes: number; looks: number; refused: number }) {
  const some = random(seed);
  let n = 0;
  const value = () => {
    n++;
    return [title(`T${n}`), width(400 + n), height(400 + n)][some(3)] as ReturnType<typeof title>;
  };
  const known: Record<string, string | undefined> = {};
  const dirty: Record<string, boolean> = {};
  const revisions: Record<string, string> = {};
  const ids = ["a", "b"];
  const grow = async (id: string) => {
    revisions[id] = await stage(dir, id, revisions[id] ?? null, value());
    dirty[id] = true;
  };
  const display = () => JSON.stringify([reviews[picked()]?.steps.map((s) => s.call), on()]);
  const idOf = () => picked().slice("Agent/".length);
  /** After the screen settled: it is known when nothing changed that it doesn't show. */
  async function account(acted = false) {
    const id = idOf();
    if (!id || !reviews[picked()]) return;
    if (known[id] === undefined || (acted && !dirty[id])) {
      known[id] = display();
      dirty[id] = false;
    }
    const now = (await listDrafts(dir)).find((d) => "id" in d && d.id === id);
    const shows = reviews[picked()]?.revision === (now as { revision?: string })?.revision;
    if (shows && known[id] === display()) dirty[id] = false;
  }
  for (const id of ids) {
    await grow(id);
    await grow(id);
  }
  await reopen();
  await account();
  for (let step = 0; step < 16; step++) {
    const id = ids[some(2)] as string;
    const what = some(12);
    if (what === 0) await grow(id);
    else if (what === 1 && revisions[id]) {
      await discardForCreator(dir, { agent: "Agent", id }, revisions[id]);
      rmSync(join(dir, ".kinetic", "drafts", ""), { recursive: true });
      for (const each of ids) {
        delete revisions[each];
        await grow(each);
        await grow(each);
      }
    } else if (what === 2 || what === 3) {
      writeProject(dir, [undefined, "Mine", "Other"][some(3)]);
      for (const each of ids) dirty[each] = true;
      // the page hears of it now, or only with its next ask
      if (what === 2) showProject();
      screen();
    } else if (what <= 6) {
      const free = rows().filter((r) => r.free);
      const row = free[some(free.length)];
      row?.turn(!row.on);
      await settled();
      await account(!!row);
    } else if (what === 7) {
      pick(`Agent/${id}`);
    } else if (what === 8) {
      if (marked("data-draft-looked")) {
        count.looks++;
        press("data-draft-looked");
        known[idOf()] = display();
      }
    } else if (what === 9 && some(3) === 0) {
      await reopen();
      for (const each of ids) delete known[each];
    } else {
      if (some(2) && marked("data-draft-looked")) {
        count.looks++;
        press("data-draft-looked");
        known[idOf()] = display();
        await account();
      }
      failing = (["", "", "", "refused", "throws"] as const)[some(5)] ?? "";
      for (let nth = 0; nth < 3; nth++) {
        const draft = idOf();
        const seen = display();
        const before = valuesIn(dir);
        const want: Record<string, unknown> = { ...before };
        const calls = reviews[picked()]?.steps.map((s) => s.call) ?? [];
        on().forEach((is, i) => {
          const p = calls[i]?.payload as { path: string[]; value: unknown };
          if (is) want[p.path[1] as string] = p.value;
        });
        const asked = sent.length;
        press("data-draft-accept");
        // the second press at once, the third once the answer is on screen
        if (nth === 0) press("data-draft-accept");
        await settled();
        failing = "";
        if (sent.length > asked) {
          if (picked() === "") {
            count.writes++;
            expect(seen, `seed ${seed}, step ${step}: unseen`).toBe(known[draft]);
            expect(valuesIn(dir), `seed ${seed}, step ${step}`).toEqual(want);
            delete known[draft];
            delete revisions[draft];
            ids[ids.indexOf(draft)] = `d${n}`;
            for (const each of ids) dirty[each] = true;
            await grow(`d${n}`);
            break;
          }
          count.refused++;
        }
        expect(valuesIn(dir), `seed ${seed}, step ${step}: refused`).toEqual(before);
        await account();
      }
    }
    await settled();
    await account();
  }
}

it("writes only what was on screen and seen, whatever happens in between", async () => {
  const count = { writes: 0, looks: 0, refused: 0 };
  const seeds = Number(process.env.KINETIC_DRAFT_SEEDS ?? 12);
  for (let seed = 1; seed <= seeds; seed++) {
    await sequence(seed, count);
    rmSync(join(dir, ".kinetic"), { recursive: true, force: true });
    writeProject(dir);
    reviews = {};
  }
  // it did write, was refused what had changed, and had something to look at
  expect(Math.min(count.writes, count.looks, count.refused)).toBeGreaterThan(0);
}, 600_000);
