/**
 * A question shows in the window that asked it (plan Task 5): `confirm` mounts its dialog in the
 * document of the window current when it is asked, and its hold names that window (`heldIn`), so
 * every other window is blocked behind it. The real windows: test/integration/app-windows.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const roots: { el: unknown }[] = [];
/** The questions shown and not answered yet: each one's answer. */
const open: ((a: { yes: boolean; ticked: boolean; says: never[] }) => void)[] = [];
/** The options each question was shown with. */
const shown: { run?: (h: () => void) => Promise<unknown> }[] = [];
vi.mock("react-dom/client", () => ({
  createRoot: (el: unknown) => {
    roots.push({ el });
    return {
      // an open question waits for its answer; a closing one has closed at once
      render: (q: {
        props: {
          open: boolean;
          onAnswer: (typeof open)[number];
          onClosed?: () => void;
          options: (typeof shown)[number];
        };
      }) => {
        if (!q.props.open) return q.props.onClosed?.();
        shown.push(q.props.options);
        open.push(q.props.onAnswer);
      },
      unmount: () => {},
    };
  },
}));

import { heldIn } from "../../src/ui/look/kit/close-guard.js";
import { confirm } from "../../src/ui/look/kit/confirm.js";
import {
  MAIN_WINDOW,
  runInWindow,
  runningInWindow,
  setWindowScope,
} from "../../src/ui/window-scope.js";

function fakeDocument(name: string) {
  const appended: unknown[] = [];
  return {
    name,
    appended,
    body: { append: (el: unknown) => appended.push(el) },
    createElement: () => ({ dataset: {}, ownerDocument: null }),
  };
}

let off: () => void = () => {};
afterEach(async () => {
  // answer what is still open (Cancel), so the next question gets its turn
  for (const a of open.splice(0)) a({ yes: false, ticked: false, says: [] });
  await new Promise((r) => setTimeout(r, 0));
  off();
});

describe("a question asked from another window", () => {
  it("mounts in that window's document and holds from there", async () => {
    const main = fakeDocument("main");
    const settings = fakeDocument("settings");
    off = setWindowScope({
      current: () => "settings",
      kindOf: (k) => k,
      documentOf: (k) => (k === MAIN_WINDOW ? main : settings) as unknown as Document,
      drawsUi: () => true,
      focus: () => {},
    });
    void confirm({ title: "t" as never, action: "a" as never });
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    expect(settings.appended).toHaveLength(1);
    expect(main.appended).toHaveLength(0);
    expect(roots[0]?.el).toBe(settings.appended[0]);
    expect(heldIn()).toBe("settings");
  });

  // review F4: its window closed while the question waited its turn
  it("asked from a window that is gone: mounts in main and holds from main", async () => {
    const main = fakeDocument("main");
    off = setWindowScope({
      current: () => "settings",
      kindOf: (k) => k,
      documentOf: (k) => (k === MAIN_WINDOW ? (main as unknown as Document) : undefined),
      drawsUi: () => true,
      focus: () => {},
    });
    const before = roots.length;
    void confirm({ title: "t" as never, action: "a" as never });
    await vi.waitFor(() => expect(roots).toHaveLength(before + 1));
    expect(main.appended).toHaveLength(1);
    expect(heldIn()).toBe(MAIN_WINDOW);
  });

  // review I3: Reset All's reset runs inside its question; what it says later goes to Settings
  it("the action runs in the window that asked, though the click that chose it ran nowhere", async () => {
    const settings = fakeDocument("settings");
    off = setWindowScope({
      current: () => "settings",
      kindOf: (k) => k,
      documentOf: () => settings as unknown as Document,
      drawsUi: () => true,
      focus: () => {},
    });
    let ranIn: string | undefined = "none";
    const before = shown.length;
    void runInWindow("settings", () =>
      confirm({
        title: "t" as never,
        action: "a" as never,
        busy: "b" as never,
        run: async () => {
          ranIn = runningInWindow();
          return true;
        },
      }),
    );
    await vi.waitFor(() => expect(shown).toHaveLength(before + 1));
    // the dialog runs it from its button's click: no window is running then
    await shown[before]?.run?.(() => {});
    expect(ranIn).toBe("settings");
  });
});
