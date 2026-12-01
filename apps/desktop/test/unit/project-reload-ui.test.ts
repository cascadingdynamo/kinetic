import type { Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { connectProject, reloadToast, titleFor } from "../../src/ui/project.js";
import { useStore } from "../../src/ui/store.js";

const bad: Problem = { severity: "error", code: "json-syntax", message: "x", path: [] };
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

describe("reloadToast", () => {
  it("says what changed", () => {
    expect(reloadToast(payload({ changed: ["project.json"] }))?.text).toBe("project.json reloaded");
    expect(
      reloadToast(payload({ changed: ["components/A.ts", "components/lib/b.ts"] }))?.text,
    ).toBe("2 components rebuilt");
    expect(reloadToast(payload({ changed: ["components/A.ts"] }))?.text).toBe(
      "1 component rebuilt",
    );
    expect(reloadToast(payload({ changed: ["project.json", "components/A.ts"] }))?.text).toBe(
      "project.json reloaded · 1 component rebuilt",
    );
    expect(reloadToast(payload({ changed: ["assets/a.png"] }))?.text).toBe("1 asset reloaded");
  });
  it("a broken change says the last good version is showing", () => {
    expect(reloadToast(payload({ load: null, problems: [bad] }))).toEqual({
      text: "Project has errors · showing the last good version",
      tone: "bad",
    });
  });
  it("a version that renders with errors is not 'showing the last good version'", () => {
    expect(reloadToast(payload({ problems: [bad], changed: ["project.json"] }))?.text).toBe(
      "project.json reloaded",
    );
  });
  it("folder gone and open", () => {
    expect(reloadToast(payload({ load: null, reason: "gone" }))?.text).toBe(
      "Project folder is gone · showing the last good version",
    );
    expect(reloadToast(payload({ reason: "open" }))).toBeNull();
  });
});

describe("window title", () => {
  it("titleFor", () => {
    expect(titleFor("p")).toBe("p · Kinetic");
    expect(titleFor("p", true)).toBe("p · Kinetic — problems");
    expect(titleFor(null, true)).toBe("Kinetic");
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
    expect(titles.at(-1)).toBe("p · Kinetic");
    push(payload({ load: null, problems: [bad] }));
    expect(titles.at(-1)).toBe("p · Kinetic — problems");
    push(payload());
    expect(titles.at(-1)).toBe("p · Kinetic");
  });
});
