import { say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { beforeEach, describe, expect, it } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { userText } from "../../src/shared/strings/index.js";
import { allProblems, useStore } from "../../src/ui/store.js";

function payload(over: Partial<ProjectPayload> = {}, duration = 100): ProjectPayload {
  return {
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: duration } },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
    ...over,
  };
}

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));
const s = () => useStore.getState();

describe("worker problems", () => {
  const schema: Problem = {
    severity: "error",
    code: "schema",
    message: say`durationFrames must be at least 1`,
    path: ["tracks", 0, "clips", 0, "duration"],
  };
  const asset: Problem = {
    severity: "warning",
    code: "missing-asset-file",
    message: say`a`,
    path: [],
  };

  const found = (id: string): Problem => ({ ...asset, severity: "error", asset: id });

  it("are kept for the project they were found in and shown with main's problems", () => {
    s().applyPayload(payload({ problems: [asset] }));
    const load = s().project?.load;
    if (!load) throw new Error("no project");
    s().setWorkerProblems(load, [schema]);
    expect(s().workerProblems).toEqual([schema]);
    expect(allProblems(s())).toEqual([asset, schema]);
  });

  it("a problem both found is listed once", () => {
    s().applyPayload(payload({ problems: [asset] }));
    const load = s().project?.load;
    if (!load) throw new Error("no project");
    s().setWorkerProblems(load, [{ ...asset, path: [] }, schema]);
    expect(allProblems(s())).toEqual([asset, schema]);
  });

  it("are cleared by each new payload, and late results for an older load are dropped", () => {
    s().applyPayload(payload());
    const old = s().project?.load;
    if (!old) throw new Error("no project");
    s().setWorkerProblems(old, [schema]);
    s().applyPayload(payload({ reason: "reload" }));
    expect(s().workerProblems).toEqual([]);
    s().setWorkerProblems(old, [schema]); // the old load's answer, arriving late
    expect(s().workerProblems).toEqual([]);
    const current = s().project?.load;
    if (!current) throw new Error("no project");
    s().setWorkerProblems(current, [schema]);
    expect(s().workerProblems).toEqual([schema]);
    s().applyPayload(payload({ load: null, reason: "reload" }));
    expect(s().workerProblems).toEqual([]);
  });

  it("one of a file stays over a reload with the same bytes, until the worker has looked again", () => {
    const files = (hash: string) => ({
      load: {
        project: { settings: { fps: 30, durationFrames: 100 } },
        componentCode: "",
        assets: ["same", "other"].map((id) => ({
          id,
          kind: "image" as const,
          bytes: new Uint8Array(1),
          contentHash: id === "same" ? "1" : hash,
        })),
      },
    });
    s().applyPayload(payload(files("2")));
    const answer = (problems: Problem[]) => {
      const load = s().project?.load;
      if (load) s().setWorkerProblems(load, problems);
    };
    answer([schema, found("same"), found("other")]);
    s().applyPayload(payload({ ...files("3"), reason: "reload" }));
    expect(s().workerProblems).toEqual([found("same")]);
    // a project.json that can't be shown leaves the last one on screen, and its files' problems
    s().applyPayload(payload({ load: null, reason: "reload" }));
    expect(s().workerProblems).toEqual([found("same")]);
    answer([]);
    expect(s().workerProblems).toEqual([]);
    answer([found("same")]);
    s().applyPayload(payload(files("3")));
    expect(s().workerProblems).toEqual([]);
  });

  it("closing the project clears them", () => {
    s().applyPayload(payload());
    const load = s().project?.load;
    if (!load) throw new Error("no project");
    s().setWorkerProblems(load, [schema]);
    s().closeProject();
    expect(s().workerProblems).toEqual([]);
  });

  it("the first full check pass: settled once the worker first reports, kept across reloads, reset by open and close (release prep N4)", () => {
    expect(s().checksSettled).toBe(false);
    s().applyPayload(payload());
    expect(s().checksSettled).toBe(false);
    const load = s().project?.load;
    if (!load) throw new Error("no project");
    s().setWorkerProblems(load, []);
    expect(s().checksSettled).toBe(true);
    s().applyPayload(payload({ reason: "reload" }));
    expect(s().checksSettled).toBe(true);
    s().applyPayload(payload());
    expect(s().checksSettled).toBe(false);
    // a worker that fails to load still ends the pass: what the other checks found is all there is
    const again = s().project?.load;
    if (!again) throw new Error("no project");
    s().settleChecks(again);
    expect(s().checksSettled).toBe(true);
    s().closeProject();
    expect(s().checksSettled).toBe(false);
  });

  it.each(["open", "reload"] as const)(
    "a newer project needs no readable settings or worker check on %s",
    (reason) => {
      if (reason === "reload") {
        s().applyPayload(payload());
        s().setFrame(35);
        s().play();
      }
      const load = {
        project: { schemaVersion: 99 },
        componentCode: "",
        assets: [],
        readOnly: "newer-version" as const,
      };
      s().applyPayload(payload({ reason, load }));
      expect(s().project?.load).toBe(load);
      expect(s().project?.length).toBe(0);
      expect(s().playback).toMatchObject({ frame: 0, playing: false });
      expect(s().problems).toEqual([]);
      expect(s().checksSettled).toBe(true);
      s().showDocument({ prefs: { flag: true } });
      expect(s().project?.load).toBe(load);
    },
  );

  it("a late answer for an older load settles nothing", () => {
    s().applyPayload(payload());
    const old = s().project?.load;
    if (!old) throw new Error("no project");
    s().applyPayload(payload());
    s().setWorkerProblems(old, []);
    s().settleChecks(old);
    expect(s().checksSettled).toBe(false);
  });

  it("allProblems returns the same array while nothing changed (safe as a selector)", () => {
    s().applyPayload(payload({ problems: [asset] }));
    expect(allProblems(s())).toBe(allProblems(s()));
  });
});

