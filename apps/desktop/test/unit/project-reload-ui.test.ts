import { say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { projectWriteText } from "../../src/shared/project-write.js";
import {
  connectProject,
  openFailureText,
  reloadLines,
  reloadToast,
  titleFor,
} from "../../src/ui/project.js";
import { useStore } from "../../src/ui/store.js";

const bad: Problem = { severity: "error", code: "json-syntax", message: say`x`, path: [] };
const load = {
  project: { settings: { fps: 30, durationFrames: 100 } },
  componentCode: "",
  assets: [],
};
const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load,
  problems: [],
  changed: [],
  reason: "reload",
  ...over,
});

describe("a reload that worked: no toast, Output says what changed (E22)", () => {
  it("one Output line per kind of file, and no toast", () => {
    const lines = (changed: string[]) => reloadLines(payload({ changed }));
    expect(lines(["project.json"])).toEqual(["project.json reloaded"]);
    expect(lines(["components/A.ts", "components/lib/b.ts"])).toEqual(["2 components rebuilt"]);
    expect(lines(["components/A.ts"])).toEqual(["1 component rebuilt"]);
    expect(lines(["project.json", "components/A.ts"])).toEqual([
      "project.json reloaded",
      "1 component rebuilt",
    ]);
    expect(lines(["assets/a.png"])).toEqual(["1 asset reloaded"]);
    expect(lines([])).toEqual(["Project reloaded"]);
    for (const changed of [["project.json"], ["components/A.ts"], ["assets/a.png"], []])
      expect(reloadToast(payload({ changed }))).toBeNull();
  });
  it("an open, a broken change or a gone folder adds no reload line", () => {
    expect(reloadLines(payload({ reason: "open" }))).toEqual([]);
    expect(reloadLines(payload({ load: null, problems: [bad] }))).toEqual([]);
    expect(reloadLines(payload({ load: null, reason: "gone" }))).toEqual([]);
  });
});

describe("reloadToast: only a failure is said", () => {
  it("a broken change says the last good version is showing", () => {
    expect(reloadToast(payload({ load: null, problems: [bad] }))).toEqual({
      text: "project.json has errors; showing the last version without errors",
      tone: "bad",
    });
  });
  it("a version that renders with errors is not 'showing the last good version'", () => {
    expect(reloadToast(payload({ problems: [bad], changed: ["project.json"] }))).toBeNull();
  });
  it("folder gone and open", () => {
    expect(reloadToast(payload({ load: null, reason: "gone" }))?.text).toBe(
      "Project folder is missing; showing it as last loaded",
    );
    expect(reloadToast(payload({ reason: "open" }))).toBeNull();
  });
});

describe("window title", () => {
  it("titleFor", () => {
    expect(titleFor("p")).toBe("p – Kinetic");
    expect(titleFor("p", true)).toBe("p (Errors) – Kinetic");
    expect(titleFor(null, true)).toBe("Kinetic");
    // a lasting state, as Excel's "[Read-Only]": it wins over errors (a newer file isn't checked)
    expect(titleFor("p", false, true)).toBe("p (Read-Only) – Kinetic");
    expect(titleFor("p", true, true)).toBe("p (Read-Only) – Kinetic");
    // unsaved changes (a disk error, plan Task 20): a lasting state, above errors
    expect(titleFor("p", false, false, true)).toBe("p (Not Saved) – Kinetic");
    expect(titleFor("p", true, false, true)).toBe("p (Not Saved) – Kinetic");
  });

  const initial = useStore.getState();
  let titles: string[];
  let off: () => void;
  let push: (p: ProjectPayload) => void;
  beforeEach(() => {
    useStore.setState(initial, true);
    titles = [];
    (globalThis as { window?: unknown }).window = {
      kinetic: {
        project: {
          onError: () => () => {},
          onOutside: () => () => {},
          onPayload: (cb: (p: ProjectPayload) => void) => {
            push = cb;
            return () => {};
          },
        },
        window: { setTitle: async (t: string) => void titles.push(t) },
        settings: { get: async () => ({ recent: [] }) },
      },
    };
    off = connectProject();
  });
  afterEach(() => {
    off();
    vi.restoreAllMocks();
    (globalThis as { window?: unknown }).window = undefined;
  });

  it("updates when only the problems change, and back", () => {
    push(payload({ reason: "open" }));
    expect(titles.at(-1)).toBe("p – Kinetic");
    push(payload({ load: null, problems: [bad] }));
    expect(titles.at(-1)).toBe("p (Errors) – Kinetic");
    push(payload());
    expect(titles.at(-1)).toBe("p – Kinetic");
  });

  it("a gone folder a failed write already said is one toast, not two (Task 20 review)", () => {
    push(payload({ reason: "open" }));
    useStore
      .getState()
      .toast(
        projectWriteText({ key: "project.write.gone" }),
        "bad",
        undefined,
        "project.write.gone",
      );
    push(payload({ reason: "gone", load: null }));
    expect(useStore.getState().toasts).toHaveLength(1);
  });

  it("…matched by the toast's key, never its words: another toast with the same words is not it", () => {
    push(payload({ reason: "open" }));
    useStore.getState().toast(projectWriteText({ key: "project.write.gone" }), "bad");
    push(payload({ reason: "gone", load: null }));
    expect(useStore.getState().toasts).toHaveLength(2);
  });

  it("says Read-Only while the open project is from a newer Kinetic, and not after", () => {
    push(payload({ reason: "open", load: { ...load, readOnly: "newer-version" } }));
    expect(titles.at(-1)).toBe("p (Read-Only) – Kinetic");
    push(payload({ reason: "open" }));
    expect(titles.at(-1)).toBe("p – Kinetic");
  });
});

describe("openFailureText", () => {
  it("names the folder and gives the fix for each cause; an unknown cause says only what failed", () => {
    const what = "Couldn't open Promo.";
    expect(openFailureText("/u/Promo", "missing").what).toBe(what);
    expect(openFailureText("/u/Promo", "unreadable")).toEqual({
      what,
      fix: "Check that Kinetic can read the folder.",
    });
    expect(openFailureText("/u/Promo", "errors")).toEqual({
      what,
      fix: "Fix the errors listed in Output.",
    });
    expect(openFailureText("/u/Promo", "asar", "media/x.asar")).toEqual({
      what,
      fix: "Rename media/x.asar without “.asar”.",
    });
    expect(openFailureText("/u/Promo", undefined)).toEqual({ what });
  });
});
