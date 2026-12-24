/** The status bar's work under way (`ui/shell/JobStatus.tsx`): one percent for all imports, one
    Cancel for all, the export's states and its popover, and a slot that is there with nothing in
    it. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import type { ShownJob } from "../../src/shared/imports.js";

let run: ExportState | null = null;
let open = false;
let left: number | null = null;
vi.mock("../../src/ui/export-job.js", () => ({
  exportMinutesLeft: () => left,
  exportOpen: () => open,
  exportRead: () => {},
  exportRunning: () => run?.state === "running",
  exportSaid: () => "",
  openExport: () => {},
  shownExport: () => run,
  subscribeExport: () => () => {},
}));
let jobs: ShownJob[] = [];
vi.mock("../../src/ui/import-files.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/import-files.js")>()),
  shownJobs: () => jobs,
  subscribeJobs: () => () => {},
}));
/** What each button drawn does, by its words. */
const presses = new Map<string, () => void>();
vi.mock("../../src/ui/look/kit/Button.js", async (original) => {
  const real = await original<typeof import("../../src/ui/look/kit/Button.js")>();
  return {
    Button: (props: Parameters<typeof real.Button>[0]) => {
      presses.set(String(props.children), props.onClick as () => void);
      return createElement(real.Button, props);
    },
  };
});
// the server renderer has no store to subscribe to
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));
const { cancelImports } = await import("../../src/ui/import-files.js");
const { JobStatus } = await import("../../src/ui/shell/JobStatus.js");

const job = (id: number, done: number, total: number) => ({ id, done, total });
const html = () => renderToStaticMarkup(createElement(JobStatus, null, "Kinetic 1.0"));
afterEach(() => vi.unstubAllGlobals());

it("keeps its slot with no import, and offers nothing to cancel", () => {
  jobs = [];
  expect(html()).toContain('class="k-job"');
  expect(html()).not.toContain("data-job");
  expect(html()).not.toContain("<button");
});

it("shares its slot with what is shown when none runs, which keeps its room but isn't seen", () => {
  // room of its own would be too much for the bar of the smallest window
  jobs = [];
  expect(html()).toMatch(/class="k-job"><span class="k-job-idle">Kinetic 1\.0</);
  jobs = [job(1, 50, 100)];
  expect(html()).toMatch(/data-job=""><span class="k-job-idle">Kinetic 1\.0</);
});

it("says how far all of them are together, also before a size is known", () => {
  jobs = [job(1, 0, 0)];
  expect(html()).toContain("Importing 0%");
  jobs = [job(1, 50, 100), job(2, 0, 300)];
  expect(html()).toContain("Importing 12%");
  expect(html()).toContain('aria-label="Cancel Import"');
});

it("says when photos are converted, which is counted in photos and not in bytes", () => {
  jobs = [{ ...job(1, 1, 4), step: "converting" }, job(2, 0, 9000)];
  expect(html()).toContain("Converting 25%");
  expect(html()).toContain("Converting HEIC photos");
  expect(html()).not.toContain("Importing");
});

it("cancels every one of them", () => {
  const cancel = vi.fn();
  vi.stubGlobal("window", { kinetic: { imports: { cancel } } });
  cancelImports([job(3, 1, 2), job(5, 1, 2)]);
  expect(cancel.mock.calls).toEqual([[3], [5]]);
});