describe("store", () => {
  it("applyPayload with load replaces project and clamps frame to new duration", () => {
    s().applyPayload(payload());
    s().setFrame(90);
    s().applyPayload(payload({ reason: "reload" }, 50));
    expect(s().project?.length).toBe(50);
    expect(s().project?.fps).toBe(30);
    expect(s().playback.frame).toBe(49);
  });

  it("applyPayload with load null keeps last good project, replaces problems", () => {
    s().applyPayload(payload());
    const bad: Problem = { severity: "error", code: "json-syntax", message: say`x`, path: [] };
    s().applyPayload(payload({ load: null, problems: [bad], reason: "reload" }));
    expect(s().project?.name).toBe("p");
    expect(s().problems).toEqual([bad]);
  });

  it("reason 'gone' keeps project, adds problem 'project folder is gone'", () => {
    s().applyPayload(payload());
    s().applyPayload(payload({ load: null, reason: "gone" }));
    expect(s().project).not.toBeNull();
    expect(s().problems.map((p) => p.message)).toContain("Project folder is missing.");
    expect(s().problems.map((p) => p.code)).toContain("project-folder-gone");
  });

  it("shuttle: L from paused → 1×, again → 2×, again → 4×; J from forward → -1×; K pauses", () => {
    s().applyPayload(payload());
    s().shuttle(1);
    expect([s().playback.playing, s().playback.speed]).toEqual([true, 1]);
    s().shuttle(1);
    expect(s().playback.speed).toBe(2);
    s().shuttle(1);
    expect(s().playback.speed).toBe(4);
    s().shuttle(-1);
    expect(s().playback.speed).toBe(-1);
    s().shuttle(0);
    expect(s().playback.playing).toBe(false);
  });

  it("stopAndReturn pauses and returns to playStart", () => {
    s().applyPayload(payload());
    s().setFrame(10);
    s().play();
    s().setFrame(40);
    s().stopAndReturn();
    expect(s().playback.playing).toBe(false);
    expect(s().playback.frame).toBe(10);
    expect(s().playback.playStart).toBeNull();
  });

  it("setFrame clamps", () => {
    s().applyPayload(payload());
    s().setFrame(-5);
    expect(s().playback.frame).toBe(0);
    s().setFrame(500);
    expect(s().playback.frame).toBe(99);
  });

  it("reason 'open' resets playback for the new project", () => {
    s().applyPayload(payload());
    s().setFrame(40);
    s().shuttle(1);
    s().shuttle(1);
    s().applyPayload(payload({ dir: "/q", name: "q" }, 200));
    expect(s().playback).toMatchObject({ frame: 0, playing: false, speed: 1, playStart: null });
    expect(s().project?.name).toBe("q");
  });

  it("a load without valid settings keeps the last good project and reports a problem", () => {
    s().applyPayload(payload());
    const broken = { project: {}, componentCode: "", assets: [] };
    s().applyPayload(payload({ load: broken, reason: "reload" }));
    expect(s().project?.length).toBe(100);
    expect(s().problems.map((p) => p.code)).toEqual(["schema"]);
    // E17: what failed, then what to do
    expect(s().problems[0]?.message).toBe(
      "Project settings are invalid. Set fps and durationFrames in project.json.",
    );
  });

  it("toasts add and dismiss", () => {
    s().toast(userText("hi"));
    const [t] = s().toasts;
    expect(t?.text).toBe("hi");
    s().dismissToast(t?.id ?? -1);
    expect(s().toasts).toEqual([]);
  });

  it("closeProject clears the project, problems and playback", () => {
    s().applyPayload(payload());
    s().setFrame(10);
    s().closeProject();
    expect(s().project).toBeNull();
    expect(s().problems).toEqual([]);
    expect(s().playback.frame).toBe(0);
  });
});

