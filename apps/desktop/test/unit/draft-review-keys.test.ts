/** No shortcut runs while the draft review is open (#401): one that changed the project would act
    behind the picture under review. Escape, typing and the plain keys of its controls stay. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getOverlay, setOverlay } from "../../src/ui/commands/overlays.js";
import { installKeyHandler, registerCommand } from "../../src/ui/commands/registry.js";
import { registerDraftReviewOverlay } from "../../src/ui/drafts/DraftReviewDialog.js";
import { MAIN_WINDOW } from "../../src/ui/window-scope.js";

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
function press(key: string, mods: object, target: object) {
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
  page.dispatchEvent(e);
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
