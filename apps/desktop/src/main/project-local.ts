/**
 * Project-local prefs (plan Task 10): `<project>/.kinetic/prefs.json`, in the keyed-file format of
 * settings.json (`{ "version": 2, "values": { "<setting id>": value } }`; unknown ids and fields
 * kept, atomic writes). They belong to this computer and this project, so they are never shared:
 * creating `.kinetic` also writes `.kinetic/.gitignore` containing `*`, whatever the project's own
 * ignore file says. Loading never creates anything. A `.kinetic` or `prefs.json` that is a link
 * (or a `.kinetic` that is a file) is never written through: a shared project can't make Kinetic
 * write outside its folder.
 */
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { KeyedFile, type SettingsIo } from "./keyed-file.js";

export const LOCAL_DIR = ".kinetic";
export const LOCAL_FILE = "prefs.json";

/** What is at `path` without following a link: "missing", "dir", "file" or "link". */
async function kindOf(path: string): Promise<"missing" | "dir" | "file" | "link"> {
  try {
    const s = await fsp.lstat(path);
    if (s.isSymbolicLink()) return "link";
    return s.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

export class ProjectLocalPrefs {
  private constructor(
    private readonly folder: string,
    private readonly file: KeyedFile,
  ) {}

  /** Loads `<projectDir>/.kinetic/prefs.json`. Never throws: anything unusable reads as no values. */
  static async load(projectDir: string, io: Partial<SettingsIo> = {}): Promise<ProjectLocalPrefs> {
    const folder = join(projectDir, LOCAL_DIR);
    let usable: boolean;
    try {
      const kind = await kindOf(folder);
      // a missing folder is made on the first write (`ensureFolder`)
      usable =
        kind === "missing" ||
        (kind === "dir" && (await kindOf(join(folder, LOCAL_FILE))) !== "link");
    } catch {
      usable = false;
    }
    // not usable: no values, and every write is refused by `ensureFolder`
    const file = usable
      ? (await KeyedFile.load(folder, LOCAL_FILE, io, false)).file
      : KeyedFile.inMemory(folder, LOCAL_FILE, {});
    return new ProjectLocalPrefs(folder, file);
  }

  /** The stored values, as in the file (unchecked: read them through `resolveValue`). */
  values(): Readonly<Record<string, unknown>> {
    return this.file.values();
  }

  /** Stores `value` (undefined removes it). Rejects, changing nothing, if it can't be written. */
  async set(id: string, value: unknown): Promise<void> {
    await this.ensureFolder();
    if (value === undefined) await this.file.remove(id);
    else await this.file.set(id, value);
  }

  /** Makes `.kinetic` (and its `.gitignore`) if needed; refuses a link or a file in its place. */
  private async ensureFolder(): Promise<void> {
    const kind = await kindOf(this.folder);
    if (kind === "link") throw new Error(`${LOCAL_DIR} is a link; Kinetic won't write through it`);
    if (kind === "file") throw new Error(`${LOCAL_DIR} is a file, not a folder`);
    if (kind === "missing") await fsp.mkdir(this.folder);
    if ((await kindOf(join(this.folder, LOCAL_FILE))) === "link")
      throw new Error(`${LOCAL_DIR}/${LOCAL_FILE} is a link; Kinetic won't write through it`);
    try {
      await fsp.writeFile(join(this.folder, ".gitignore"), "*\n", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}
