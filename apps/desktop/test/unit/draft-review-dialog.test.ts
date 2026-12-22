/**
 * The draft review dialog itself (#401): what its controls do, over real drafts and main's own review
 * and write. There is no DOM here: React's hooks are replaced by a small stand-in, and the dialog's
 * elements are read and pressed as it returns them.
 */
import { cpSync, linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { discardForCreator } from "../../src/main/draft-review.js";
import type { DraftChoice, DraftReview, ProjectBatchMeta } from "../../src/shared/bridge.js";
import { t } from "../../src/shared/strings/index.js";
import { getOverlays } from "../../src/ui/commands/overlay-registry.js";
import { registerDraftReviewOverlay } from "../../src/ui/drafts/DraftReviewDialog.js";
import { countsOf, rowsOf } from "../../src/ui/drafts/review-model.js";
import type { draftSession } from "../../src/ui/drafts/review-session.js";
import { Badge } from "../../src/ui/look/kit/Badge.js";
import { Checkbox } from "../../src/ui/look/kit/Checkbox.js";
import { Dialog } from "../../src/ui/look/kit/Dialog.js";
import { focusedByKeyboard, noteFocus } from "../../src/ui/look/kit/focus-modality.js";
import { IconButton } from "../../src/ui/look/kit/IconButton.js";
import { SectionList } from "../../src/ui/look/kit/SectionList.js";
import { SegmentedControl } from "../../src/ui/look/kit/SegmentedControl.js";
import { Announce } from "../../src/ui/look/kit/VisuallyHidden.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import {
  acceptIn,
  declareCard,
  draftApi,
  height,
  pics,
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
  /** The hooks of what opens and closes the dialog. */
  outer: [] as Hook[],
  at: 0,
  /** A state was set: React would render again. */
  again: false,
  /** Runs once, before that render. */
  early: undefined as (() => void) | undefined,
  effects: [] as (() => void)[],
  project: null as unknown,
  session: null as ReturnType<typeof draftSession> | null,
  /** Which open of a project the history is of. */
  era: 0,
  confirm: async (): Promise<boolean> => true,
  apply: (async () => ({})) as (calls: never, o: never) => Promise<unknown>,
}));
vi.mock("react", async (original) => {
  const hook = (first: () => Hook) => (page.hooks[page.at++] ??= first());
  return {
    ...(await original<typeof import("react")>()),
    useState(first: unknown) {
      const h = hook(() => ({ value: typeof first === "function" ? first() : first }));
      const set = (v: unknown) => {
        page.again ||= !Object.is(v, h.value);
        h.value = v;
      };
      return [h.value, set];
    },
    useRef: (current: unknown) => hook(() => ({ value: { current } })).value,
    useId: () => hook(() => ({ value: `id${page.at}` })).value,
    useCallback: (f: unknown) => f,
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
  historyEra: () => page.era,
}));
vi.mock("../../src/ui/look/kit/confirm.js", () => ({ confirm: () => page.confirm() }));
vi.mock("../../src/ui/drafts/review-session.js", async (original) => {
  const real = await original<typeof import("../../src/ui/drafts/review-session.js")>();
  return { ...real, draftSession: (api: never) => (page.session = real.draftSession(api)) };
});