describe("the Preview's view: zoom and pan", () => {
  it("keeps the pan as the content point at the box's centre, null when centred", () => {
    expect(useStore.getState().view.center).toBeNull();
    useStore.getState().setZoom(4);
    useStore.getState().setCenter({ x: 100, y: 200 });
    expect(useStore.getState().view).toMatchObject({ zoom: 4, center: { x: 100, y: 200 } });
  });
  it("Fit drops the pan: the next zoom starts from the centre", () => {
    useStore.getState().setZoom(4);
    useStore.getState().setCenter({ x: 100, y: 200 });
    useStore.getState().setZoom("fit");
    expect(useStore.getState().view).toMatchObject({ zoom: "fit", center: null });
  });
});

describe("the project's length (#273)", () => {
  const fit = (clips: { from: number; duration: number }[]): ProjectPayload => ({
    ...payload(),
    load: {
      project: { settings: { fps: 30, durationFrames: "fit" }, tracks: [{ clips }] },
      componentCode: "",
      assets: [],
    },
  });
  it("matching the final clip: the end of the last clip, and it follows the clips", () => {
    s().applyPayload(fit([{ from: 0, duration: 40 }]));
    expect(s().project?.length).toBe(40);
    s().showDocument({
      settings: { fps: 30, durationFrames: "fit" },
      tracks: [{ clips: [{ from: 10, duration: 50 }] }],
    });
    expect(s().project?.length).toBe(60);
  });
  it("keeps the whole previous document if an optimistic edit has unusable timing", () => {
    s().applyPayload(fit([{ from: 1, duration: 2 }]));
    const previous = s().project;
    s().showDocument(fit([{ from: 1, duration: Number.MAX_SAFE_INTEGER }]).load?.project);
    expect(s().project).toBe(previous);
  });
  it("playing, looping, when the length drops to 0 (an agent removes every clip): it pauses (r3 I2)", () => {
    s().applyPayload(fit([{ from: 0, duration: 40 }]));
    s().setLoop(true);
    s().play();
    expect(s().playback.playing).toBe(true);
    s().showDocument({ settings: { fps: 30, durationFrames: "fit" }, tracks: [{ clips: [] }] });
    expect(s().playback).toMatchObject({ playing: false, frame: 0 });
  });
  it("the same when the file changes on disk to no clips", () => {
    s().applyPayload(fit([{ from: 0, duration: 40 }]));
    s().play();
    s().applyPayload({ ...fit([]), reason: "reload" });
    expect(s().playback.playing).toBe(false);
  });
  it("no clips: length 0, frame 0, and Play does nothing", () => {
    s().applyPayload(fit([]));
    expect(s().project?.length).toBe(0);
    s().setFrame(12);
    expect(s().playback.frame).toBe(0);
    s().play();
    s().togglePlay();
    s().shuttle(1);
    expect(s().playback.playing).toBe(false);
  });
});
