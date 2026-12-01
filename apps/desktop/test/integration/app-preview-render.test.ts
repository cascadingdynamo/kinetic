/**
 * One render path: the preview worker in the UI window draws frame N with exactly the pixels
 * `kinetic render-frame` writes (both run the same render-worker module).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";
import { buildOnce } from "./electron-harness.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmpRoot = mkdtempSync(join(tmpdir(), "kinetic-preview-"));
const FRAME = 120;

let app: AppHarness | undefined;
afterAll(async () => {
  await app?.quit();
  rmSync(tmpRoot, { recursive: true, force: true });
});

/** Runs `kinetic render-frame` and returns the decoded PNG. */
async function renderFrameCli(frame: number): Promise<PNG> {
  buildOnce();
  const out = join(tmpRoot, `frame-${frame}.png`);
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  const child = spawn(
    electron,
    [
      join(desktopDir, "dist", "main.cjs"),
      "render-frame",
      EXAMPLE_PROJECT,
      "--frame",
      String(frame),
      "--out",
      out,
    ],
    {
      cwd: tmpRoot,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: join(tmpRoot, "diagnostics") },
    },
  );
  let stderr = "";
  child.stderr.on("data", (d: Buffer) => {
    stderr += d.toString();
  });
  const code = await new Promise<number | null>((r) => child.on("close", r));
  expect(code, stderr).toBe(0);
  return PNG.sync.read(readFileSync(out));
}

describe("preview render path", () => {
  it(`preview frame ${FRAME} of hello-short is pixel-identical to render-frame ${FRAME}`, async () => {
    const expected = await renderFrameCli(FRAME);
    // hidden, not off-screen: off-screen windows draw canvas text with other anti-aliasing
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT, mode: "hidden" });
    const r = (await app.ui(`(async () => {
      const { PreviewWorker, load } = window.__kineticPreview;
      const pw = new PreviewWorker({});
      const { problems } = await pw.load(load());
      const { bitmap, clipErrors } = await pw.frame(${FRAME});
      pw.dispose();
      const c = document.createElement("canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const url = await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.readAsDataURL(new Blob([data]));
      });
      return { width: c.width, height: c.height, problems, clipErrors, b64: url.slice(url.indexOf(",") + 1) };
    })()`)) as {
      width: number;
      height: number;
      problems: unknown[];
      clipErrors: unknown[];
      b64: string;
    };
    expect(r.problems).toEqual([]);
    expect(r.clipErrors).toEqual([]);
    expect([r.width, r.height]).toEqual([expected.width, expected.height]);
    const actual = Buffer.from(r.b64, "base64");
    expect(actual.length).toBe(expected.data.length);
    let differing = 0;
    for (let i = 0; i < actual.length; i += 4) {
      if (
        actual[i] !== expected.data[i] ||
        actual[i + 1] !== expected.data[i + 1] ||
        actual[i + 2] !== expected.data[i + 2] ||
        actual[i + 3] !== expected.data[i + 3]
      )
        differing++;
    }
    expect(differing).toBe(0);
  });
});