type El = ReactElement<Record<string, unknown>>;
const tick = (ms = 0) => new Promise((done) => setTimeout(done, ms));
let dir: string;
let dirs: string[];
let open = false;
let mounted: El | null = null;
/** `open` of the kit's dialog at each render. */
const shows: unknown[] = [];
/** What is on screen of the draft chosen. */
const look = () => page.session?.get().look;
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
  const inner = page.hooks;
  page.hooks = page.outer;
  page.at = 0;
  const el = overlay({ open });
  page.hooks = inner;
  if (!el || el.type !== mounted?.type || el.key !== mounted.key) unmount();
  mounted = el;
  const all: El[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) for (const each of n) walk(each);
    if (!n || typeof n !== "object" || !("props" in n)) return;
    all.push(n as El);
    for (const k of ["children", "footer", "said", "actions"]) walk((n as El).props[k]);
  };
  page.at = 0;
  if (el) walk((el.type as (p: object) => El)(el.props));
  for (const e of all) if (e.type === Dialog) shows.push(e.props.open);
  for (const run of page.effects.splice(0)) run();
  if (!page.again) return all;
  page.again = false;
  page.early?.();
  page.early = undefined;
  return screen();
}
const marked = (name: string) => screen().find((e) => name in e.props);
const kind = (type: unknown) => screen().filter((e) => e.type === type);
/** A press as the browser gives it: a control that is off or not there takes none. */
function press(name: string) {
  pointerDown(name);
  click(name);
}
function pointerDown(name: string) {
  const b = marked(name);
  if (b && !b.props.disabled) (b.props.onPointerDown as (() => void) | undefined)?.();
}
function click(name: string) {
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
  const project = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
  page.project = { dir, load: { project } };
};
function use(folder: string) {
  dir = folder;
  dirs.push(folder);
  writeProject(dir);
  showProject();
}
/** The app opens a copy of the project, with the same drafts, in its place. */
function switchToCopy() {
  const from = dir;
  dir = realTempDir("kinetic-draft-dialog-");
  dirs.push(dir);
  cpSync(from, dir, { recursive: true });
  page.era++;
  showProject();
  screen();
  return from;
}
/** Leaves the next question open; its answer comes with the call of what this returns. */
function holdQuestion() {
  let answer: ((yes: boolean) => void) | undefined;
  page.confirm = () =>
    new Promise((done) => {
      answer = done;
    });
  return () => {
    page.confirm = async () => true;
    answer?.(true);
    return !!answer;
  };
}

registerDraftReviewOverlay();
beforeEach(() => {
  dirs = [];
  page.confirm = async () => true;
  declareCard("images");
  sent = [];
  failing = "";
  use(realTempDir("kinetic-draft-dialog-"));
  const project = {
    drafts: () => (failing === "list" ? Promise.reject(new Error("ipc")) : draftApi(dir).drafts()),
    reviewDraft: (agent: string, id: string, revision: string, choices: DraftChoice[]) =>
      draftApi(dir).reviewDraft(agent, id, revision, choices),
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

it("says in each row what the change does", async () => {
  await two();
  await reopen();
  expect(kind(Checkbox).map((e) => e.props.label)).toEqual([
    "Change Text of Text to A",
    "Change Width of Rectangle to 340 px",
  ]);
});

it("says why a change can't go in, and offers the one it needs", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), title("B"));
  await reopen();
  const buttons = () => kind(IconButton).filter((e) => "data-draft-include" in e.props);
  const reasons = () => kind(Checkbox).map((e) => e.props.title);
  expect([buttons().length, reasons()]).toEqual([0, [undefined, undefined]]);
  rows()[0]?.turn(false);
  await settled();
  expect(reasons()[1]).toBe(
    "Change Text of Text to B can't go in: Needs “Change Text of Text to A”, which is off",
  );
  expect(buttons().map((e) => e.props.label)).toEqual(["Include “Change Text of Text to A”"]);
  expect(kind(Announce).map((e) => e.props.children)).toContain("1 other change went off");
  // it can't be turned, whatever the kit does with a press
  expect(kind(Checkbox).map((e) => e.props.disabled)).toEqual([false, true]);
  press("data-draft-include");
  await settled();
  expect(on()).toEqual([true, true]);
  expect(buttons()).toEqual([]);
});

