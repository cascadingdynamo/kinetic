import { constants, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { projectFs, withinProject } from "../../src/main/project-boundary.js";

/** A disk made of links only: `links[path]` is a link's text; anything else is a plain entry. */
function disk(links: Record<string, string>, failing: string[] = []) {
  const asked: string[] = [];
  const readlink = async (p: string) => {
    asked.push(p);
    if (failing.includes(p)) throw Object.assign(new Error("EIO"), { code: "EIO" });
    const to = links[p];
    if (to === undefined) throw Object.assign(new Error("EINVAL"), { code: "EINVAL" });
    return to;
  };
  return { asked, readlink };
}

describe("withinProject, posix", () => {
  const root = "/home/u/proj";
  const at = (target: string, links: Record<string, string> = {}) =>
    withinProject(root, target, { platform: "linux", readlink: disk(links).readlink });

  it.each([
    ["/home/u/proj", true],
    ["/home/u/proj/components/A.ts", true],
    ["/home/u/proj2/x", false],
    ["/home/u", false],
    ["/", false],
    ["/home/u/proj/../other", false],
    ["/home/u/proj//a", false],
    ["components/A.ts", false],
    ["/home/u/proj/a\0b", false],
  ])("%s: %s", async (target, ok) => {
    expect(await at(target)).toBe(ok);
  });

  it("follows a link only when its target is inside, judged from the link's text", async () => {
    const { asked, readlink } = disk({
      "/home/u/proj/node_modules/pkg": "../packages/pkg",
      "/home/u/proj/node_modules/abs": "/home/u/proj/packages/abs",
      "/home/u/proj/node_modules/out": "../../outside",
      "/home/u/proj/node_modules/far": "/etc",
      "/home/u/proj/chain": "node_modules/pkg",
      "/home/u/proj/loop": "loop",
    });
    const o = { platform: "linux" as const, readlink };
    expect(await withinProject(root, "/home/u/proj/node_modules/pkg/index.js", o)).toBe(true);
    expect(await withinProject(root, "/home/u/proj/node_modules/abs/index.js", o)).toBe(true);
    expect(await withinProject(root, "/home/u/proj/chain/index.js", o)).toBe(true);
    expect(await withinProject(root, "/home/u/proj/node_modules/out/x.js", o)).toBe(false);
    expect(await withinProject(root, "/home/u/proj/node_modules/far/passwd", o)).toBe(false);
    expect(await withinProject(root, "/home/u/proj/loop/x", o)).toBe(false);
    expect(asked.filter((p) => p !== root && !p.startsWith(`${root}/`))).toEqual([]);
  });

  it("refuses when the disk can't say whether something is a link", async () => {
    const { readlink } = disk({}, ["/home/u/proj/node_modules"]);
    const o = { platform: "linux" as const, readlink };
    expect(await withinProject(root, "/home/u/proj/node_modules/x.js", o)).toBe(false);
  });

  it("lets a missing path through: the disk says it is missing, inside", async () => {
    const readlink = async () => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    };
    expect(
      await withinProject(root, "/home/u/proj/gone/x.js", { platform: "linux", readlink }),
    ).toBe(true);
  });
});

