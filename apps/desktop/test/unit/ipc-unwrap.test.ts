/**
 * Errors from main keep their kind, code and words in the window whatever their class's `name`
 * (#322): Electron sends `<name>: <message>`, so one unwrap (`unwrapIpc`) drops the thrown class's
 * name. It drops only a name ending in `Error` (`Error`, `TypeError`, `CodedError`, DOMException's
 * `AbortError`…), so a thrown string or other value keeps its words ("Folder: gone"). The guards:
 * every error name the source gives (class field, `this.name`, an instance's `name`, a
 * DOMException's) ends in `Error`, and tests build Electron's wrapper only through `acrossIpc`.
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

const packages = join(root, "packages");
const sources = [
  join(root, "apps", "desktop", "src"),
  ...readdirSync(packages)
    .map((p) => join(packages, p, "src"))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory() === true),
].flatMap((d) => files(d));

/** Every name the source gives an error, in every file (a subclass of any base, an instance):
    `this.name = …`, a class field `name = …`, `x.name = "…"`, `Object.assign(…, { name: … })`,
    and a DOMException's name argument. */
function errorNames(): { file: string; name: string }[] {
  const found: { file: string; name: string }[] = [];
  const patterns = [
    /\bthis\.name\s*=\s*([^;\n]+)/g,
    /^\s*(?:(?:override|readonly|public|declare)\s+)+name(?:\s*:\s*\w+)?\s*=\s*([^;\n]+)/gm,
    /^\s*name\s*=\s*(["'][^"'\n]*["'])\s*;/gm, // a class field without a modifier (not JSX)
    /\b(?!this\b)[\w$\])]+\.name\s*=(?!=)\s*(["'`][^;\n]*)/g,
    /Object\.assign\([^;]*?\{[^}]*?\bname\s*:\s*([^,}\n]+)/g,
    /new\s+DOMException\s*\([^,)]*,\s*([^)\n]+)\)/g,
  ];
  for (const f of sources) {
    const text = readFileSync(f, "utf8");
    for (const re of patterns) {
      for (const m of text.matchAll(re)) {
        found.push({ file: relative(root, f), name: (m[1] ?? "").trim() });
      }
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

  it("a thrown string or other non-Error keeps all its words", () => {
    expect(ipcMessage(acrossIpc("Folder: gone"))).toBe("Folder: gone");
    expect(ipcMessage(acrossIpc({ toString: () => "Note: hi" }))).toBe("Note: hi");
    expect(isProjectError(acrossIpc("Folder: gone"))).toBe(false);
    expect(ipcCode(acrossIpc("Folder: gone"))).toBeNull();
  });

  it("a name ending in Error goes, DOMException's AbortError too; any other name stays", () => {
    expect(ipcMessage(acrossIpc(new DOMException("The wait was stopped", "AbortError")))).toBe(
      "The wait was stopped",
    );
    expect(ipcMessage(acrossIpc(named("", "Folder: gone")))).toBe("Folder: gone");
    // why the guard below wants every name to end in `Error`
    expect(ipcMessage(acrossIpc(named("TurnedBack", "x")))).toBe("TurnedBack: x");
  });

  it("a batch that failed in main is refused with main's words, not Electron's wrapper", () => {
    expect(
      batchFailed(acrossIpc(new ProjectError("Folder is gone"), "project:applyBatch")),
    ).toEqual({ code: "batch.failed", message: 'The change failed: "Folder is gone"' });
  });

  it("guard: every error class's name in the source survives the unwrap", () => {
    const found = errorNames();
    // the scan finds the classes it is meant to (a broken scan must not pass by finding none)
    expect(found.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        '"CodedError"',
        '"ProjectError"',
        '"LocalPrefsError"',
        '"MessageError"',
        '"AbortError"',
      ]),
    );
    for (const { file, name } of found) {
      const literal = /^"([^"]*)"$|^'([^']*)'$/.exec(name);
      expect(literal, `${file}: an error's name must be a plain string (${name})`).not.toBeNull();
      const n = literal?.[1] ?? literal?.[2] ?? "";
      if (n === "") continue; // no name: Electron sends the words alone (validate.ts clears a track's)
      expect(n, `${file}: an error's name must end in "Error" (${n})`).toMatch(/Error$/);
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
