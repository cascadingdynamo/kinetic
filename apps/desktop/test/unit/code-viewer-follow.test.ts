/**
 * What the Code viewer shows (plan Task 25): the primary selected clip's component file, an
 * empty state when nothing is selected, a pin that keeps the file across selection changes and is
 * gone after a restart or another project, and a pinned file that is deleted shows "not found".
 */
import { say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import type { CodeFile } from "../../src/shared/code-files.js";
import { replaceSelection } from "../../src/shared/selection.js";
import {
  createCodeViewer,
  type FollowedClip,
  followedClip,
} from "../../src/ui/panels/code/follow.js";

const doc = {
  tracks: [
    {
      id: "t1",
      kind: "visual",
      clips: [
        { id: "c1", component: "Title", from: 0, duration: 10, props: {} },
        { id: "c2", component: "Logo", from: 10, duration: 10, props: {} },
        { id: "c3", component: "text", from: 20, duration: 10, props: {} },
      ],
    },
    { id: "t2", kind: "audio", clips: [{ id: "a1", asset: "music", from: 0, duration: 10 }] },
  ],
};

/** A disk of component files; `files` can change between asks. */
function disk(files: Record<string, string>) {
  const where: Record<string, string> = {
    Title: "components/Title.ts",
    Logo: "components/Logo.ts",
  };
  const missing: Refusal = { code: "code.missing", message: say`gone` };
  const deps = {
    files,
    locate: async (c: FollowedClip) =>
      where[c.component] && files[where[c.component] as string] !== undefined
        ? (where[c.component] as string)
        : null,
    read: async (file: string): Promise<CodeFile | { refusal: Refusal }> =>
      files[file] === undefined
        ? { refusal: missing }
        : { file, text: files[file] as string, hash: "h" },
    isBuiltIn: (name: string) => name === "text",
  };
  return deps;
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const sel = (...clips: string[]) => replaceSelection({ clips });

describe("the clip the Code viewer follows", () => {
  it("is the primary selected clip (the last added) with its component", () => {
    expect(followedClip(sel("c1", "c2"), doc)).toEqual({ clipId: "c2", component: "Logo" });
  });
  it("is none when nothing is selected, or for an audio clip", () => {
    expect(followedClip(sel(), doc)).toBeNull();
    expect(followedClip(sel("a1"), doc)).toBeNull();
    expect(followedClip(sel("c1"), null)).toBeNull();
  });
});

describe("the Code viewer", () => {
  const files = () => ({ "components/Title.ts": "title", "components/Logo.ts": "logo" });

  it("shows nothing until a clip is selected, then its component's file", async () => {
    const v = createCodeViewer(disk(files()));
    expect(v.get().shows).toEqual({ kind: "nothing" });
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    expect(v.get().shows).toEqual({ kind: "code", file: "components/Title.ts", text: "title" });
    v.follow(null);
    expect(v.get().shows).toEqual({ kind: "nothing" });
  });

  it("says when a clip has no code file: a built-in component, or none defines it", async () => {
    const v = createCodeViewer(disk(files()));
    v.follow({ clipId: "c3", component: "text" });
    await settle();
    expect(v.get().shows).toEqual({ kind: "noCode", builtIn: true });
    v.follow({ clipId: "c9", component: "Nowhere" });
    await settle();
    expect(v.get().shows).toEqual({ kind: "noCode", builtIn: false });
  });

  it("Pin keeps the file across selection changes; Unpin follows the selection again", async () => {
    const v = createCodeViewer(disk(files()));
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    v.setPinned(true);
    expect(v.get().pinned).toBe("components/Title.ts");
    v.follow({ clipId: "c2", component: "Logo" });
    await settle();
    expect(v.get().shows).toMatchObject({ kind: "code", file: "components/Title.ts" });
    v.follow(null);
    await settle();
    expect(v.get().shows).toMatchObject({ kind: "code", file: "components/Title.ts" });
    v.follow({ clipId: "c2", component: "Logo" });
    v.setPinned(false);
    await settle();
    expect(v.get()).toMatchObject({ pinned: null, shows: { file: "components/Logo.ts" } });
  });

  it("Pin with nothing shown does nothing", () => {
    const v = createCodeViewer(disk(files()));
    v.setPinned(true);
    expect(v.get().pinned).toBeNull();
  });

  it("is off at start and after a reset (a restart or another project)", async () => {
    const v = createCodeViewer(disk(files()));
    expect(v.get().pinned).toBeNull();
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    v.setPinned(true);
    v.reset();
    expect(v.get()).toEqual({ pinned: null, shows: { kind: "nothing" } });
  });

  it("a pinned file that is deleted shows not found, and comes back when the file does", async () => {
    const d = disk(files());
    const v = createCodeViewer(d);
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    v.setPinned(true);
    delete d.files["components/Title.ts"];
    v.refresh();
    await settle();
    expect(v.get()).toEqual({
      pinned: "components/Title.ts",
      shows: { kind: "gone", file: "components/Title.ts" },
    });
    d.files["components/Title.ts"] = "back";
    v.refresh();
    await settle();
    expect(v.get().shows).toEqual({ kind: "code", file: "components/Title.ts", text: "back" });
  });

  it("a re-read keeps the shown text until the answer comes (no empty flash)", async () => {
    const d = disk(files());
    const v = createCodeViewer(d);
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    d.files["components/Title.ts"] = "new";
    v.refresh();
    expect(v.get().shows).toMatchObject({ kind: "code", text: "title" });
    await settle();
    expect(v.get().shows).toMatchObject({ kind: "code", text: "new" });
  });

  it("an older answer never replaces a newer one", async () => {
    const d = disk(files());
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => {
      release = r;
    });
    const v = createCodeViewer({
      ...d,
      locate: async (c) => {
        if (c.component === "Title") await slow;
        return d.locate(c);
      },
    });
    v.follow({ clipId: "c1", component: "Title" });
    v.follow({ clipId: "c2", component: "Logo" });
    await settle();
    release();
    await settle();
    await settle();
    expect(v.get().shows).toMatchObject({ file: "components/Logo.ts" });
  });

  it("tells its listeners only when what it shows changes", async () => {
    const v = createCodeViewer(disk(files()));
    let told = 0;
    v.subscribe(() => told++);
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    const after = told;
    v.refresh();
    await settle();
    v.follow({ clipId: "c1", component: "Title" });
    expect(told).toBe(after);
  });
});

describe("the Code viewer, while an answer is on its way", () => {
  const files = () => ({ "components/Title.ts": "title", "components/Logo.ts": "logo" });
  /** `locate` held for one component until `release()`. */
  function held(d: ReturnType<typeof disk>, component: string) {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    return {
      deps: {
        ...d,
        locate: async (c: FollowedClip) => {
          if (c.component === component) await gate;
          return d.locate(c);
        },
      },
      release: () => release(),
    };
  }

  it("switching from one clip with code to another keeps the shown file until the new one comes (no blank, I2)", async () => {
    const h = held(disk(files()), "Logo");
    const v = createCodeViewer(h.deps);
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    v.follow({ clipId: "c2", component: "Logo" });
    await settle();
    expect(v.get().shows).toEqual({ kind: "code", file: "components/Title.ts", text: "title" });
    h.release();
    await settle();
    await settle();
    expect(v.get().shows).toEqual({ kind: "code", file: "components/Logo.ts", text: "logo" });
  });

  it("an empty state stays until the answer comes too; only from nothing is there a wait", async () => {
    const h = held(disk(files()), "Title");
    const v = createCodeViewer(h.deps);
    v.follow({ clipId: "c3", component: "text" });
    await settle();
    v.follow({ clipId: "c1", component: "Title" });
    expect(v.get().shows).toEqual({ kind: "noCode", builtIn: true });
    v.follow(null);
    expect(v.get().shows).toEqual({ kind: "nothing" });
    v.follow({ clipId: "c1", component: "Title" });
    expect(v.get().shows).toEqual({ kind: "loading" });
    h.release();
    await settle();
    await settle();
    expect(v.get().shows).toMatchObject({ kind: "code", file: "components/Title.ts" });
  });

  it("pinning cancels an answer on its way, so the pin and the shown file agree (I1)", async () => {
    const h = held(disk(files()), "Logo");
    const v = createCodeViewer(h.deps);
    v.follow({ clipId: "c1", component: "Title" });
    await settle();
    v.setPinned(true);
    v.follow({ clipId: "c2", component: "Logo" });
    v.setPinned(false); // follows Logo again: its answer is held
    await settle();
    v.setPinned(true); // pins what is shown, Title
    h.release();
    await settle();
    await settle();
    expect(v.get().pinned).toBe("components/Title.ts");
    expect(v.get().shows).toMatchObject({ file: "components/Title.ts" });
  });

  it("follow says whether it asked (a caller then needn't ask again)", async () => {
    const v = createCodeViewer(disk(files()));
    expect(v.follow({ clipId: "c1", component: "Title" })).toBe(true);
    expect(v.follow({ clipId: "c1", component: "Title" })).toBe(false);
    await settle();
    v.setPinned(true);
    expect(v.get().pinned).not.toBeNull();
    expect(v.follow({ clipId: "c2", component: "Logo" })).toBe(false);
  });

  it("a file it can't show says why: one reason per refusal code, none for a true unknown (re-review R1)", async () => {
    const why = async (code: string | null) => {
      const d = disk(files());
      const v = createCodeViewer({
        ...d,
        read: async () => {
          if (code === null) throw new Error("ipc");
          return { refusal: { code, message: say`x` } };
        },
      });
      v.follow({ clipId: "c1", component: "Title" });
      await settle();
      await settle();
      return v.get().shows;
    };
    const file = "components/Title.ts";
    const rows: [string | null, string][] = [
      ["code.tooLarge", "tooLarge"],
      ["code.notText", "notText"],
      ["code.unreadable", "noAccess"],
      ["code.busy", "busy"],
      // only here did the disk refuse
      ["code.ioFailed", "disk"],
      // a link in components/ leading outside it
      ["code.outsideComponents", "outside"],
      // a folder named like a code file
      ["code.notFile", "folder"],
      // components/ is a link to a folder that isn't there
      ["code.unavailable", "noFolder"],
      // a name ending in .asar on the way
      ["code.asarName", "asar"],
      // no cause the panel can name: the title alone, no guess
      ["code.noProject", "unknown"],
      ["code.badPath", "unknown"],
      ["code.someFutureCode", "unknown"],
      // the read's call itself failed (main threw)
      [null, "unknown"],
    ];
    for (const [code, reason] of rows)
      expect(await why(code), String(code)).toEqual({ kind: "unreadable", file, why: reason });
    expect(await why("code.missing")).toEqual({ kind: "gone", file });
  });
});