describe("withinProject, Windows path forms as text", () => {
  const root = "C:\\Users\\u\\proj";
  const at = (target: string, links: Record<string, string> = {}) =>
    withinProject(root, target, { platform: "win32", readlink: disk(links).readlink });

  it.each([
    ["C:\\Users\\u\\proj\\components\\A.ts", true, "inside"],
    ["c:\\Users\\u\\proj\\components\\A.ts", true, "drive letter case"],
    ["C:\\Users\\u\\PROJ\\components\\A.ts", false, "a folder name in another case"],
    ["C:\\Users\\u\\proj2\\A.ts", false, "a sibling with the same start"],
    ["D:\\Users\\u\\proj\\A.ts", false, "another drive"],
    ["\\\\host\\share\\proj\\A.ts", false, "UNC"],
    ["//host/share/A.ts", false, "UNC with slashes"],
    ["\\\\?\\C:\\Users\\u\\proj\\A.ts", false, "a device path"],
    ["\\\\.\\C:\\Users\\u\\proj\\A.ts", false, "a device namespace path"],
    ["C:Users\\u\\proj\\A.ts", false, "drive-relative"],
    ["\\Users\\u\\proj\\A.ts", false, "root-relative"],
    ["C:\\Users\\u\\proj\\A.ts:secret", false, "a stream name"],
    ["C:\\Users\\u\\proj\\A.ts.", false, "a trailing dot"],
    ["C:\\Users\\u\\proj\\lib \\A.ts", false, "a trailing space"],
    ["C:\\Users\\u\\proj\\..\\x", false, "a climb"],
    ["C:/Users/u/proj/A.ts", false, "forward slashes"],
    ["C:\\Users\\u\\proj\\node_modules\\x\\con", false, "a device name"],
    ["C:\\Users\\u\\proj\\Aux.js", false, "a device name with an ending"],
    ["C:\\Users\\u\\proj\\COM1\\A.ts", false, "a device name as a folder"],
    ["C:\\Users\\u\\proj\\CONIN$", false, "a console name"],
    ["C:\\Users\\u\\proj\\console.ts", true, "a name that only starts like one"],
  ])("%s: %s (%s)", async (target, ok) => {
    expect(await at(target)).toBe(ok);
  });

  it.each([
    ["C:\\Users\\u\\proj\\packages\\pkg\\", true, "a junction inside"],
    ["..\\packages\\pkg", true, "a relative link inside"],
    ["C:\\outside\\", false, "a junction outside"],
    ["\\\\127.0.0.1\\nonexistent", false, "a link to a network share"],
    ["\\\\?\\Volume{0}\\", false, "a volume mount point"],
    ["\\\\?\\C:\\Users\\u\\proj\\packages\\pkg", false, "a device path, though inside"],
    ["C:x", false, "drive-relative link text"],
    ["D:pkg", false, "drive-relative link text on another drive"],
    ["\\pkg", false, "root-relative link text"],
    ["..\\pkg.", false, "link text with a trailing dot"],
    ["..\\nul", false, "link text naming a device"],
  ])("a link whose text is %s: %s (%s)", async (text, ok) => {
    const { asked, readlink } = disk({ "C:\\Users\\u\\proj\\node_modules\\pkg": text });
    const target = "C:\\Users\\u\\proj\\node_modules\\pkg\\index.js";
    expect(await withinProject(root, target, { platform: "win32", readlink })).toBe(ok);
    // judged from the link's text alone: nothing past an outside link is asked about
    if (!ok) expect(asked.at(-1)).toBe("C:\\Users\\u\\proj\\node_modules\\pkg");
    expect(asked.filter((p) => p !== root && !p.startsWith(`${root}\\`))).toEqual([]);
  });
});

