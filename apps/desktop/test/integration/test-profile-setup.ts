import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { removeTestDir } from "./electron-harness.js";

// Direct launches inherit this file's paths. Let the child create them, as skipped files run no teardown.
const profile = join(tmpdir(), `kinetic-child-${randomBytes(12).toString("hex")}`);
process.env.KINETIC_USER_DATA = profile;
process.env.KINETIC_DIAGNOSTICS_DIR = join(profile, "diagnostics");
afterAll(() => removeTestDir(profile));
