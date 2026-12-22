import { expect, it } from "vitest";
import { roomToFree } from "../../src/shared/disk-room.js";

it("rounds the room to free up, in gigabytes from one on", () => {
  expect(roomToFree(1)).toEqual({ mb: 1 });
  expect(roomToFree(999_000_000)).toEqual({ mb: 999 });
  expect(roomToFree(1e9)).toEqual({ gb: 1 });
  expect(roomToFree(1.15e9)).toEqual({ gb: 1.2 });
});
