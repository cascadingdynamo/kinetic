/**
 * Errors from main keep their kind, code and words in the window whatever their class's `name`
 * (#322): Electron sends `<name>: <message>`, so one unwrap (`unwrapIpc`) must drop any name, not
 * only `Error`. The guards: every error class in the source has a name that unwrap handles, and
 * tests build Electron's wrapper only through `acrossIpc`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CodedError } from "../../src/shared/coded-error.js";
import {
  ipcCode,
  ipcMessage,
  isProjectError,
  PROJECT_MARK,
  ProjectError,
} from "../../src/shared/project-error.js";
import { batchFailed } from "../../src/ui/editing/api-batch.js";
import { acrossIpc } from "../helpers/across-ipc.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(name)) out.push(p);
  }
  return out;
}

const sources = [
  join(root, "apps", "desktop", "src"),
  join(root, "packages", "engine", "src"),
  join(root, "packages", "project", "src"),
].flatMap((d) => files(d));

/** Every name an error class gives itself: `this.name = "…"` or a `name = "…"` field. */
function errorNames(): { file: string; name: string }[] {
  const found: { file: string; name: string }[] = [];
  for (const f of sources) {
    const text = readFileSync(f, "utf8");
    if (!/\bextends\s+\w*Error\b/.test(text)) continue;
    for (const m of text.matchAll(
      /(?:this\.name|^\s*(?:(?:override|readonly|public)\s+)+name(?:\s*:\s*\w+)?|^\s*name(?=\s*=\s*["']))\s*=\s*([^;\n]+)/gm,
    )) {
      found.push({ file: relative(root, f), name: (m[1] ?? "").trim() });
    }
  }
  return found;
}

const named = (name: string, message: string): Error => {
  const e = new Error(message);
  e.name = name;
  return e;
};

describe("errors from main after IPC (#322)", () => {
  it("a CodedError keeps its code and values, and its words lose the code", () => {
    const sent = new CodedError("noEditor", {}, "Choose an editor in Settings to open files.");
    const arrived = acrossIpc(sent, "project:openInEditor");
    expect(arrived.message).toMatch(/^Error invoking remote method '[^']*': CodedError: \[code\] /);
    expect(ipcCode(arrived)).toEqual({ code: "noEditor", values: {} });
    expect(ipcMessage(arrived)).toBe("Choose an editor in Settings to open files.");
    expect(isProjectError(arrived)).toBe(false);
    const withValues = acrossIpc(new CodedError("missing", { file: "a: b.ts" }, "Gone."));
    expect(ipcCode(withValues)).toEqual({ code: "missing", values: { file: "a: b.ts" } });
  });

  it("a ProjectError stays a ProjectError, its words without the marker", () => {
    const arrived = acrossIpc(new ProjectError("Folder is gone"), "project:open");
    expect(arrived.message).toContain("ProjectError: ");
    expect(isProjectError(arrived)).toBe(true);
    expect(ipcMessage(arrived)).toBe("Folder is gone");
    expect(ipcCode(arrived)).toBeNull();
  });

  it("a plain Error and a built-in kind give their words alone", () => {
    expect(ipcMessage(acrossIpc(new Error("boom")))).toBe("boom");
    expect(ipcMessage(acrossIpc(new TypeError("x is undefined")))).toBe("x is undefined");
    expect(isProjectError(acrossIpc(new TypeError("boom")))).toBe(false);
    expect(ipcCode(acrossIpc(new Error("boom")))).toBeNull();
  });

  it("only the wrapper's name goes: words of the window's own errors stay whole", () => {
    expect(ipcMessage(new Error("Note: the file is big"))).toBe("Note: the file is big");
    expect(ipcMessage(acrossIpc(new Error("Note: the file is big")))).toBe("Note: the file is big");
    expect(ipcMessage("plain words")).toBe("plain words");
  });

  it("a batch that failed in main is refused with main's words, not Electron's wrapper", () => {
    expect(
      batchFailed(acrossIpc(new ProjectError("Folder is gone"), "project:applyBatch")),
    ).toEqual({ code: "batch.failed", message: "The change failed: Folder is gone" });
  });

  it("guard: every error class's name in the source survives the unwrap", () => {
    const found = errorNames();
    // the scan finds the classes it is meant to (a broken scan must not pass by finding none)
    expect(found.map((f) => f.name)).toEqual(
      expect.arrayContaining(['"CodedError"', '"ProjectError"', '"LocalPrefsError"']),
    );
    for (const { file, name } of found) {
      const literal = /^"([^"]*)"$|^'([^']*)'$/.exec(name);
      expect(literal, `${file}: an error's name must be a plain string (${name})`).not.toBeNull();
      const n = literal?.[1] ?? literal?.[2] ?? "";
      const sent = named(n, `${PROJECT_MARK}words of ${n}`);
      expect(isProjectError(acrossIpc(sent)), `${file}: ${n}`).toBe(true);
      expect(ipcMessage(acrossIpc(sent)), `${file}: ${n}`).toBe(`words of ${n}`);
      const coded = new CodedError("notFile", { file: "x" }, "e");
      expect(ipcCode(acrossIpc(named(n, coded.message))), `${file}: ${n}`).toEqual({
        code: "notFile",
        values: { file: "x" },
      });
    }
  });

  it("guard: tests build Electron's wrapper only through acrossIpc", () => {
    const helper = join(root, "apps", "desktop", "test", "helpers", "across-ipc.ts");
    const self = fileURLToPath(import.meta.url);
    const tests = files(join(root, "apps", "desktop", "test")).filter(
      (f) => f !== helper && f !== self,
    );
    const handWritten = tests
      .filter((f) => readFileSync(f, "utf8").includes("Error invoking remote method"))
      .map((f) => relative(root, f).split(sep).join("/"));
    expect(handWritten, "use acrossIpc (test/helpers/across-ipc.ts)").toEqual([]);
  });
});
