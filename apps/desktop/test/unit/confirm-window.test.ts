/**
 * A question shows in the window that asked it (plan Task 5): `confirm` mounts its dialog in the
 * document of the window current when it is asked, and its hold names that window (`heldIn`), so
 * every other window is blocked behind it. The real windows: test/integration/app-windows.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const roots: { el: unknown }[] = [];
vi.mock("react-dom/client", () => ({
  createRoot: (el: unknown) => {
    roots.push({ el });
    return { render: () => {}, unmount: () => {} };
  },
}));

import { heldIn } from "../../src/ui/look/kit/close-guard.js";
import { confirm } from "../../src/ui/look/kit/confirm.js";
import { MAIN_WINDOW, setWindowScope } from "../../src/ui/window-scope.js";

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
afterEach(() => off());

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
});
