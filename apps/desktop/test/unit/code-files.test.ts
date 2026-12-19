/**
 * The code files service (plan Task 48A): main reads, writes, creates, renames and deletes files
 * under the project's `components/` only. Names are checked by their text the same way on every
 * OS (the Windows cases run here as pure tests), links are followed only while they stay inside
 * `components/`, every change answers the change that takes it back, a change on a file that is
 * no longer as it was read is refused, and writes go through the shared `FileIo` seam, atomic
 * under fault injection and the slow-disk mode. Every refusal passes the refusal lint.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type Refusal, refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf, REAL_IO, renameWithRetry, slowIo } from "../../src/main/atomic-file.js";
import {
  applyCodeChange,
  keptName,
  listCodeFiles,
  readCodeFile,
} from "../../src/main/code-files.js";
import {
  type CodeAnswer,
  type CodeChange,
  codeFileRefusal,
  codeLanguage,
  MAX_CODE_BYTES,
  newCodeFileRefusal,
  sameCodeName,
} from "../../src/shared/code-files.js";
import { realTempDir as makeTempDir } from "../helpers/real-temp-dir.js";

/** Every temp folder a test made, removed after it. */
const made: string[] = [];
const realTempDir = (prefix: string) => {
  const d = makeTempDir(prefix);
  made.push(d);
  return d;
};

const noLinks = process.platform === "win32";
const hash = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

/** Every refusal a test saw: all must pass the refusal lint (checked once, at the end). */
const seen: Refusal[] = [];
function refusalOf(a: unknown): Refusal {
  const r = (a as { refusal?: Refusal }).refusal;
  if (!r) throw new Error(`expected a refusal, got ${JSON.stringify(a)}`);
  seen.push(r);
  return r;
}
function applied(a: CodeAnswer) {
  if ("refusal" in a) throw new Error(`refused: ${a.refusal.code} ${a.refusal.message}`);
  return a;
}

let dir: string;
const at = (rel: string) => join(dir, ...rel.split("/"));
const put = (rel: string, data: string | Buffer) => {
  mkdirSync(join(at(rel), ".."), { recursive: true });
  writeFileSync(at(rel), data);
};
const text = (rel: string) => readFileSync(at(rel), "utf8");
/** Files left in a folder that aren't the given ones (temp files a failed write left behind). */
const leftovers = (rel: string, keep: string[]) =>
  readdirSync(at(rel)).filter((n) => !keep.includes(n));

beforeEach(() => {
  dir = realTempDir("kinetic-code-");
  writeFileSync(join(dir, "project.json"), '{ "schemaVersion": 2 }');
  put("components/Title.ts", "export const a = 1;\n");
});
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("code file names (pure, every OS)", () => {
  const refused: [unknown, string][] = [
    ["", "code.badPath"],
    [42, "code.badPath"],
    ["project.json", "code.projectJson"],
    ["./project.json", "code.projectJson"],
    ["/etc/passwd", "code.badPath"],
    ["/components/A.ts", "code.badPath"],
    ["C:/Users/x/A.ts", "code.badPath"],
    ["c:components/A.ts", "code.badPath"],
    ["C:\\Users\\x\\A.ts", "code.badPath"],
    ["\\\\server\\share\\A.ts", "code.badPath"],
    ["//server/share/A.ts", "code.badPath"],
    ["components\\A.ts", "code.badPath"],
    ["components/..\\project.json", "code.badPath"],
    ["components/../project.json", "code.badPath"],
    ["../outside.ts", "code.badPath"],
    ["components/./A.ts", "code.badPath"],
    ["components//A.ts", "code.badPath"],
    ["components/A.ts/", "code.badPath"],
    ["components/A.ts.", "code.badPath"],
    ["components/A.ts ", "code.badPath"],
    ["components/CON.ts", "code.badPath"],
    ["components/lib/nul", "code.badPath"],
    ["components/com1.txt", "code.badPath"],
    ["components/CONIN$.ts", "code.badPath"],
    ["components/A.ts:stream", "code.badPath"],
    ["components/A\u0000.ts", "code.badPath"],
    ["components/a?.ts", "code.badPath"],
    [`components/${"a".repeat(300)}.ts`, "code.badPath"],
    [`components/${"a/".repeat(600)}A.ts`, "code.badPath"],
    ["components", "code.outsideComponents"],
    ["Components/A.ts", "code.outsideComponents"],
    ["lib/A.ts", "code.outsideComponents"],
    ["assets/logo.ts", "code.outsideComponents"],
  ];
  it.each(refused)("refuses %j as %s", (file, code) => {
    const r = codeFileRefusal(file);
    expect(r?.code).toBe(code);
    if (r) seen.push(r);
  });

  it("accepts files inside components/, folders too", () => {
    expect(codeFileRefusal("components/Title.ts")).toBeNull();
    expect(codeFileRefusal("components/lib/ease.ts")).toBeNull();
    expect(codeFileRefusal("components/.hidden.ts")).toBeNull();
  });

  it("makes only code and text files (any case of the extension)", () => {
    expect(newCodeFileRefusal("components/A.TS")).toBeNull();
    expect(newCodeFileRefusal("components/data.json")).toBeNull();
    for (const f of ["components/run.exe", "components/Makefile", "components/a.sh"]) {
      const r = newCodeFileRefusal(f);
      expect(r?.code).toBe("code.notCodeName");
      if (r) seen.push(r);
    }
    expect(newCodeFileRefusal("../x.ts")?.code).toBe("code.badPath");
  });

  it("compares names by the OS's case rule", () => {
    expect(sameCodeName("components/a.ts", "components/a.ts", false)).toBe(true);
    expect(sameCodeName("components/a.ts", "components/A.ts", false)).toBe(false);
    expect(sameCodeName("components/a.ts", "components/A.ts", true)).toBe(true);
    expect(sameCodeName("components/a.ts", "components/b.ts", true)).toBe(false);
  });
});