it("moves the focus to Proposed when a change needs that choice, not to Current", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), title("B"));
  writeProject(dir, "Mine");
  showProject();
  await reopen();
  const radios = [
    { value: "yours", tab: "0", focus: vi.fn() },
    { value: "agents", tab: "-1", focus: vi.fn() },
  ];
  const row = {
    querySelector: (all: string) =>
      radios.find(({ value, tab }) =>
        all.split(", ").some((s) => s.includes(`'${value}'`) || s.includes(`tabindex='${tab}'`)),
      ),
  };
  const pane = screen().find((e) => e.props.role === "tabpanel");
  (pane?.props.ref as { current: unknown }).current = { querySelector: () => row };
  press("data-draft-include");
  await settled();
  expect(radios.map((r) => r.focus.mock.calls.length)).toEqual([0, 1]);
  expect(kind(SegmentedControl)[0]?.props.value).toBe("agents");
});

it("names the draft's own clip, not the creator's that got the same id", async () => {
  const clip = { id: "new", name: "Badge", component: "Rect", from: 200, duration: 9, props: {} };
  await stage(
    dir,
    "a",
    null,
    { type: "addClip", payload: { track: "background", clip: { ...clip, from: 300 } } },
    { type: "moveClip", payload: { clip: "new", from: 330 } },
  );
  const file = join(dir, "project.json");
  const doc = JSON.parse(readFileSync(file, "utf8"));
  doc.tracks[1].clips.push({ ...clip, from: 250, name: "My Own Clip" });
  writeFileSync(file, JSON.stringify(doc));
  showProject();
  await reopen();
  expect(kind(Checkbox).map((e) => e.props.label)).toEqual([
    "Add Badge at 10.00s on Background",
    "Move Badge to 11.00s",
  ]);
});

it("shows a badge, not a button, on a change that nothing left out would bring back", async () => {
  await stage(dir, "a", null, pics(2));
  writeProject(dir, undefined, "images/other.png");
  showProject();
  await reopen();
  expect(kind(Badge).filter((e) => e.props.name === "draft-blocked").length).toBe(1);
  expect(kind(IconButton).filter((e) => "data-draft-include" in e.props)).toEqual([]);
  expect(kind(Checkbox)[0]?.props.title).toBe(
    "Change pics of Card can't go in: Asset images/other.png changed since the draft was made",
  );
});

it("starts the focus on the changes, before and after they load, and on nothing else", async () => {
  await two();
  const focused = () =>
    screen()
      .filter((e) => "data-autofocus" in e.props)
      .map((e) => e.props.role);
  open = true;
  expect(focused()).toEqual(["tabpanel"]);
  await settled();
  expect(on()).toEqual([true, true]);
  expect(focused()).toEqual(["tabpanel"]);
});

it("leaves the arrows to the picture after a click on a draft or a choice, also when the window comes back", async () => {
  await two();
  writeProject(dir, "Mine");
  await reopen();
  const controls = [...kind(SectionList), ...kind(SegmentedControl)];
  expect(controls.map((e) => e.props.keyboardFocusOnly)).toEqual([true, true]);
  const { onBlur, onFocus } = (marked("data-drafts")?.props ?? {}) as Record<
    string,
    (e: object) => void
  >;
  const ownerDocument = { activeElement: null as unknown };
  const target = { ownerDocument };
  /** The focus goes from the control and comes back to it, after a key went to the picture. */
  const comesBack = (now: unknown) => {
    noteFocus(target, "pointer");
    ownerDocument.activeElement = now;
    onBlur?.({ target });
    noteFocus(target, "keyboard");
    onFocus?.({ target });
    return focusedByKeyboard(target);
  };
  // the window went away and came back: the focus never left the control
  expect(comesBack(target)).toBe(false);
  // Tab brought it back
  expect(comesBack({})).toBe(true);
});

it("closes the kit's dialog, which gives the focus back, before it leaves the page", async () => {
  await two();
  await reopen();
  shows.length = 0;
  open = false;
  expect(screen()).toEqual([]);
  expect(shows).toEqual([false]);
});

it("reads the drafts again when it reopens before the closed dialog has left the page", async () => {
  await two();
  await reopen();
  press("data-draft-accept");
  await settled();
  expect(rows()).toEqual([]);
  await stage(dir, "b", null, title("B"));
  open = false;
  page.early = () => {
    open = true;
  };
  screen();
  expect(open).toBe(true);
  await settled();
  expect(on()).toEqual([true]);
});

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

