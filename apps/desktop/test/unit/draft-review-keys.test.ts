/** Which shortcuts run while the draft review is open (#401): only those of commands marked as safe
    (`whileReviewing`), as one that changed the project would act behind the picture under review.
    Escape, typing and the plain keys of its controls stay. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getOverlay, setOverlay, setOverlayActs } from "../../src/ui/commands/overlays.js";
import { registerProjectCommands } from "../../src/ui/commands/project.js";
import {
  installKeyHandler,
  registerCommand,
  registerExtensionCommand,
} from "../../src/ui/commands/registry.js";
import { registerDraftReviewOverlay } from "../../src/ui/drafts/DraftReviewDialog.js";
import { registerNewProjectOverlay } from "../../src/ui/new-project/NewProjectDialog.js";
import { useStore } from "../../src/ui/store.js";
import { MAIN_WINDOW, setWindowScope, windowClosed } from "../../src/ui/window-scope.js";

const ran = vi.fn();
const offs: (() => void)[] = [];
const page = new EventTarget();
beforeEach(() => {
  const commands = [
    ["app.undo", "Ctrl+Z"],
    ["t.palette", "Ctrl+K"],
    ["t.play", "Space"],
    ["t.escape", "Escape"],
  ] as const;
  for (const [id, shortcut] of commands)
    offs.push(
      registerCommand({ id, title: id, category: "Edit", shortcut, run: () => ran(id) } as never),
    );
  offs.push(registerDraftReviewOverlay(), installKeyHandler(page as never, MAIN_WINDOW));
  setOverlay("draftReview", { in: MAIN_WINDOW });
});
afterEach(() => {
  setOverlay(null, { in: MAIN_WINDOW });
  for (const off of offs.splice(0).reverse()) off();
  ran.mockClear();
});

/** Presses `key` on `target`; whether the browser's own meaning of it was held. */
function press(key: string, mods: object, target: object, at = page) {
  const e = Object.assign(new Event("keydown", { cancelable: true }), {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    ...mods,
  });
  Object.defineProperty(e, "target", { value: target });
  at.dispatchEvent(e);
  return e.defaultPrevented;
}
const inDialog = (tagName: string) => ({
  tagName,
  type: "text",
  getAttribute: () => null,
  closest: (selector: string) => (selector === "dialog" ? {} : null),
});
const body = { tagName: "BODY", getAttribute: () => null, closest: () => null };
const ctrl = { ctrlKey: true };
const cmd = { metaKey: true };

it.each([
  ["Ctrl+Z", "z", ctrl, "app.undo"],
  ["Cmd+Z", "z", cmd, "app.undo"],
  ["Ctrl+K", "k", ctrl, "t.palette"],
])("%s does nothing from the review, and works again once it closed", (_, key, mods, id) => {
  for (const target of [inDialog("BUTTON"), inDialog("DIV"), body])
    expect(press(key, mods, target)).toBe(true);
  expect(ran).not.toHaveBeenCalled();
  expect(getOverlay(MAIN_WINDOW)).toBe("draftReview");
  setOverlay(null, { in: MAIN_WINDOW });
  press(key, mods, body);
  expect(ran.mock.calls).toEqual([[id]]);
});

it("runs no unmarked command but Escape from a pop-out either, and everything again once it closed", () => {
  const popOut = new EventTarget();
  const change = { title: "t", category: "Edit", shortcut: "Ctrl+J", needsProject: true };
  // as an extension's: it can't say that it needs the project
  const other = { title: "t", category: "Edit", shortcut: "Shift+Escape" };
  offs.push(
    setWindowScope({
      current: () => MAIN_WINDOW,
      kindOf: (key) => key,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus() {},
    }),
    registerCommand({ ...change, id: "t.change", run: () => ran("t.change") } as never),
    registerCommand({ ...other, id: "t.other", run: () => ran("t.other") } as never),
    registerProjectCommands(),
    registerNewProjectOverlay(),
    installKeyHandler(popOut as never, "popout"),
  );
  useStore.setState({ project: { dir: "/p", load: {} } as never });
  offs.push(() => useStore.setState({ project: null }));
  const openDialog = vi.fn(async () => null);
  vi.stubGlobal("window", { kinetic: { project: { openDialog } } });
  offs.push(() => vi.unstubAllGlobals());
  for (const key of ["j", "k", "n", "o"]) expect(press(key, ctrl, body, popOut)).toBe(true);
  expect(press("Escape", { shiftKey: true }, body, popOut)).toBe(true);
  expect(getOverlay(MAIN_WINDOW)).toBe("draftReview");
  expect(openDialog).not.toHaveBeenCalled();
  press("Escape", {}, body, popOut);
  expect(ran.mock.calls).toEqual([["t.escape"]]);
  setOverlay(null, { in: MAIN_WINDOW });
  for (const key of ["j", "k", "n", "o"]) press(key, ctrl, body, popOut);
  press("Escape", { shiftKey: true }, body, popOut);
  expect(ran.mock.calls.slice(1)).toEqual([["t.change"], ["t.palette"], ["t.other"]]);
  expect(getOverlay(MAIN_WINDOW)).toBe("newProject");
  expect(openDialog).toHaveBeenCalledOnce();
});