describe("reading", () => {
  it("gives the text and the hash of the bytes, BOM and CRLF kept", async () => {
    const bytes = Buffer.from("\uFEFFexport const a = 1;\r\n", "utf8");
    put("components/Bom.ts", bytes);
    const r = await readCodeFile(dir, "components/Bom.ts");
    expect(r).toEqual({
      file: "components/Bom.ts",
      text: bytes.toString("utf8"),
      hash: hash(bytes),
    });
  });

  it("refuses a missing file, naming the code files there are", async () => {
    const r = refusalOf(await readCodeFile(dir, "components/Titel.ts"));
    expect(r.code).toBe("code.missing");
    expect(r.accepted).toEqual(["components/Title.ts"]);
  });

  it("refuses a folder, a binary file, bytes that aren't UTF-8, and a file too big", async () => {
    mkdirSync(at("components/lib"));
    expect(refusalOf(await readCodeFile(dir, "components/lib")).code).toBe("code.notFile");
    put("components/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]));
    expect(refusalOf(await readCodeFile(dir, "components/logo.png")).code).toBe("code.notText");
    put("components/latin1.ts", Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    expect(refusalOf(await readCodeFile(dir, "components/latin1.ts")).code).toBe("code.notText");
    put("components/Big.ts", "a".repeat(MAX_CODE_BYTES + 1));
    expect(refusalOf(await readCodeFile(dir, "components/Big.ts")).code).toBe("code.tooLarge");
  });

  it("refuses project.json and names outside components/", async () => {
    expect(refusalOf(await readCodeFile(dir, "project.json")).code).toBe("code.projectJson");
    expect(refusalOf(await readCodeFile(dir, "components/../project.json")).code).toBe(
      "code.badPath",
    );
  });

  it.skipIf(noLinks)("refuses a link that leads outside components/", async () => {
    symlinkSync(join(dir, "project.json"), at("components/Sneaky.ts"));
    expect(refusalOf(await readCodeFile(dir, "components/Sneaky.ts")).code).toBe(
      "code.outsideComponents",
    );
    const elsewhere = realTempDir("kinetic-code-outside-");
    writeFileSync(join(elsewhere, "A.ts"), "x");
    symlinkSync(elsewhere, at("components/lib"));
    expect(refusalOf(await readCodeFile(dir, "components/lib/A.ts")).code).toBe(
      "code.outsideComponents",
    );
  });

  it.skipIf(noLinks)("refuses everything when components/ itself leads outside", async () => {
    const elsewhere = realTempDir("kinetic-code-outside-");
    writeFileSync(join(elsewhere, "A.ts"), "x");
    const other = realTempDir("kinetic-code-");
    writeFileSync(join(other, "project.json"), "{}");
    symlinkSync(elsewhere, join(other, "components"));
    expect(refusalOf(await readCodeFile(other, "components/A.ts")).code).toBe(
      "code.outsideComponents",
    );
  });

  it.skipIf(noLinks)("follows a link that stays inside components/", async () => {
    symlinkSync(at("components/Title.ts"), at("components/Alias.ts"));
    const r = await readCodeFile(dir, "components/Alias.ts");
    expect(r).toMatchObject({ text: "export const a = 1;\n" });
  });
});

describe("listing", () => {
  it("lists the files under components/, sorted, folders walked", async () => {
    put("components/lib/ease.ts", "x");
    put("components/B.tsx", "x");
    expect(await listCodeFiles(dir)).toEqual([
      "components/B.tsx",
      "components/Title.ts",
      "components/lib/ease.ts",
    ]);
  });

  it("is empty without a components folder", async () => {
    const other = realTempDir("kinetic-code-");
    expect(await listCodeFiles(other)).toEqual([]);
  });

  it.skipIf(noLinks)("leaves out links that lead outside", async () => {
    symlinkSync(join(dir, "project.json"), at("components/Sneaky.ts"));
    const elsewhere = realTempDir("kinetic-code-outside-");
    writeFileSync(join(elsewhere, "A.ts"), "x");
    symlinkSync(elsewhere, at("components/lib"));
    expect(await listCodeFiles(dir)).toEqual(["components/Title.ts"]);
  });
});

/** Applies `change`, then its undo, then the undo's undo (the redo): each must be applied. */
async function roundTrip(change: CodeChange, io = REAL_IO) {
  const done = applied(await applyCodeChange(dir, change, io));
  const undone = applied(await applyCodeChange(dir, done.undo, io));
  return { done, undone, redo: undone.undo };
}

describe("writing", () => {
  it("writes the text when the file is as read, and its undo puts the bytes back", async () => {
    const before = readFileSync(at("components/Title.ts"));
    const r = applied(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "export const a = 2;\n",
        expect: hash(before),
      }),
    );
    expect(text("components/Title.ts")).toBe("export const a = 2;\n");
    expect(r.touched).toEqual([{ file: "components/Title.ts" }]);
    expect(r.hash).toBe(hash("export const a = 2;\n"));
    expect(r.undo).toEqual({
      kind: "write",
      file: "components/Title.ts",
      text: "export const a = 1;\n",
      expect: hash("export const a = 2;\n"),
    });
    applied(await applyCodeChange(dir, r.undo));
    expect(readFileSync(at("components/Title.ts")).equals(before)).toBe(true);
    expect(leftovers("components", ["Title.ts"])).toEqual([]);
  });

  it("refuses when the file changed since it was read, writing nothing", async () => {
    writeFileSync(at("components/Title.ts"), "theirs\n");
    const r = refusalOf(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "mine\n",
        expect: hash("export const a = 1;\n"),
      }),
    );
    expect(r.code).toBe("code.changed");
    expect(text("components/Title.ts")).toBe("theirs\n");
  });

  it("refuses when another program saves between the read and the rename", async () => {
    // the other program saves just as the temp file is written
    const io = ioOf({
      writeFile: async (path, data) => {
        await REAL_IO.writeFile(path, data);
        if (String(path).endsWith(".tmp")) writeFileSync(at("components/Title.ts"), "theirs\n");
      },
    });
    const r = refusalOf(
      await applyCodeChange(
        dir,
        {
          kind: "write",
          file: "components/Title.ts",
          text: "mine\n",
          expect: hash("export const a = 1;\n"),
        },
        io,
      ),
    );
    expect(r.code).toBe("code.changed");
    expect(text("components/Title.ts")).toBe("theirs\n");
    expect(leftovers("components", ["Title.ts"])).toEqual([]);
  });

  it("a write that changes nothing touches nothing", async () => {
    const r = applied(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "export const a = 1;\n",
        expect: hash("export const a = 1;\n"),
      }),
    );
    expect(r.touched).toEqual([]);
  });

  it("refuses text that is too big or not text", async () => {
    const expect_ = hash("export const a = 1;\n");
    const big = refusalOf(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "é".repeat(MAX_CODE_BYTES / 2 + 1),
        expect: expect_,
      }),
    );
    expect(big.code).toBe("code.tooLarge");
    const nul = refusalOf(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "a\u0000b",
        expect: expect_,
      }),
    );
    expect(nul.code).toBe("code.notText");
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
  });

  it.skipIf(noLinks)("writes through a link inside components/, the link kept", async () => {
    symlinkSync(at("components/Title.ts"), at("components/Alias.ts"));
    applied(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Alias.ts",
        text: "via link\n",
        expect: hash("export const a = 1;\n"),
      }),
    );
    expect(text("components/Title.ts")).toBe("via link\n");
    expect(readdirSync(at("components")).sort()).toEqual(["Alias.ts", "Title.ts"]);
  });
});

