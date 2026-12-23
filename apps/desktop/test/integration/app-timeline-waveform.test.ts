/**
 * Waveforms in the real window (plan Task 39, #58): an audio clip draws its file's waveform,
 * decoded with Web Audio in the page; the peaks land in `.kinetic/cache/` under the file's hash,
 * never in project.json or the history, and a reopened project reads them back without writing
 * them again. A file Chromium can't decode draws a flat line and raises no toast. The audio lane
 * keeps its height (at least the 24 px its track toggles need). Set KINETIC_SHOTS_DIR to save
 * waveform.png there.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AppHarness } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { clearShot, STORE, TL, timelineWindows } from "./timeline-window.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const ENTRIES = "window.__kineticTest.history.entries().length";
const BAD_TOASTS = `${STORE}.toasts.filter((t) => t.tone === "bad").map((t) => t.text)`;

/** A mono 16-bit WAV: `seconds` of a tone whose loudness rises from silence to near full scale. */
function wav(seconds: number, rate = 8000): Buffer {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    b.writeInt16LE(Math.round(Math.sin(i / 4) * (i / n) * 0.95 * 32767), 44 + i * 2);
  return b;
}

const PROJECT = {
  ...timelineProject([
    { id: "v", name: "Picture", kind: "visual", clips: [] },
    {
      id: "a1",
      name: "Music",
      kind: "audio",
      clips: [{ id: "s", asset: "tone", from: 0, duration: 60 }],
    },
    {
      id: "a2",
      name: "Noise",
      kind: "audio",
      clips: [{ id: "n", asset: "noise", from: 0, duration: 60 }],
    },
  ]),
  assets: [
    { id: "tone", type: "audio", path: "assets/tone.wav" },
    { id: "noise", type: "audio", path: "assets/noise.wav" },
  ],
};

const { project, openTimeline } = timelineWindows();

function withSounds(): string {
  const dir = project(PROJECT);
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "assets", "tone.wav"), wav(2));
  // not audio at all: text with an audio file's name
  writeFileSync(join(dir, "assets", "noise.wav"), "this is not a sound\n".repeat(50));
  return dir;
}

const cacheFiles = (dir: string): string[] => {
  try {
    return readdirSync(join(dir, ".kinetic", "cache")).filter((f) => f.startsWith("waveform-"));
  } catch {
    return [];
  }
};

const shape = (clip: string) => `${TL} [data-clip="${clip}"] .k-tlclip-wave-shape`;
const mid = (clip: string) => `${TL} [data-clip="${clip}"] .k-tlclip-wave-mid`;

async function waveShown(a: AppHarness): Promise<void> {
  await a.waitFor(`!!document.querySelector('${shape("s")}')`, { label: "the tone's waveform" });
  await a.waitFor(`!!document.querySelector('${mid("n")}')`, { label: "the noise's flat line" });
}

describe("waveforms", () => {
  it("draws an audio clip's waveform, caches its peaks in .kinetic/cache only, and a file that isn't audio draws flat with no toast", async () => {
    const dir = withSounds();
    // what `project` wrote (never read back before the app is done with it)
    const before = JSON.stringify(PROJECT, null, 2);
    const a = await openTimeline(dir);
    const n0 = (await a.ui(ENTRIES)) as number;
    await waveShown(a);
    // the tone: a shape that rises (its loudness grows), drawn under the name
    const d = (await a.ui(`document.querySelector('${shape("s")}').getAttribute("d")`)) as string;
    expect(d.length).toBeGreaterThan(100);
    // the noise: only the centre line, and no toast about it
    expect(await a.ui(`!!document.querySelector('${shape("n")}')`)).toBe(false);
    expect(await a.ui(BAD_TOASTS)).toEqual([]);
    expect(
      ((await a.ui("window.__kineticTest.toasts()")) as string[]).filter((t) =>
        /noise|wave/i.test(t),
      ),
    ).toEqual([]);
    // the Timeline says so once, and so does the check of what the Preview can play
    await a.waitFor(`${STORE}.soundProblems.length > 0`, { label: "the sound's check" });
    const said = ((await a.ui("window.__kineticTest.output()")) as string[]).filter((t) =>
      t.includes("noise"),
    );
    expect(said.filter((t) => t.includes("The Preview can't play"))).toHaveLength(1);
    expect(said).toHaveLength(2);
    // the peaks: one cache file under the tone's hash; nothing in project.json or the history
    // The waveform is published only after its cache attempt settles.
    await a.whenSettled();
    expect(cacheFiles(dir)).toHaveLength(1);
    expect(cacheFiles(dir)[0]).toMatch(/^waveform-[0-9a-f]{64}\.bin$/);
    expect(readFileSync(join(dir, ".kinetic", ".gitignore"), "utf8")).toBe("*\n");
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    expect(await a.ui(ENTRIES)).toBe(n0);
    // the audio lane keeps at least the 24 px its track toggles need
    const laneH = (await a.ui(
      `document.querySelector('${TL} .k-tl-head[data-track="a1"]').getBoundingClientRect().height`,
    )) as number;
    expect(laneH).toBeGreaterThanOrEqual(24);
    if (SHOTS) {
      await clearShot(a);
      const r =
        (await a.ui(`(() => { const r = document.querySelector('${TL}').getBoundingClientRect();
        return { x: r.x, y: r.y, width: Math.min(r.width, 900), height: Math.min(r.height, 220) }; })()`)) as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
      writeFileSync(join(SHOTS, "waveform.png"), await a.capture(r));
    }
  });

  it("a reopened project reads its peaks from the cache: drawn again, the file not written again", async () => {
    const dir = withSounds();
    const first = await openTimeline(dir);
    await waveShown(first);
    // The waveform is published only after its cache attempt settles.
    await first.whenSettled();
    expect(cacheFiles(dir)).toHaveLength(1);
    const file = join(dir, ".kinetic", "cache", cacheFiles(dir)[0] as string);
    const written = statSync(file).mtimeMs;
    await first.quit();
    const again = await openTimeline(dir);
    await waveShown(again);
    await again.whenSettled();
    expect(statSync(file).mtimeMs).toBe(written);
    expect(cacheFiles(dir)).toHaveLength(1);
  });
});
