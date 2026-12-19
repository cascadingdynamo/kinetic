import { expect, it } from "vitest";
import { ioOf, TargetChanged } from "../../src/main/atomic-file.js";
import { replaceStagedFile } from "../../src/main/staged-file.js";

// Model a sync program restoring the modification time. Only the change time
// distinguishes its in-place write from the last read, even on a busy retry.
it.each([
  ["destination", 0],
  ["stage", 0],
  ["destination", 1],
  ["stage", 1],
] as const)("keeps an outside write to the %s after %i busy attempts", async (side, retries) => {
  const file = "studio";
  const before = Buffer.from("studio");
  const next = Buffer.from("chosen");
  const outside = Buffer.from("theirs");
  const destination = { ino: 1, bytes: before, ctimeMs: 10 };
  const stage = { ino: 2, bytes: next, ctimeMs: 10 };
  let attempts = 0;
  let checking = false;
  let readStage = false;
  let removed = false;
  function rewrite(entry: typeof destination) {
    entry.bytes = outside;
    entry.ctimeMs++;
    checking = false;
  }
  const io = ioOf({
    access: async () => {},
    stat: async () => ({ mode: 0o600, size: 6, mtimeMs: 10 }),
    writeNew: async () => {},
    chmod: async () => {
      stage.ctimeMs++;
    },
    lstat: async (path) => {
      if (checking && readStage && path === file && side === "stage") rewrite(stage);
      const { ino, ctimeMs } = path === file ? destination : stage;
      return {
        dev: 1,
        ino,
        ctimeMs,
        mtimeMs: 10,
        nlink: 1,
        size: 6,
        isFile: () => true,
        isDirectory: () => false,
        isSymbolicLink: () => false,
      };
    },
    readFile: async (_path, limit) => {
      expect(limit).toBe(6);
      readStage = true;
      if (checking && side === "destination") rewrite(destination);
      return stage.bytes;
    },
    rename: async () => {
      if (attempts++ < retries) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      destination.bytes = stage.bytes;
    },
    unlink: async () => {
      removed = true;
    },
  });
  const current = async () => {
    checking = attempts === retries;
    readStage = false;
    return destination.bytes;
  };
  await expect(replaceStagedFile(file, before, next, io, current)).rejects.toBeInstanceOf(
    TargetChanged,
  );
  expect(attempts).toBe(retries);
  expect(destination.bytes).toEqual(side === "destination" ? outside : before);
  expect(removed).toBe(side === "destination");
  if (side === "stage") expect(stage.bytes).toEqual(outside);
});