/** The file calls of esbuild's Go runtime: the members of its stand-in fs (wasm_exec.js). */
function goFsMembers(): string[] {
  const file = createRequire(import.meta.url).resolve("esbuild-wasm/wasm_exec.js");
  const text = readFileSync(file, "utf8");
  const body = /globalThis\.fs = \{([\s\S]*?)\n\t\t\};/.exec(text)?.[1] ?? "";
  return [...body.matchAll(/^\t\t\t(\w+)[(:]/gm)].map((m) => m[1] as string);
}

type Callback = (err: NodeJS.ErrnoException | null, value?: unknown) => void;
/** A disk that records each call and answers every one as an empty success. */
function recordingDisk() {
  const calls: string[] = [];
  const answer =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${name} ${String(args[0])}`);
      const cb = args.at(-1) as Callback;
      if (name === "readlink") return cb(Object.assign(new Error("EINVAL"), { code: "EINVAL" }));
      cb(null, name === "open" ? 42 : name === "readdir" ? [] : {});
    };
  const fs = Object.fromEntries(
    ["open", "stat", "lstat", "readdir", "readlink", "fstat", "close", "read"].map((n) => [
      n,
      answer(n),
    ]),
  );
  return { calls, fs: { ...fs, constants } as never };
}
const call = (fn: (...a: unknown[]) => void, ...args: unknown[]) =>
  new Promise<{ err: NodeJS.ErrnoException | null; value?: unknown }>((done) =>
    fn(...args, (err: NodeJS.ErrnoException | null, value?: unknown) => done({ err, value })),
  );

describe("projectFs", () => {
  const root = "/home/u/proj";

  it("has every file call of esbuild's Go runtime", () => {
    const members = goFsMembers();
    expect(members.length).toBeGreaterThan(20);
    const guard = projectFs(root, { platform: "linux" });
    expect(members.filter((m) => !(m in guard))).toEqual([]);
  });

  it("asks the disk about nothing outside, and refuses every change", async () => {
    const { calls, fs } = recordingDisk();
    const g = projectFs(root, { platform: "linux", fs }) as unknown as Record<
      string,
      (...a: unknown[]) => void
    >;
    for (const name of ["stat", "lstat", "readlink"])
      expect((await call(g[name] as never, "/home/u")).err?.code).toBe("EACCES");
    for (const name of ["stat", "lstat", "readdir", "readlink"])
      expect((await call(g[name] as never, "/home/u/proj2/x")).err?.code).toBe("ENOENT");
    // a folder above the project opens and lists as an empty folder, unseen
    expect(await call(g.readdir as never, "/home/u")).toEqual({ err: null, value: [] });
    const above = await call(g.open as never, "/home/u", constants.O_RDONLY, 0);
    expect((await call(g.fstat as never, above.value)).value).toMatchObject({ mode: 0o40755 });
    expect((await call(g.close as never, above.value)).err).toBeNull();
    expect((await call(g.open as never, "/etc/passwd", 0, 0)).err?.code).toBe("ENOENT");
    const writing = [constants.O_WRONLY, constants.O_RDWR, constants.O_CREAT, constants.O_TRUNC];
    for (const flags of writing)
      expect((await call(g.open as never, `${root}/a.ts`, flags, 0o666)).err?.code).toBe("EACCES");
    for (const name of ["mkdir", "unlink", "rename", "rmdir", "symlink", "utimes", "truncate"])
      expect((await call(g[name] as never, `${root}/a.ts`, 0)).err).not.toBeNull();
    expect(calls.filter((c) => !c.includes(root) || c.includes("proj2"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("open"))).toEqual([]);
  });

  it("reads files inside through the descriptors it opened, and only those", async () => {
    const { calls, fs } = recordingDisk();
    const g = projectFs(root, { platform: "linux", fs }) as unknown as Record<
      string,
      (...a: unknown[]) => void
    >;
    const opened = await call(g.open as never, `${root}/a.ts`, constants.O_RDONLY, 0);
    expect(opened).toEqual({ err: null, value: 42 });
    expect((await call(g.fstat as never, 42)).err).toBeNull();
    expect((await call(g.fstat as never, 7)).err?.code).toBe("EBADF");
    expect((await call(g.read as never, 7, new Uint8Array(1), 0, 1, null)).err?.code).toBe("EBADF");
    expect((await call(g.close as never, 42)).err).toBeNull();
    expect((await call(g.close as never, 42)).err?.code).toBe("EBADF");
    expect(calls.filter((c) => c.startsWith("fstat") || c.startsWith("close"))).toEqual([
      "fstat 42",
      "close 42",
    ]);
  });

  it.each([
    ["win32", null],
    ["linux", "ENOENT"],
  ] as const)("answers the Windows probe itself on %s", async (platform, code) => {
    const { calls, fs } = recordingDisk();
    const g = projectFs(root, { platform, fs }) as unknown as Record<
      string,
      (...a: unknown[]) => void
    >;
    expect((await call(g.stat as never, "C:\\")).err?.code ?? null).toBe(code);
    expect(calls).toEqual([]);
  });
});
