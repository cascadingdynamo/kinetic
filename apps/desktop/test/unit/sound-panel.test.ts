import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { SoundAnswer } from "../../src/shared/bridge.js";
import { SoundResults } from "../../src/ui/panels/sound/SoundPanel.js";

const spans = (count: number) => ({
  count,
  frames: count,
  stretches: Array.from({ length: Math.min(count, 1000) }, (_, i) => ({
    from_frame: i * 2,
    to_frame: i * 2,
  })),
});
const render = (answer: SoundAnswer, fps = 30, length = 3000, doc?: unknown) =>
  renderToStaticMarkup(createElement(SoundResults, { answer, format: "frames", fps, length, doc }));
const labels = (html: string) =>
  [...html.matchAll(/<button [^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
const times = (html: string) =>
  [...html.matchAll(/class="sound-time">([0-9]+)</g)].map((m) => m[1]);
const reading = (count = 1) => ({
  key: "v1",
  check: {
    fps: 30,
    frames: 3000,
    sound: {
      clips: 1,
      loudness_lufs: -23,
      true_peak: { dbtp: 0.2, frame: 15 },
      clipped: spans(count),
      silent: spans(0),
      broken: [{ clip_id: "c", clip_name: "Voice", from_frame: 2400 }],
    },
  },
});

it("flags even a single clipped frame, names the broken tail and keeps silence neutral", () => {
  const html = render(reading());
  expect(html).toContain("-23.0 LUFS");
  expect(html).toContain("0.2 dBTP");
  expect(html).toMatch(/k-badge--warn" data-badge="clipped"/);
  expect(html).toMatch(/Warning.*1 clipped/);
  expect(html).toContain("Voice");
  expect(html).toContain("2400");
  expect(html).toMatch(/k-badge--dim" data-badge="silent"/);
});

it("bounds dense lists while telling the full count and the limit", () => {
  const html = render(reading(1001));
  expect(html).toMatch(/1,?001 clipped/);
  expect(html).toMatch(/first 1,?000/);
  expect(html).toContain("1998");
  expect(html).not.toContain("2000");
});

it("shows the current frame for every jump after the rate or project length changes", () => {
  const r = reading();
  const mix = r.check.sound;
  mix.clipped.stretches = [{ from_frame: 60, to_frame: 60 }];
  mix.silent = { count: 1, frames: 30, stretches: [{ from_frame: 120, to_frame: 149 }] };
  const html = render(r, 60, 6000);
  expect(html).toContain("True Peak at Frame 30,");
  expect(html).toContain("Clipped Sound at Frame 120, 2 frames");
  expect(html).toContain("Silence at Frame 240, 60 frames");
  expect(html).toContain("Frame 4,800 Where Voice Falls Silent");
  const shorter = render(r, 60, 100);
  expect(labels(shorter).filter((label) => label?.includes("Go to Frame 99,"))).toHaveLength(3);
  expect(times(shorter)).toEqual(["15", "60", "120", "2400"]);
});

it.each([
  { fps: 30, length: 20, second: 60, target: 19 },
  { fps: 6, length: 600, second: 32, target: 6 },
])(
  "keeps measured positions distinct when both jumps land at frame $target",
  ({ fps, length, second, target }) => {
    const r = reading(2);
    r.check.sound.clipped.stretches = [30, second].map((from_frame) => ({
      from_frame,
      to_frame: from_frame,
    }));
    const html = render(r, fps, length);
    expect(times(html).slice(1, 3)).toEqual(["30", String(second)]);
    const jumps = labels(html).slice(1, 3);
    expect(new Set(jumps).size).toBe(2);
    for (const [at, label] of jumps.entries()) {
      expect(label).toContain(`Go to Frame ${target},`);
      expect(label).toContain(`Frame ${at === 0 ? 30 : second}`);
      expect(label).not.toContain(`Clipped Sound at Frame ${target},`);
    }
  },
);

it("retains measured findings without a fictitious jump after trimming to zero", () => {
  const html = render(reading(), 30, 0);
  expect(times(html)).toEqual(["15", "0", "2400"]);
  expect(labels(html).some((label) => label?.startsWith("Go to"))).toBe(false);
  expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
});

it("distinguishes simultaneous broken clips with the same name on two tracks", () => {
  const r = reading(0);
  r.check.sound.broken.push({ clip_id: "d", clip_name: "Voice", from_frame: 2400 });
  const tracks = ["c", "d"].map((id) => ({ kind: "audio", clips: [{ id, name: "Voice" }] }));
  const html = render(r, 30, 3000, { tracks });
  expect(new Set(labels(html)).size).toBe(3);
  const names = [...html.matchAll(/class="sound-length">([^<]+)</g)].map((m) => m[1]);
  expect(new Set(names).size).toBe(2);
});

it("follows a damaged clip's current name and asset, with its measured name as fallback", () => {
  const r = reading(0);
  const show = (name?: string) =>
    render(r, 30, 3000, {
      tracks: [{ kind: "audio", clips: [{ id: "c", name, asset: "a" }] }],
      assets: [{ id: "a", path: "assets/one.wav" }],
    });
  expect(show("<b>New</b>")).toContain("&lt;b&gt;New&lt;/b&gt;");
  expect(show("<b>New</b>")).not.toContain("<b>New</b>");
  expect(show()).toContain("one.wav");
  expect(render(r, 30, 3000, { tracks: [] })).toContain("Where Voice Falls Silent");
});

it("distinguishes no audio, digital silence, and a reading too short for loudness", () => {
  const r = reading(0);
  const noAudio = render({ key: "none", check: { ...r.check, sound: null } });
  expect(noAudio).toContain("No sound");
  const silent = render({
    key: "silent",
    check: {
      ...r.check,
      sound: {
        ...r.check.sound,
        loudness_lufs: null,
        true_peak: null,
        broken: [],
        silent: { count: 1, frames: 3000, stretches: [{ from_frame: 0, to_frame: 2999 }] },
      },
    },
  });
  expect(silent).toContain("1 silent");
  expect(silent).not.toContain("No sound");
  expect(silent).not.toContain("k-badge--warn");
  const short = render({
    key: "short",
    check: {
      ...r.check,
      sound: {
        ...r.check.sound,
        loudness_lufs: null,
        broken: [],
      },
    },
  });
  expect(short).toContain("0.2 dBTP");
  expect(short).not.toContain("No sound");
});

it("shows every named refusal, with no partial reading", () => {
  const html = render({ problem: "failed", details: ["Missing one.wav", "Cannot read two.wav"] });
  expect(html).toContain("one.wav");
  expect(html).toContain("two.wav");
  expect(html).not.toContain('data-badge="clipped"');
});
