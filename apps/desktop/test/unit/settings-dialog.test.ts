import { describe, expect, it } from "vitest";
import { editorCommandError, FILE_MISSING } from "../../src/ui/shell/SettingsDialog.js";

describe("editor command check", () => {
  it("asks for {file} when a command has none", () => {
    expect(editorCommandError("kate --line {line}")).toBe(FILE_MISSING);
  });
  it("accepts a command with {file}, and an empty one (find an editor for me)", () => {
    expect(editorCommandError("code --goto {file}:{line}")).toBeUndefined();
    expect(editorCommandError("  ")).toBeUndefined();
  });
});