describe("an export", () => {
  const of = { id: 1, name: "teaser.mp4", project: "p" };
  const running = (done: number, step: "drawing" | "checking" = "drawing"): ExportState => ({
    ...of,
    ...{ state: "running", step, done, total: 200 },
  });
  const done = (o: object = {}): ExportState => ({
    ...of,
    ...{ state: "done", frames: 300, fps: 30, width: 2, height: 2, bytes: 7.6e6 },
    ...{ warnings: [], notes: [], failedClips: 0, unlikeFrames: 0, sound: null },
    ...o,
  });
  const sound = (o: object) => ({
    ...{ cut: 0, broken: 0, silent: false, wronglySilent: false, unlike: 0 },
    ...o,
  });
  beforeEach(() => {
    jobs = [];
    open = true;
    left = null;
  });
  /** The popover alone; without one, the button. */
  const shown = (state: ExportState) => {
    run = state;
    return html()
      .replace(/<[^>]*>/g, "|")
      .replace(/\|+/g, "|");
  };

  it("shows a bar and percent in the status bar, and nothing else until it is opened", () => {
    run = running(85);
    open = false;
    expect(html()).toContain('aria-label="Exporting teaser.mp4: 42%"');
    expect(html()).toContain('aria-expanded="false"');
    expect(html()).not.toContain('role="dialog"');
    open = true;
    expect(html()).toContain('role="dialog" aria-label="Exporting teaser.mp4"');
    expect(html()).toMatch(/role="progressbar"[^>]*aria-valuenow="42"/);
  });

  it("says how long it still takes once that is known, then that it is checked", () => {
    expect(shown(running(85))).not.toContain("min left");
    left = 3;
    expect(shown(running(85))).toContain("About 3 min left|Cancel Export");
    left = 1;
    expect(shown(running(199))).toContain("Less than 1 min left");
    expect(shown(running(200, "checking"))).toContain("Checking");
  });

  it("offers the finished video, and says what isn't as asked", () => {
    expect(shown(done())).toContain("Exported, 10 s, 7.6 MB|Show in Folder|Play Video|");
    const odd = shown(
      done({
        asked: "a.mp4",
        failedClips: 1,
        unlikeFrames: 2,
        sound: sound({ broken: 2 }),
        warnings: ["No"],
      }),
    );
    expect(odd).toContain("Exported with problems, 10 s, 7.6 MB");
    expect(odd).toContain("The name a.mp4 was taken");
    expect(odd).toContain("1 clip couldn't be drawn".replace("'", "&#x27;"));
    expect(odd).toContain("2 frames don't match the project".replace("'", "&#x27;"));
    expect(odd).toContain("2 audio clips go silent partway");
    expect(odd).toContain("More about this video is in Output");
  });

  it("names the problem when it is the only one", () => {
    expect(shown(done({ failedClips: 2 }))).toContain("2 clips couldn&#x27;t be drawn|");
  });

  it.each([
    [{ unlike: 1 }, "The sound doesn&#x27;t match the project in 1 place"],
    [{ unlike: 3 }, "The sound doesn&#x27;t match the project in 3 places"],
    [{ broken: 1 }, "1 audio clip goes silent partway: its file can&#x27;t be read to the end"],
    // 10 s have 960,000 samples, both sides together
    [{ cut: 961 }, "The sound is too loud and distorted"],
  ])("names what is wrong with the sound alone: %o", (o, words) => {
    expect(shown(done({ sound: sound(o) }))).toContain(`with problems, 10 s, 7.6 MB|${words}|Show`);
    expect(html()).toContain("k-badge--warn");
  });

  it.each([
    [{ unlike: null }, "The sound wasn&#x27;t compared with the project"],
    [{ cut: 960 }, "The loudest parts of the sound were cut off at full level"],
    [{ silent: true }, "Nothing can be heard, as in the project"],
  ])("states what is no problem of the sound: %o", (o, words) => {
    expect(shown(done({ sound: sound(o) }))).toContain(`|Exported, 10 s, 7.6 MB|${words}|Show`);
    expect(html()).toContain("k-badge--ok");
    expect(html()).not.toContain("k-notice");
  });

  it("finds a badly distorted moment in a long video, whatever its share", () => {
    const tenMinutes = (cut: number) => shown(done({ frames: 18_000, sound: sound({ cut }) }));
    // a tenth of a second, both sides together; 1 in 1,000 would be 57,600
    expect(tenMinutes(9600)).toContain(
      "|The loudest parts of the sound were cut off at full level|Show",
    );
    expect(tenMinutes(9601)).toContain("|The sound is too loud and distorted|Show");
    expect(html()).toContain("k-badge--warn");
  });

  it("names a silence that isn't the project's as a problem, not as a fact", () => {
    // the comparison can miss it: 0 places
    for (const unlike of [0, 1]) {
      const both = shown(done({ sound: sound({ silent: true, wronglySilent: true, unlike }) }));
      expect(both).toContain("with problems, 10 s, 7.6 MB|Nothing can be heard in the video|");
      expect(both).not.toContain("as in the project");
      expect(html()).toContain("k-badge--warn");
    }
  });

  it("doesn't blame the project for a silence that a broken sound made", () => {
    // its only sound can't be read from the first sample on, so the mix is silent too
    const broken = shown(done({ sound: sound({ silent: true, broken: 1 }) }));
    expect(broken).toContain("with problems, 10 s, 7.6 MB|1 audio clip goes silent partway");
    expect(broken).not.toContain("as in the project");
  });

  it("says nothing of a sound that is as it should be", () => {
    expect(shown(done({ sound: sound({}) }))).toContain("|Exported, 10 s, 7.6 MB|Show");
  });

  it("says that the frames weren't compared, which is no problem", () => {
    const fact = "The frames weren&#x27;t compared with the project";
    expect(shown(done())).not.toContain(fact);
    expect(shown(done({ unlikeFrames: null }))).toContain(`|Exported, 10 s, 7.6 MB|${fact}|Show`);
    expect(html()).toContain("k-badge--ok");
    expect(html()).not.toContain("k-notice");
  });

  it("marks how it ended after the export's own icon, and says it in the same words", () => {
    const bad = { state: "failed", problem: { code: "export.failed", message: "" } } as const;
    const ends: [ExportState, string, string][] = [
      [done(), "ok", "Exported teaser.mp4"],
      [done({ failedClips: 1 }), "warn", "Exported teaser.mp4 with problems"],
      [done({ name: "a 2.mp4", asked: "a.mp4" }), "warn", "Exported as a 2.mp4: a.mp4 was taken"],
      [{ ...of, ...bad }, "bad", "Couldn&#x27;t export teaser.mp4"],
    ];
    for (const [state, tone, words] of ends) {
      run = state;
      open = false;
      expect(html(), words).toContain(`aria-label="${words}"`);
      expect(html(), words).toMatch(
        new RegExp(`<button[^>]*><svg.*</svg>.*k-badge--${tone}.*<svg`),
      );
      open = true;
      expect(html(), words).toContain(`role="dialog" aria-label="${words}"`);
      expect(html().match(new RegExp(`k-badge--${tone}"`, "g")), words).toHaveLength(2);
    }
  });

  it("each button asks main for its own thing, about this export", async () => {
    const asked: string[] = [];
    const note = (what: string) => async (id: number) => {
      asked.push(`${what} ${id}`);
      return "ok";
    };
    const exports = { show: note("show"), play: note("play"), cancel: note("cancel") };
    vi.stubGlobal("window", { kinetic: { exports } });
    shown({ ...done(), id: 7 });
    presses.get("Show in Folder")?.();
    presses.get("Play Video")?.();
    shown({ ...running(85), id: 8 });
    presses.get("Cancel Export")?.();
    expect(asked).toEqual(["show 7", "play 7", "cancel 8"]);
  });

  it("says why it failed and what to do, never main's own words", () => {
    const words = shown({
      ...of,
      ...{ state: "failed", problem: { code: "export.noSpace", message: "`out_file` is full" } },
    });
    expect(words).toContain("The drive has too little space. Free up space, then export again.");
    expect(words).toContain("Export Again…");
    expect(words).not.toContain("out_file");
  });

  it("gives its place to an import, and the popover has both with a Cancel each", () => {
    jobs = [job(1, 1, 2)];
    const words = shown(running(85));
    expect(words).toContain("Importing 50%|Cancel Import|");
    expect(words).toContain("teaser.mp4");
    expect(words).toContain("Cancel Export");
    expect(html()).not.toContain('aria-label="Exporting teaser.mp4: 42%"');
  });

  it("says beside an import that photos are converted, in its place and in the popover", () => {
    jobs = [{ ...job(1, 1, 4), step: "converting" }, job(2, 0, 9000)];
    const words = shown(running(85));
    expect(words.match(/Converting 25%/g)).toHaveLength(2);
    expect(words).toContain("Converting 25%|Cancel Import|");
    expect(words).toContain("Cancel Export");
    expect(words).toContain("Converting HEIC photos");
    expect(words).not.toContain("Importing");
  });
});