it("reviews again when the Preview has the components of edited code", async () => {
  await two();
  await reopen();
  const asks = vi.spyOn(window.kinetic.project, "reviewDraft");
  screen();
  expect(asks).not.toHaveBeenCalled();
  setPageComponents(new Map());
  try {
    screen();
    await settled();
    expect(asks).toHaveBeenCalledTimes(1);
  } finally {
    setPageComponents(null);
  }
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

const off = (name: string) => marked(name)?.props.disabled;
const urgent = () => kind(Announce).find((e) => e.props.urgent)?.props;

it("reviews again when the project changes, and says so at once", async () => {
  await two();
  await reopen();
  expect([off("data-draft-accept"), urgent()?.children]).toEqual([false, ""]);
  writeProject(dir, "Mine");
  showProject();
  screen();
  await settled();
  expect(on()).toEqual([false, true]);
  expect(off("data-draft-accept")).toBe(true);
  expect(urgent()?.children).toBe(t("drafts.changed", { count: 1 }));
});

it("waits for another look when a change comes during a press on Mark as Reviewed", async () => {
  const first = await stage(dir, "a", null, title("A"));
  await reopen();
  const second = await stage(dir, "a", first, width(340));
  showProject();
  screen();
  await settled();
  const words = () => [urgent()?.children, marked("data-draft-changed")?.props.text];
  const before = words();
  pointerDown("data-draft-looked");
  await stage(dir, "a", second, height(77));
  showProject();
  screen();
  await settled();
  click("data-draft-looked");
  expect(off("data-draft-accept")).toBe(true);
  // the notice is another one, so it is seen and read out again
  expect(before).toEqual(Array(2).fill(t("drafts.changed", { count: 1 })));
  expect(words()).toEqual(Array(2).fill(t("drafts.changed", { count: 2 })));
  // a press of the keyboard counts from its first key down, not from a repeated one
  const down = marked("data-draft-looked")?.props.onKeyDown as (e: object) => void;
  down({ repeat: false });
  click("data-draft-looked");
  expect(off("data-draft-accept")).toBe(false);
});

it.each(["data-draft-accept", "data-draft-discard"])(
  "does nothing in the project opened while the question of %s was open",
  async (button) => {
    await two();
    await reopen();
    rows()[0]?.turn(false);
    await settled();
    const before = valuesIn(dir);
    const answer = holdQuestion();
    press(button);
    await tick();
    const from = switchToCopy();
    await settled();
    expect(answer()).toBe(true);
    // it is no longer on screen: nothing there says when it is done
    await tick(50);
    expect(sent).toEqual([]);
    for (const each of [from, dir]) {
      expect(valuesIn(each)).toEqual(before);
      expect(await listDrafts(each)).toHaveLength(1);
    }
    // said in the footer of the review now open, and read out by its one live region
    const words = t("drafts.switched");
    expect(marked("data-draft-error")?.props).toMatchObject({ text: { what: words }, live: false });
    expect(kind(Announce).filter((e) => e.props.children === words)).toHaveLength(1);
    expect(urgent()?.children).toBe(words);
  },
);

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

it("says which item to rename when the project goes through a name ending in .asar", async () => {
  await two();
  const refusal = { code: "project.asar", message: "", item: "x.asar" };
  window.kinetic.project.reviewDraft = async () => ({ refusal });
  await reopen();
  const text = {
    what: t("project.asar.what"),
    fix: t("project.asar.fix", { item: "x.asar" as never }),
  };
  expect(marked("data-draft-error")?.props).toMatchObject({ text });
  expect(urgent()?.children).toBe(t("app.error.toast", text));
  expect(off("data-draft-accept")).toBe(true);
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

type Extra = "tables" | "late" | "switched";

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
 * each draft (`known`): their first sight of it, what they marked as reviewed, and what their own
 * choice showed them when their choices from before still showed the same. Whatever a press writes
 * must be that, and exactly the changes then on.
 */
async function sequence(
  seed: number,
  count: Record<"writes" | "looks" | "refused" | Extra, number>,
) {
  const some = random(seed);
  let n = 0;
  const value = () => {
    n++;
    const calls = [title(`T${n}`), width(400 + n), height(400 + n), pics(n)];
    return calls[some(4)] as ReturnType<typeof title>;
  };
  let card: "images" | "texts" = "images";
  const editCard = () => {
    card = card === "images" ? "texts" : "images";
    declareCard(card);
    count.tables++;
  };
  const known: Record<string, string | undefined> = {};
  const revisions: Record<string, string> = {};
  const ids = ["a", "b"];
  const grow = async (id: string) => {
    revisions[id] = await stage(dir, id, revisions[id] ?? null, value());
  };
  /** A step without why it is blocked, which writes nothing. */
  const plain = ({ call, change }: DraftReview["steps"][number]) => ({
    call,
    change: change.status === "blocked" ? change.status : change,
  });
  const shows = (r?: DraftReview) =>
    JSON.stringify([r?.steps.map(plain), r?.calls, r && rowsOf(r).map((row) => row.on)]);
  const display = () => shows(look()?.review);
  const idOf = () => picked().slice("Agent/".length);
  /** The project and components as the creator knew them, by draft. */
  const worlds: Record<string, { dir: string; card: Parameters<typeof declareCard>[0] }> = {};
  const keepWorld = (id: string) => {
    const copy = realTempDir("kinetic-draft-dialog-");
    dirs.push(copy);
    cpSync(dir, copy, { recursive: true });
    worlds[id] = { dir: copy, card };
  };
  /** After the screen settled: the first sight of a draft is known. */
  function account() {
    const id = idOf();
    if (!id || !look()) return;
    expect(on(), `seed ${seed}`).toEqual(rowsOf(look()?.review as DraftReview).map((r) => r.on));
    if (known[id] === undefined) keepWorld(id);
    known[id] ??= display();
  }
  /** Turns a row; what it then shows is known when no other row moved, or when they did as they
      would have in the world the creator knew. */
  async function turn(meanwhile?: () => void) {
    const all = rows();
    const free = all.filter((r) => r.free);
    const row = free[some(free.length)];
    const id = idOf();
    const before = look();
    if (!row || !before) return;
    const saw = display();
    row.turn(!row.on);
    meanwhile?.();
    await settled();
    const now = look();
    if (idOf() !== id || !now || now === before) return;
    const at = all.indexOf(row as (typeof all)[number]);
    const others = (r: DraftReview) =>
      JSON.stringify([r.steps.map((s, i) => i !== at && plain(s)), rowsOf(r)[at]?.kind]);
    const world = worlds[id];
    if (known[id] !== saw || !world) return;
    declareCard(world.card);
    const then = await draftApi(world.dir).reviewDraft(
      "Agent",
      id,
      now.review.revision,
      now.choices,
    );
    declareCard(card);
    if (
      others(before.review) === others(now.review) ||
      (!("refusal" in then) && shows(then) === display())
    )
      known[id] = display();
  }
  /** Mark as Reviewed: known is what was on screen as the press began. */
  async function mark(meanwhile?: () => Promise<void>) {
    if (!marked("data-draft-looked")) return;
    count.looks++;
    const id = idOf();
    const saw = display();
    keepWorld(id);
    pointerDown("data-draft-looked");
    await meanwhile?.();
    click("data-draft-looked");
    if (idOf() === id) known[id] = saw;
  }
  /** Accept, pressed up to three times. */
  async function accept(step: number) {
    failing = (["", "", "", "refused", "throws"] as const)[some(5)] ?? "";
    for (let nth = 0; nth < 3; nth++) {
      const draft = idOf();
      const seen = display();
      const before = valuesIn(dir);
      const want: Record<string, unknown> = { ...before };
      const calls = look()?.review.steps.map((s) => s.call) ?? [];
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
          await grow(`d${n}`);
          return;
        }
        count.refused++;
      }
      expect(valuesIn(dir), `seed ${seed}, step ${step}: refused`).toEqual(before);
      account();
    }
  }
  for (const id of ids) {
    revisions[id] = await stage(dir, id, null, pics(1));
    await grow(id);
  }
  writeProject(dir, undefined, "images/other.png");
  declareCard(card);
  await reopen();
  account();
  for (let step = 0; step < 20; step++) {
    const id = ids[some(2)] as string;
    const what = some(16);
    if (what === 0) await grow(id);
    else if (what === 12) {
      editCard();
      await accept(step);
    } else if (what === 13) {
      await turn(editCard);
      await accept(step);
    } else if (what === 14) {
      // another version comes while Mark as Reviewed is pressed, on screen or on its way there
      await mark(async () => {
        if (!revisions[idOf()]) return;
        count.late++;
        await grow(idOf());
        showProject();
        screen();
        if (some(2)) await settled();
      });
      await settled();
      await accept(step);
    } else if (what === 15) {
      await turn();
      const review = look()?.review;
      if (review && countsOf(rowsOf(review)).dropped > 0 && !off("data-draft-accept")) {
        const before = valuesIn(dir);
        const asked = sent.length;
        const answer = holdQuestion();
        press("data-draft-accept");
        await tick();
        const from = switchToCopy();
        await settled();
        if (answer()) count.switched++;
        await settled();
        expect(sent, `seed ${seed}, step ${step}: switched`).toHaveLength(asked);
        for (const each of [from, dir])
          expect(valuesIn(each), `seed ${seed}, step ${step}: switched`).toEqual(before);
        for (const each of Object.keys(known)) delete known[each];
      }
    } else if (what === 1 && revisions[id]) {
      await discardForCreator(dir, { agent: "Agent", id }, revisions[id]);
      rmSync(join(dir, ".kinetic", "drafts", ""), { recursive: true });
      for (const each of ids) {
        delete revisions[each];
        await grow(each);
        await grow(each);
      }
    } else if (what === 2 || what === 3) {
      writeProject(
        dir,
        [undefined, "Mine", "Other"][some(3)],
        some(2) ? "images/other.png" : undefined,
      );
      // the page hears of it now, or only with its next ask
      if (what === 2) showProject();
      screen();
    } else if (what <= 6) {
      await turn();
    } else if (what === 7) {
      pick(`Agent/${id}`);
    } else if (what === 8) {
      await mark();
    } else if (what === 9 && some(3) === 0) {
      await reopen();
      for (const each of ids) delete known[each];
    } else {
      if (some(2)) await mark();
      await accept(step);
    }
    await settled();
    account();
  }
}

it("writes only what was on screen and seen, whatever happens in between", async () => {
  const count = { writes: 0, looks: 0, refused: 0, tables: 0, late: 0, switched: 0 };
  const seeds = Number(process.env.KINETIC_DRAFT_SEEDS ?? 20);
  for (let seed = 1; seed <= seeds; seed++) {
    await sequence(seed, count);
    rmSync(join(dir, ".kinetic"), { recursive: true, force: true });
    writeProject(dir);
  }
  // each of these did happen
  expect(Math.min(...Object.values(count))).toBeGreaterThan(0);
}, 600_000);

it("names a second hard link of project.json as the cause, and how to go on", async () => {
  await two();
  const before = valuesIn(dir);
  const copy = join(dir, "copy.json");
  linkSync(join(dir, "project.json"), copy);
  await reopen();
  const words = { what: t("drafts.error.linked"), fix: t("drafts.error.linked.fix") };
  expect(marked("data-draft-error")?.props.text).toEqual(words);
  expect(urgent()?.children).toBe(t("app.error.toast", words));
  expect(off("data-draft-accept")).toBe(true);
  expect(valuesIn(dir)).toEqual(before);
  rmSync(copy);
  press("data-draft-retry");
  await settled();
  expect(on()).toEqual([true, true]);
});
