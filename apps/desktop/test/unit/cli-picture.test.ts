/** `render-frame` and `contact-sheet` look once more before they write: drawing takes a while. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileNamed } from "@kinetic/engine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";

const at = vi.hoisted(() => ({ dir: "", whileDrawing: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: {
    start: async () => ({
      gaveUp: false,
      close: async () => {},
      renderFrame: async () => {
        at.whileDrawing();
        return { png: new Uint8Array([1]), problems: [], clipErrors: [], bounds: {} };
      },
      strip: async () => new Uint8Array([1]),
    }),
  },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");

let printed = "";
beforeEach(() => {
  at.dir = mkdtempSync(join(tmpdir(), "kinetic-cli-picture-"));
  mkdirSync(join(at.dir, "components"));
  printed = "";
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as typeof process.stderr.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

it.each([["render-frame", "--frame", "0"], ["contact-sheet"]])(
  "%s keeps a file that became an asset while it drew",
  async (name, ...more) => {
    const out = join(at.dir, "out.png");
    const save = (assets: object[]) =>
      writeFileSync(
        join(at.dir, "project.json"),
        JSON.stringify({
          schemaVersion: 3,
          settings: { width: 64, height: 64, fps: 30, durationFrames: 1, background: "#000000" },
          assets,
          tracks: [],
        }),
      );
    save([]);
    writeFileSync(out, "mine");
    const diag = { log: () => {}, reportCrash: async () => undefined } as unknown as Diagnostics;
    const run = () => runCli([name, at.dir, ...more, "--out", out], diag);
    at.whileDrawing = () => save([{ id: "a", type: "image", path: "out.png" }]);
    expect(await run(), printed).toBe(1);
    expect(printed).toContain(`cannot write ${fileNamed(out)}: `);
    expect(readFileSync(out, "utf8")).toBe("mine");
    // and writes it when nothing changed
    save([]);
    at.whileDrawing = () => {};
    expect(await run(), printed).toBe(0);
    expect(readFileSync(out)).toEqual(Buffer.from([1]));
  },
);