describe("creating", () => {
  it("makes the file (and its folders); its undo deletes it, the redo makes it again", async () => {
    const { done, undone, redo } = await roundTrip({
      kind: "create",
      file: "components/lib/ease.ts",
      text: "export const ease = 1;\n",
    });
    expect(done.touched).toEqual([{ file: "components/lib/ease.ts" }]);
    expect(done.undo).toEqual({
      kind: "delete",
      file: "components/lib/ease.ts",
      expect: hash("export const ease = 1;\n"),
    });
    expect(undone.undo).toEqual({
      kind: "create",
      file: "components/lib/ease.ts",
      text: "export const ease = 1;\n",
    });
    expect(existsSync(at("components/lib/ease.ts"))).toBe(false);
    applied(await applyCodeChange(dir, redo));
    expect(text("components/lib/ease.ts")).toBe("export const ease = 1;\n");
    expect(leftovers("components/lib", ["ease.ts"])).toEqual([]);
  });

  it("makes components/ when the project has none", async () => {
    const other = realTempDir("kinetic-code-");
    writeFileSync(join(other, "project.json"), "{}");
    applied(await applyCodeChange(other, { kind: "create", file: "components/A.ts", text: "a" }));
    expect(readFileSync(join(other, "components", "A.ts"), "utf8")).toBe("a");
  });

  it("refuses a name that is taken, leaving it alone", async () => {
    const r = refusalOf(
      await applyCodeChange(dir, { kind: "create", file: "components/Title.ts", text: "x" }),
    );
    expect(r.code).toBe("code.exists");
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
  });

  it("refuses names that aren't code, project.json and anything outside components/", async () => {
    const codes = [];
    for (const file of ["components/run.sh", "project.json", "assets/A.ts", "../A.ts"])
      codes.push(refusalOf(await applyCodeChange(dir, { kind: "create", file, text: "x" })).code);
    expect(codes).toEqual([
      "code.notCodeName",
      "code.projectJson",
      "code.outsideComponents",
      "code.badPath",
    ]);
    expect(existsSync(join(dir, "assets"))).toBe(false);
  });

  it.skipIf(noLinks)("refuses to make a file through a folder link leading outside", async () => {
    const elsewhere = realTempDir("kinetic-code-outside-");
    symlinkSync(elsewhere, at("components/lib"));
    const r = refusalOf(
      await applyCodeChange(dir, { kind: "create", file: "components/lib/x/A.ts", text: "x" }),
    );
    expect(r.code).toBe("code.outsideComponents");
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("where hard links aren't allowed, falls back to a rename to the free name", async () => {
    const io = ioOf({
      link: async () => {
        throw Object.assign(new Error("not supported"), { code: "EPERM" });
      },
    });
    applied(await applyCodeChange(dir, { kind: "create", file: "components/B.ts", text: "b" }, io));
    expect(text("components/B.ts")).toBe("b");
    expect(leftovers("components", ["Title.ts", "B.ts"])).toEqual([]);
  });
});

describe("deleting", () => {
  it("retries a busy unlink when the file still matches", async () => {
    const file = "components/Title.ts";
    let tries = 0;
    const io = ioOf({
      unlink: async (p) => {
        if (++tries === 1) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        await REAL_IO.unlink(p);
      },
    });
    applied(await applyCodeChange(dir, { kind: "delete", file, expect: hash(text(file)) }, io));
    expect(tries).toBe(2);
    expect(existsSync(at(file))).toBe(false);
  });
  it.skipIf(noLinks)(
    "never unlinks a replacement link with identical bytes during a retry",
    async () => {
      const file = "components/Title.ts";
      put("components/Other.ts", text(file));
      let tries = 0;
      const io = ioOf({
        unlink: async (p) => {
          if (++tries === 1) {
            await REAL_IO.unlink(p);
            symlinkSync("Other.ts", p);
            throw Object.assign(new Error("busy"), { code: "EBUSY" });
          }
          await REAL_IO.unlink(p);
        },
      });
      const r = await applyCodeChange(dir, { kind: "delete", file, expect: hash(text(file)) }, io);
      expect(refusalOf(r).code).toBe("code.changed");
      expect(tries).toBe(1);
      expect(lstatSync(at(file)).isSymbolicLink()).toBe(true);
    },
  );
  it("deletes the file as read; its undo puts the same bytes back", async () => {
    const bytes = Buffer.from("\uFEFFa\r\nb", "utf8");
    put("components/Crlf.ts", bytes);
    const { done } = await roundTrip({
      kind: "delete",
      file: "components/Crlf.ts",
      expect: hash(bytes),
    });
    expect(done.touched).toEqual([{ file: "components/Crlf.ts" }]);
    expect(readFileSync(at("components/Crlf.ts")).equals(bytes)).toBe(true);
  });

  it("refuses a file changed since it was read, and a missing one", async () => {
    expect(
      refusalOf(
        await applyCodeChange(dir, {
          kind: "delete",
          file: "components/Title.ts",
          expect: hash("x"),
        }),
      ).code,
    ).toBe("code.changed");
    expect(existsSync(at("components/Title.ts"))).toBe(true);
    expect(
      refusalOf(
        await applyCodeChange(dir, {
          kind: "delete",
          file: "components/Gone.ts",
          expect: hash("x"),
        }),
      ).code,
    ).toBe("code.missing");
  });
});

describe("renaming", () => {
  const h1 = hash("export const a = 1;\n");

  it("moves the file (into a new folder too); its undo moves it back", async () => {
    const { done } = await roundTrip({
      kind: "rename",
      file: "components/Title.ts",
      to: "components/lib/Heading.ts",
      expect: h1,
    });
    expect(done.touched).toEqual([
      { file: "components/Title.ts" },
      { file: "components/lib/Heading.ts" },
    ]);
    expect(done.undo).toEqual({
      kind: "rename",
      file: "components/lib/Heading.ts",
      to: "components/Title.ts",
      expect: h1,
    });
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
    expect(existsSync(at("components/lib/Heading.ts"))).toBe(false);
  });

  it("refuses a taken name, a changed file, and a new name outside components/", async () => {
    put("components/Other.ts", "other");
    const codes = [];
    for (const [to, expect_] of [
      ["components/Other.ts", h1],
      ["components/New.ts", hash("stale")],
      ["project.json", h1],
      ["components/../x.ts", h1],
      ["components/New.exe", h1],
    ] as const)
      codes.push(
        refusalOf(
          await applyCodeChange(dir, {
            kind: "rename",
            file: "components/Title.ts",
            to,
            expect: expect_,
          }),
        ).code,
      );
    expect(codes).toEqual([
      "code.exists",
      "code.changed",
      "code.projectJson",
      "code.badPath",
      "code.notCodeName",
    ]);
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
    expect(text("components/Other.ts")).toBe("other");
  });

  it("a rename that only changes the case is allowed where names ignore case", async () => {
    const r = applied(
      await applyCodeChange(
        dir,
        { kind: "rename", file: "components/Title.ts", to: "components/TITLE.ts", expect: h1 },
        REAL_IO,
        true,
      ),
    );
    expect(r.touched).toHaveLength(2);
    expect(readdirSync(at("components"))).toEqual(["TITLE.ts"]);
  });

  it("a rename to the same name changes nothing", async () => {
    const r = applied(
      await applyCodeChange(dir, {
        kind: "rename",
        file: "components/Title.ts",
        to: "components/Title.ts",
        expect: h1,
      }),
    );
    expect(r.touched).toEqual([]);
  });
});

describe("malformed changes", () => {
  const bad: unknown[] = [
    null,
    "write",
    { kind: "move", file: "components/Title.ts" },
    { kind: "write", file: "components/Title.ts", text: 1, expect: "a".repeat(64) },
    { kind: "write", file: "components/Title.ts", text: "x", expect: "nope" },
    { kind: "create", file: "components/A.ts" },
    { kind: "rename", file: "components/Title.ts", expect: "a".repeat(64) },
  ];
  it.each(bad)("refuses %j as code.badChange", async (change) => {
    const r = refusalOf(await applyCodeChange(dir, change));
    expect(r.code).toBe("code.badChange");
  });
});

describe("the file seam (FileIo)", () => {
  const write = (text: string): CodeChange => ({
    kind: "write",
    file: "components/Title.ts",
    text,
    expect: hash("export const a = 1;\n"),
  });
  const fail = (code: string) => async () => {
    throw Object.assign(new Error(`${code} for the test`), { code });
  };

  it.each([
    [1, "EACCES", "code.unreadable"], // components/
    [3, "EIO", "code.ioFailed"], // the file
    [4, "EBUSY", "code.busy"], // the check just before unlink
  ] as const)(
    "keeps Undo retryable when link check %i fails with %s",
    async (atCheck, error, code) => {
      const file = "components/A.ts";
      const { undo } = applied(await applyCodeChange(dir, { kind: "create", file, text: "saved" }));
      let checks = 0;
      const io = ioOf({
        readlink: async (path) => {
          if (++checks === atCheck) return fail(error)();
          return REAL_IO.readlink(path);
        },
      });
      expect(refusalOf(await applyCodeChange(dir, undo, io)).code).toBe(code);
      expect(text(file)).toBe("saved");
      applied(await applyCodeChange(dir, undo, io));
      expect(existsSync(at(file))).toBe(false);
    },
  );

  it.each([true, false])(
    "cleans up only verifiable new folders after a link read fails (recovers: %s)",
    async (recovers) => {
      const empty = realTempDir("kinetic-code-empty-");
      let fault = false;
      const io = ioOf({
        mkdir: async (...args) => {
          await REAL_IO.mkdir(...args);
          fault = true;
        },
        readlink: async (path) => {
          if (fault) {
            fault = !recovers;
            return fail("EIO")();
          }
          return REAL_IO.readlink(path);
        },
      });
      const change = { kind: "create", file: "components/lib/A.ts", text: "x" };
      expect(refusalOf(await applyCodeChange(empty, change, io)).code).toBe("code.ioFailed");
      expect(readdirSync(empty)).toEqual(recovers ? [] : ["components"]);
      if (!recovers) expect(readdirSync(join(empty, "components/lib"))).toEqual([]);
    },
  );

  it("a disk error at any step leaves the file whole and no temp file behind", async () => {
    const cases: [Partial<typeof REAL_IO>, string][] = [
      [{ writeFile: fail("ENOSPC") }, "code.diskFull"],
      [{ rename: fail("EIO") }, "code.ioFailed"],
      [{ access: fail("EROFS") }, "code.readOnly"],
    ];
    for (const [part, code] of cases) {
      expect(refusalOf(await applyCodeChange(dir, write("mine\n"), ioOf(part))).code).toBe(code);
      expect(text("components/Title.ts")).toBe("export const a = 1;\n");
      expect(leftovers("components", ["Title.ts"])).toEqual([]);
    }
  });

  it("a rename Windows reports busy is tried again and lands", async () => {
    let tries = 0;
    const io = ioOf({
      rename: async (from, to) => {
        if (++tries === 1) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        await REAL_IO.rename(from, to);
      },
    });
    applied(await applyCodeChange(dir, write("mine\n"), io));
    expect(text("components/Title.ts")).toBe("mine\n");
    expect(tries).toBe(2);
  });

  it("a create that fails to write leaves no file and no temp file", async () => {
    const r = refusalOf(
      await applyCodeChange(
        dir,
        { kind: "create", file: "components/B.ts", text: "b" },
        ioOf({ writeFile: fail("ENOSPC") }),
      ),
    );
    expect(r.code).toBe("code.diskFull");
    expect(leftovers("components", ["Title.ts"])).toEqual([]);
  });

  it("every change works in the slow-disk mode", async () => {
    const io = slowIo(REAL_IO, 20);
    const created = applied(
      await applyCodeChange(dir, { kind: "create", file: "components/S.ts", text: "s1" }, io),
    );
    const written = applied(
      await applyCodeChange(
        dir,
        { kind: "write", file: "components/S.ts", text: "s2", expect: created.hash ?? "" },
        io,
      ),
    );
    const renamed = applied(
      await applyCodeChange(
        dir,
        {
          kind: "rename",
          file: "components/S.ts",
          to: "components/T.ts",
          expect: written.hash ?? "",
        },
        io,
      ),
    );
    expect(await readCodeFile(dir, "components/T.ts", io)).toMatchObject({ text: "s2" });
    applied(
      await applyCodeChange(
        dir,
        { kind: "delete", file: "components/T.ts", expect: renamed.hash ?? "" },
        io,
      ),
    );
    expect(await listCodeFiles(dir, io)).toEqual(["components/Title.ts"]);
  });
});

describe("48A review fixes", () => {
  const h1 = hash("export const a = 1;\n");
  const fail = (code: string) => Object.assign(new Error(`${code} for the test`), { code });

  // On a case-insensitive volume, writing title.ts would overwrite Title.ts before the
  // rename even starts. Back the competing name with a separate file there. The link
  // still hits a real occupied destination, and rollback uses the original path.
  async function occupiedCaseRename(name: string, race: boolean) {
    const file = `components/${name}`;
    const to = `components/${name.toLowerCase()}`;
    const occupied = existsSync(at(to)) ? "occupied.ts" : name.toLowerCase();
    const other = `components/${occupied}`;
    put(other, "precious\n");
    const io = ioOf({
      link: async (from, target) => {
        if (target !== at(to)) return REAL_IO.link(from, target);
        // While the file sits at its temp name, another program can take its original name.
        if (race) put(file, "racer\n");
        return REAL_IO.link(from, at(other));
      },
    });
    const r = refusalOf(
      await applyCodeChange(dir, { kind: "rename", file, to, expect: h1 }, io, true),
    );
    expect(text(other)).toBe("precious\n");
    return { r, occupied };
  }

  it("a case-only rename never replaces another file (a case-sensitive folder on Windows or macOS)", async () => {
    const { r, occupied } = await occupiedCaseRename("Title.ts", false);
    expect(r.code).toBe("code.exists");
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
    expect(leftovers("components", ["Title.ts", occupied])).toEqual([]);
  });

  it("a case-only rename whose own name is taken meanwhile keeps the file at a name it lists, and says which (48A re-review N3)", async () => {
    const { r, occupied } = await occupiedCaseRename("Title.ts", true);
    // its own code: the file moved, and an agent must know where (48A re-review 2 R3)
    expect(r.code).toBe("code.kept");
    expect(r.message).toContain("components/Title.kept.ts");
    expect(text("components/Title.kept.ts")).toBe("export const a = 1;\n");
    expect(text("components/Title.ts")).toBe("racer\n");
    expect(leftovers("components", ["Title.ts", occupied, "Title.kept.ts"])).toEqual([]);
    expect(await listCodeFiles(dir)).toContain("components/Title.kept.ts");
  });

  it("the kept refusal stays short with long names (48A re-review 2 R2)", async () => {
    const long = `${"L".repeat(70)}.ts`;
    put(`components/${long}`, "export const a = 1;\n");
    const { r } = await occupiedCaseRename(long, true);
    expect(r.code).toBe("code.kept");
    expect(r.message.length).toBeLessThanOrEqual(200);
    expect(refusalLint(r, ["file", "to", "text", "expect", "kind"]).defaults).toEqual([]);
  });

  it("a kept name keeps the extension, and a dotfile with no stem gets the mark at its end", () => {
    expect(keptName("/p/components/Title.ts")(1)).toBe("/p/components/Title.kept.ts");
    expect(keptName("/p/components/Title.ts")(2)).toBe("/p/components/Title.kept.2.ts");
    expect(keptName("/p/components/.eslintrc")(1)).toBe("/p/components/.eslintrc.kept");
    expect(keptName("/p/components/README")(1)).toBe("/p/components/README.kept");
  });

  it("where links aren't allowed, a name whose look fails (EIO) is never renamed over", async () => {
    put("components/B.ts", "keep\n");
    let looks = 0;
    const io = ioOf({
      link: async () => {
        throw fail("EPERM");
      },
      lstat: async (p) => {
        // the free-name check passes once (a flaky disk), then the look before the rename fails
        if (p === at("components/B.ts") && ++looks === 1) throw fail("ENOENT");
        if (p === at("components/B.ts")) throw fail("EIO");
        return REAL_IO.lstat(p);
      },
    });
    const r = refusalOf(
      await applyCodeChange(
        dir,
        { kind: "rename", file: "components/Title.ts", to: "components/B.ts", expect: h1 },
        io,
      ),
    );
    expect(r.code).toBe("code.ioFailed");
    expect(text("components/B.ts")).toBe("keep\n");
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
  });

  it.skipIf(noLinks)(
    "refuses to move a link to another folder; renames it in its own",
    async () => {
      put("components/lib/real.ts", "real\n");
      symlinkSync("lib/real.ts", at("components/a.ts"));
      const hr = hash("real\n");
      const r = refusalOf(
        await applyCodeChange(dir, {
          kind: "rename",
          file: "components/a.ts",
          to: "components/deep/b.ts",
          expect: hr,
        }),
      );
      expect(r.code).toBe("code.linkMove");
      expect(existsSync(at("components/deep"))).toBe(false);
      expect(lstatSync(at("components/a.ts")).isSymbolicLink()).toBe(true);
      const done = applied(
        await applyCodeChange(dir, {
          kind: "rename",
          file: "components/a.ts",
          to: "components/b.ts",
          expect: hr,
        }),
      );
      expect(lstatSync(at("components/b.ts")).isSymbolicLink()).toBe(true);
      expect(text("components/b.ts")).toBe("real\n");
      applied(await applyCodeChange(dir, done.undo));
      expect(lstatSync(at("components/a.ts")).isSymbolicLink()).toBe(true);
    },
  );

  it("a create or rename that fails takes away the folders it made", async () => {
    const r = refusalOf(
      await applyCodeChange(
        dir,
        { kind: "create", file: "components/n1/n2/A.ts", text: "a" },
        ioOf({
          writeFile: async () => {
            throw fail("ENOSPC");
          },
        }),
      ),
    );
    expect(r.code).toBe("code.diskFull");
    expect(existsSync(at("components/n1"))).toBe(false);
    const io = ioOf({
      link: async () => {
        throw fail("EIO");
      },
      rename: async () => {
        throw fail("EIO");
      },
    });
    refusalOf(
      await applyCodeChange(
        dir,
        { kind: "rename", file: "components/Title.ts", to: "components/m1/T.ts", expect: h1 },
        io,
      ),
    );
    expect(existsSync(at("components/m1"))).toBe(false);
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
  });

  it("refuses text with a lone surrogate (it can't be written as UTF-8)", async () => {
    const w = refusalOf(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/Title.ts",
        text: "a\uD800b",
        expect: h1,
      }),
    );
    expect(w).toMatchObject({ code: "code.notText", field: "text" });
    const c = refusalOf(
      await applyCodeChange(dir, { kind: "create", file: "components/S.ts", text: "\uDC00" }),
    );
    expect(c.code).toBe("code.notText");
    expect(text("components/Title.ts")).toBe("export const a = 1;\n");
  });

  it("names a long file shortly in every refusal (the refusal lint's length)", async () => {
    const long = `components/${"a".repeat(250)}.ts`;
    refusalOf(await applyCodeChange(dir, { kind: "delete", file: long, expect: h1 }));
    put(long, "x");
    refusalOf(await applyCodeChange(dir, { kind: "delete", file: long, expect: h1 }));
    refusalOf(
      await applyCodeChange(dir, { kind: "write", file: long, text: "\u0000", expect: hash("x") }),
    );
    refusalOf(
      await applyCodeChange(dir, { kind: "create", file: `${long.slice(0, -3)}.exe`, text: "" }),
    );
  });

  it("Windows' CONIN$ and CONOUT$ are device names too", () => {
    for (const f of ["components/CONIN$", "components/conout$.ts"]) {
      const r = codeFileRefusal(f);
      expect(r?.code).toBe("code.badPath");
      if (r) seen.push(r);
    }
  });

  it("leaves temp files of writes in flight out of the list", async () => {
    put("components/.Title.ts.4242.1a0b1c2d3.tmp", "x");
    put("components/Title.ts.4242.2a0b1c2d3.tmp", "x");
    expect(await listCodeFiles(dir)).toEqual(["components/Title.ts"]);
  });

  it.skipIf(noLinks)(
    "a components link to nothing is unavailable (a drive not there now), not a disk error (48A re-review 2 R1)",
    async () => {
      const other = realTempDir("kinetic-code-");
      writeFileSync(join(other, "project.json"), "{}");
      symlinkSync(join(other, "gone"), join(other, "components"));
      const r = refusalOf(await readCodeFile(other, "components/y.ts"));
      expect(r.code).toBe("code.unavailable");
    },
  );

  const renameTitle = {
    kind: "rename",
    file: "components/Title.ts",
    to: "components/Next.ts",
    expect: h1,
  } as const;
  // A busy outside save must finish before the test reports a busy unlink (#512).
  async function replaceName(path: string, data: string, io = REAL_IO) {
    put("components/replacement.ts", data);
    await renameWithRetry(io, at("components/replacement.ts"), path);
  }

  it.each(["source", "destination"])(
    "busy unlink after linking a rename preserves a new %s",
    async (side) => {
      const { file, to } = renameTitle;
      let tries = 0;
      const io = ioOf({
        unlink: async (path) => {
          if (path === at(file) && ++tries === 1) {
            await replaceName(at(side === "source" ? file : to), "outside");
            throw fail("EBUSY");
          }
          await REAL_IO.unlink(path);
        },
      });
      expect(refusalOf(await applyCodeChange(dir, renameTitle, io)).code).toBe("code.changed");
      expect(tries).toBe(1);
      expect(text(file)).toBe(side === "source" ? "outside" : "export const a = 1;\n");
      if (side === "destination") expect(text(to)).toBe("outside");
      else expect(existsSync(at(to))).toBe(false);
    },
  );
  it.each(["neither", "source", "destination"])(
    "a busy rename preserves an in-place edit when %s is replaced afterwards",
    async (replacement) => {
      const { file, to } = renameTitle;
      let tries = 0;
      const io = ioOf({
        unlink: async (path) => {
          if (path === at(file) && ++tries === 1) {
            writeFileSync(path, "outside");
            if (replacement !== "neither")
              await replaceName(at(replacement === "source" ? file : to), "new");
            throw fail("EBUSY");
          }
          await REAL_IO.unlink(path);
        },
      });
      expect(refusalOf(await applyCodeChange(dir, renameTitle, io)).code).toBe("code.changed");
      expect(tries).toBe(1);
      expect(text(file)).toBe(replacement === "source" ? "new" : "outside");
      if (replacement === "neither") expect(existsSync(at(to))).toBe(false);
      else expect(text(to)).toBe(replacement === "destination" ? "new" : "outside");
    },
  );
  it.each(["outside", "export const a = 1;\n"])(
    "a busy rollback only unlinks the link it made (%j)",
    async (data) => {
      const { file, to } = renameTitle;
      const outside = ioOf({ rename: vi.fn(REAL_IO.rename).mockRejectedValueOnce(fail("EBUSY")) });
      let saved = false;
      let tries = 0;
      const io = ioOf({
        unlink: async (path) => {
          if (path === at(file)) throw fail("EIO");
          if (path === at(to) && ++tries === 1) {
            await replaceName(path, data, outside);
            saved = true;
            throw fail("EBUSY");
          }
          await REAL_IO.unlink(path);
        },
      });
      refusalOf(await applyCodeChange(dir, renameTitle, io));
      expect(tries).toBe(1);
      expect(saved).toBe(true); // identical bytes alone cannot prove the replacement happened
      expect(text(file)).toBe("export const a = 1;\n");
      expect(text(to)).toBe(data);
    },
  );

  it.each(["source", "destination"])(
    "the rename fallback rechecks the %s before trying again",
    async (side) => {
      const { file, to } = renameTitle;
      let tries = 0;
      const io = ioOf({
        link: async () => {
          throw fail("EXDEV");
        },
        rename: async (from, target) => {
          if (++tries === 1) {
            await replaceName(side === "source" ? from : target, "outside");
            throw fail("EBUSY");
          }
          await REAL_IO.rename(from, target);
        },
      });
      expect(refusalOf(await applyCodeChange(dir, renameTitle, io)).code).toBe(
        side === "source" ? "code.changed" : "code.exists",
      );
      expect(tries).toBe(1);
      expect(text(file)).toBe(side === "source" ? "outside" : "export const a = 1;\n");
      if (side === "destination") expect(text(to)).toBe("outside");
      else expect(existsSync(at(to))).toBe(false);
    },
  );
  it("the first step of a case-only rename refuses an outside save during a retry", async () => {
    let tries = 0;
    const io = ioOf({
      rename: async (from, to) => {
        if (++tries === 1) {
          await replaceName(from, "outside");
          throw fail("EBUSY");
        }
        await REAL_IO.rename(from, to);
      },
    });
    const r = await applyCodeChange(dir, { ...renameTitle, to: "components/TITLE.ts" }, io, true);
    expect(refusalOf(r).code).toBe("code.changed");
    expect(tries).toBe(1);
    expect(text(renameTitle.file)).toBe("outside");
  });
  it("an unlink Windows reports busy is tried again (a rename leaves one name)", async () => {
    let tries = 0;
    const io = ioOf({
      unlink: async (p) => {
        if (++tries === 1) throw fail("EBUSY");
        await REAL_IO.unlink(p);
      },
    });
    applied(
      await applyCodeChange(
        dir,
        { kind: "rename", file: "components/Title.ts", to: "components/T2.ts", expect: h1 },
        io,
      ),
    );
    expect(readdirSync(at("components"))).toEqual(["T2.ts"]);
  });

  it.skipIf(noLinks)("a write through a link names the file it changed too", async () => {
    put("components/b.ts", "b\n");
    symlinkSync("b.ts", at("components/a.ts"));
    const done = applied(
      await applyCodeChange(dir, {
        kind: "write",
        file: "components/a.ts",
        text: "b2\n",
        expect: hash("b\n"),
      }),
    );
    expect(done.touched).toEqual([{ file: "components/a.ts" }, { file: "components/b.ts" }]);
  });
});

describe("refusals", () => {
  it("every refusal seen passes the refusal lint (code, length, names the file, says what works)", () => {
    expect(seen.length).toBeGreaterThan(30);
    const problems = seen
      .map((r) => ({ r, lint: refusalLint(r, ["file", "to", "text", "expect", "kind"]) }))
      .filter(({ lint }) => lint.hard.length > 0 || lint.defaults.length > 0)
      .map(({ r, lint }) => `${r.code}: ${r.message} -> ${[...lint.hard, ...lint.defaults]}`);
    expect(problems).toEqual([]);
  });
});

describe("the viewer and editor's source language", () => {
  it.each(["ts", "TsX", "mts", "CTS"])("recognises an existing .%s file", (ext) => {
    expect(codeLanguage(`components/lib/a.${ext}`)).toBe("typescript");
  });
  it.each(["js", "cjs", "mjs", "jsx", "ts.js", "txt"])("keeps the .%s fallback", (ext) => {
    expect(codeLanguage(`components/lib/a.${ext}`)).toBe("javascript");
  });
});
