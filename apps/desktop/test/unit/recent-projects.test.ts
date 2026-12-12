import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ioOf } from "../../src/main/atomic-file.js";
import { addRecent } from "../../src/main/settings.js";
import { planMigration } from "../../src/main/settings-migrate.js";
import { StateSchema } from "../../src/shared/state-schema.js";
import { registerProjectCommands } from "../../src/ui/commands/project.js";
import { getCommands } from "../../src/ui/commands/registry.js";
import * as project from "../../src/ui/project.js";

// Exercise each boundary independently so an earlier trim cannot hide a second limit.
vi.mock("../../src/shared/recent-projects.js", () => ({ MAX_RECENT: 3 }));

const folders = ["/a", "/b", "/c", "/d"];

it("trims saved state to the shared recent project limit", () => {
  expect(StateSchema.parse({ recent: folders }).recent).toEqual(["/a", "/b", "/c"]);
});

it("moves a reopened project to the front before trimming", () => {
  expect(addRecent(folders, "/b")).toEqual(["/b", "/a", "/c"]);
});

it("locating a project replaces the old path and deduplicates the chosen folder before trimming", () => {
  expect(addRecent(folders, "/c", "/a")).toEqual(["/c", "/b", "/d"]);
  expect(addRecent(folders, "/a", "/a")).toEqual(["/a", "/b", "/c"]);
});

it("merges v1 projects first and removes duplicates before trimming", async () => {
  const dir = mkdtempSync(join(tmpdir(), "recent-"));
  try {
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ version: 1, recent: ["/b", "/a", "/c"] }),
    );
    const v1 = { version: 1, recent: ["/b", "/new"] };
    const { state } = await planMigration(dir, v1, { write: false, io: ioOf() });
    expect(state.recent).toEqual(["/b", "/new", "/a"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("registers only as many recent commands as the shared limit allows", ({ onTestFinished }) => {
  const recent = vi.spyOn(project, "getRecent").mockReturnValue(folders);
  onTestFinished(() => recent.mockRestore());
  onTestFinished(registerProjectCommands());
  const commands = getCommands().filter((c) => c.id.startsWith("file.openRecent."));
  expect(commands).toHaveLength(3);
});