it("leaves Escape to the dialog, Undo to a field and plain keys to the controls", () => {
  expect(press("Escape", {}, inDialog("BUTTON"))).toBe(false);
  expect(press("z", ctrl, inDialog("INPUT"))).toBe(false);
  expect(press("z", {}, inDialog("INPUT"))).toBe(false);
  for (const key of [" ", "Enter", "Tab", "ArrowRight"])
    expect(press(key, {}, inDialog("BUTTON"))).toBe(false);
  expect(press("Tab", { shiftKey: true }, inDialog("BUTTON"))).toBe(false);
  expect(press("Tab", {}, body)).toBe(false);
  // with the focus nowhere, Space would play the project behind the dialog
  press(" ", {}, body);
  expect(ran).not.toHaveBeenCalled();
});

/** A command as marked, one of an extension, and a second window. */
function marked() {
  const popOut = new EventTarget();
  const def = (id: string, shortcut: string, more: object = {}) =>
    ({ id, title: id, category: "View", shortcut, run: () => ran(id), ...more }) as never;
  offs.push(
    setWindowScope({
      current: () => MAIN_WINDOW,
      kindOf: (key) => key,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus() {},
    }),
    registerCommand(def("t.anywhere", "F11", { whileReviewing: "anywhere" })),
    registerCommand(def("t.elsewhere", "ArrowRight", { whileReviewing: "elsewhere" })),
    // on screen nowhere: the review's own picture doesn't need the panel
    registerCommand(def("t.zoom", "=", { whileReviewing: "elsewhere", needsPanel: "preview" })),
    registerCommand(def("t.new", "F2")),
    registerExtensionCommand(def("x.play", "F3")),
    installKeyHandler(popOut as never, "popout"),
  );
  return popOut;
}
const KEYS = ["F11", "ArrowRight", "=", "F2", "F3"];

it("runs a marked command: anywhere, or in the other windows only", () => {
  const popOut = marked();
  for (const key of KEYS) press(key, {}, inDialog("DIV"));
  expect(ran.mock.calls).toEqual([["t.anywhere"]]);
  for (const key of KEYS) press(key, {}, body, popOut);
  expect(ran.mock.calls.slice(1)).toEqual([["t.anywhere"], ["t.elsewhere"]]);
});

it("does what the review gives for a marked command, in its own window only", () => {
  const popOut = marked();
  const act = vi.fn();
  const acts = Object.fromEntries(
    ["t.elsewhere", "t.zoom", "t.new", "x.play"].map((id) => [id, () => act(id)]),
  );
  const off = setOverlayActs(MAIN_WINDOW, acts);
  for (const key of KEYS) press(key, {}, inDialog("DIV"));
  // giving something to do doesn't mark a command
  expect(act.mock.calls).toEqual([["t.elsewhere"], ["t.zoom"]]);
  press("ArrowRight", {}, body, popOut);
  expect(act).toHaveBeenCalledTimes(2);
  expect(ran.mock.calls).toEqual([["t.anywhere"], ["t.elsewhere"]]);
  // a field keeps its keys
  expect(press("ArrowRight", {}, inDialog("INPUT"))).toBe(false);
  off();
  press("ArrowRight", {}, inDialog("DIV"));
  expect(act).toHaveBeenCalledTimes(2);
});

it.each([
  ["closed", () => setOverlay(null, { in: "popout" })],
  ["lost its window", () => windowClosed("popout")],
  // registered fifth, after the commands
  ["was taken away while open", () => offs[4]?.()],
])("runs every shortcut again once the review %s", (_, end) => {
  setOverlay(null, { in: MAIN_WINDOW });
  marked();
  // its own window is another one here, so that it can close
  setOverlay("draftReview", { in: "popout" });
  const act = vi.fn();
  setOverlayActs("popout", { "t.elsewhere": act });
  press("F2", {}, body);
  expect(ran).not.toHaveBeenCalled();
  end();
  for (const key of ["F2", "F3", "ArrowRight"]) press(key, {}, body);
  expect(ran.mock.calls).toEqual([["t.new"], ["x.play"], ["t.elsewhere"]]);
  expect(act).not.toHaveBeenCalled();
});
