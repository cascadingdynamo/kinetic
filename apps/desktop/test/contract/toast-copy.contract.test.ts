/** Contract: api.toast and api.copyText. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { useStore } from "../../src/ui/store.js";

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));

describe("api.toast", () => {
  it("adds a toast to the store with the tone, its text from the extension's own keys", () => {
    const api = createKineticApi("ext");
    const off = api.registerStrings("en", {
      "ext.saved": { text: "Saved the thing", slot: "toast", note: "Test toast." },
      "ext.plain": { text: "Plain", slot: "toast", note: "Test toast." },
    });
    api.toast(api.t("ext.saved"), "ok");
    api.toast(api.t("ext.plain"));
    expect(useStore.getState().toasts).toMatchObject([
      { text: "Saved the thing", tone: "ok" },
      { text: "Plain" },
    ]);
    expect(useStore.getState().toasts[1]?.tone).toBeUndefined();
    off();
  });
});

describe("api.copyText", () => {
  it("passes the text to the host's copyText", async () => {
    const copyText = vi.fn(async (_: string) => {});
    await createKineticApi("ext", { copyText }).copyText("hello");
    expect(copyText).toHaveBeenCalledWith("hello");
  });

  it("rejects when the host rejects", async () => {
    const copyText = vi.fn(async (_: string) => {
      throw new Error("too big");
    });
    await expect(createKineticApi("ext", { copyText }).copyText("x")).rejects.toThrow("too big");
  });
});
