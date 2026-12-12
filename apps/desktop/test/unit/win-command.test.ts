import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  launchFor,
  openInEditor,
  programFile,
  programOnPath,
  spawnDetached,
} from "../../src/main/editor.js";
import {
  CMD_MAX,
  cmdLine,
  EditorLaunchError,
  findWindowsProgram,
  longestLine,
  windowsLaunch,
} from "../../src/main/win-command.js";

// as PATHEXT spells it: Windows finds `code` as code.CMD
const SHIM = "C:\\Program Files\\Microsoft VS Code\\bin\\code.CMD";
const ENV = {
  PATH: "C:\\Windows;C:\\Program Files\\Microsoft VS Code\\bin",
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  ComSpec: "C:\\Windows\\system32\\cmd.exe",
  // defined variables a quoted name must never expand to
  x: "EXPANDED",
  PATH_: "EXPANDED",
  "x^": "EXPANDED",
};
const has = (...files: string[]) => {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return (p: string) => set.has(p.toLowerCase());
};

// ---------------------------------------------------------------------------------------------
// A model of what happens to the line on Windows: cmd.exe reads `/s /c "<line>"`, the batch file
// hands `%*` to the program it runs, and that program splits its command line. Checked against
// the real thing by the Windows-only tests at the bottom.

/** cmd.exe's percent pass on a command line (not in a batch file): only defined names expand. */
function percentPass(line: string, env: Record<string, string>): string {
  let out = "";
  for (let i = 0; i < line.length; i++) {
    const end = line[i] === "%" ? line.indexOf("%", i + 1) : -1;
    const name = end > i ? line.slice(i + 1, end) : "";
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
    if (name !== "" && key !== undefined) {
      out += env[key];
      i = end;
    } else out += line[i];
  }
  return out;
}

/** cmd.exe's special-character pass: `^` escapes, `"` toggles quoting, & | < > ( ) are commands. */
function specialPass(line: string): string {
  let out = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (quoted) {
      if (c === '"') quoted = false;
      out += c;
    } else if (c === "^") {
      out += line.charAt(++i);
    } else if (c === '"') {
      quoted = true;
      out += c;
    } else if ("&|<>()\r\n".includes(c)) {
      throw new Error(`cmd.exe would act on ${JSON.stringify(c)} in ${line}`);
    } else out += c;
  }
  return out;
}

/** How a program (Code.exe, node.exe) splits its command line (CommandLineToArgvW). */
function argvOf(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inArg = false;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === "\\") {
      let n = 0;
      while (line[i + n] === "\\") n++;
      if (line[i + n] === '"') {
        cur += "\\".repeat(Math.floor(n / 2));
        if (n % 2 === 1) cur += '"';
        else quoted = !quoted;
        i += n;
      } else {
        cur += "\\".repeat(n);
        i += n - 1;
      }
      inArg = true;
    } else if (c === '"') {
      quoted = !quoted;
      inArg = true;
    } else if ((c === " " || c === "\t") && !quoted) {
      if (inArg) out.push(cur);
      cur = "";
      inArg = false;
    } else {
      cur += c;
      inArg = true;
    }
  }
  if (inArg) out.push(cur);
  return out;
}

/** What code.cmd (`"%~dp0..\Code.exe" "%~dp0..\cli.js" %*`) hands Code.exe, per the model. */
function throughCmd(args: string[], env: Record<string, string> = ENV): string[] {
  const l = windowsLaunch("code", args, env, has(SHIM));
  expect(l.verbatim).toBe(true);
  expect(l.args.slice(0, 4)).toEqual(["/d", "/s", "/v:off", "/c"]);
  const c = l.args[4] as string;
  expect(c.startsWith('"') && c.endsWith('"')).toBe(true);
  // /s: the first and last quote go, then cmd.exe's two passes
  const line = specialPass(percentPass(c.slice(1, -1), { ...env, ...l.env }));
  const prefix = `"${SHIM}"`;
  expect(line.startsWith(prefix)).toBe(true);
  const tail = line.slice(prefix.length); // %* inside the batch file: not expanded again
  const inBatch = specialPass(`"C:\\VS\\Code.exe" "C:\\VS\\cli.js"${tail}`);
  return argvOf(inBatch).slice(2);
}

/** A small seeded generator, so a failing fuzz case can be found again. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const PRINTABLE = Array.from({ length: 0x7f - 0x20 }, (_, i) =>
  String.fromCharCode(0x20 + i),
).filter((c) => c !== '"');
const NASTY = [
  "C:\\Users\\me\\My Project\\components\\c.ts:12",
  "C:\\a & calc.exe\\x.ts",
  "C:\\a ^& b\\x.ts",
  "C:\\100% sure\\%x%\\%PATH_%\\x.ts",
  "C:\\%x^%\\%%\\%\\x.ts",
  "C:\\!x! and !PATH!\\x.ts",
  // a name that names the variables the line reads: expanded once, never chained
  "C:\\%KINETIC_EDITOR_ARG_1%\\%KINETIC_EDITOR_ARG_2%\\%KINETIC_EDITOR_ARG_25%.ts",
  "C:\\(x86) [1] {2}\\a, b; c=d\\x.ts",
  "C:\\it's `quoted` ~1 @a #b $c +d\\x.ts",
  "C:\\café\\日本語\\Ωmega\\😀.ts",
  "C:\\trailing\\",
  "C:\\two\\\\",
  "\\\\server\\share\\a b\\x.ts",
  "|<>*?",
  "^",
  "^^^",
  "%",
  "a%",
  "!",
  "",
  " ",
  "   lead and trail   ",
];

describe("cmd.exe quoting for .cmd and .bat editors (model of cmd.exe and CommandLineToArgvW)", () => {
  it("every printable ASCII character arrives unchanged, alone, doubled, inside and at the ends", () => {
    for (const c of PRINTABLE) {
      for (const a of [c, c + c, `a${c}b`, `${c}x`, `x${c}`, `C:\\p ${c} q\\f.ts:1`]) {
        expect(throughCmd([a]), JSON.stringify(a)).toEqual([a]);
      }
    }
  });

  it("every pair of the characters cmd.exe treats specially arrives unchanged", () => {
    const special = ["%", "!", "^", "&", "|", "<", ">", "(", ")", " ", ",", ";", "=", "\\", "x"];
    for (const a of special)
      for (const b of special) {
        const arg = `${a}${b}`;
        expect(throughCmd([arg, `${arg}z`]), JSON.stringify(arg)).toEqual([arg, `${arg}z`]);
      }
  });

  it("names with spaces, & ^ % ! ( ) , ; and non-ASCII arrive unchanged, several at once", () => {
    for (const a of NASTY)
      expect(throughCmd(["--goto", a]), JSON.stringify(a)).toEqual(["--goto", a]);
    expect(throughCmd(NASTY)).toEqual(NASTY);
  });

  it("random names (2000, fixed seed) arrive unchanged", () => {
    const pool = [...PRINTABLE, "é", "日", "😀", "\\", "\\\\", "%x%", "%PATH_%", "!x!", "^&"];
    const next = rng(82);
    for (let n = 0; n < 2000; n++) {
      const len = Math.floor(next() * 12);
      let a = "";
      for (let i = 0; i < len; i++) a += pool[Math.floor(next() * pool.length)];
      expect(throughCmd([a, "--x"]), JSON.stringify(a)).toEqual([a, "--x"]);
    }
  });

  it('writes no argument into the line: each comes from its own variable, empty ones as ""', () => {
    expect(cmdLine("C:\\b\\ed.cmd", ["%x%!&", "", "C:\\a\\"])).toEqual({
      line: '"C:\\b\\ed.cmd" "%KINETIC_EDITOR_ARG_1%" "" "%KINETIC_EDITOR_ARG_3%"',
      vars: { KINETIC_EDITOR_ARG_1: "%x%!&", KINETIC_EDITOR_ARG_3: "C:\\a\\\\" },
    });
  });
});

describe("windowsLaunch", () => {
  it("finds `code` as code.cmd through PATHEXT, not the extensionless script beside it", () => {
    const exists = has(SHIM, SHIM.replace(/\.CMD$/, ""));
    expect(findWindowsProgram("code", ENV, exists)).toBe(SHIM);
    expect(findWindowsProgram("code.cmd", ENV, has(SHIM))?.toLowerCase()).toBe(SHIM.toLowerCase());
    expect(findWindowsProgram("nope", ENV, exists)).toBeNull();
  });

  it("skips relative PATH folders and reads quoted ones", () => {
    const env = { PATH: '.;relative;"C:\\Quoted Dir"', PATHEXT: ".EXE;.CMD" };
    expect(findWindowsProgram("ed", env, has(".\\ed.exe", "C:\\Quoted Dir\\ed.cmd"))).toBe(
      "C:\\Quoted Dir\\ed.CMD",
    );
  });

  it("a .exe starts directly with its arguments as given", () => {
    const exe = "C:\\Program Files\\Kate\\bin\\kate.EXE";
    const env = { ...ENV, PATH: "C:\\Program Files\\Kate\\bin" };
    expect(windowsLaunch("kate", ["--line", "3", "C:\\a & b.ts"], env, has(exe))).toEqual({
      file: exe,
      args: ["--line", "3", "C:\\a & b.ts"],
      verbatim: false,
    });
  });

  it("a name that isn't found is refused, never handed to spawn bare (Windows would search the current folder)", () => {
    for (const name of ["ghost", "C:\\tools\\ed.BAT"]) {
      expect(() => windowsLaunch(name, ["x"], ENV, has())).toThrow(
        `Couldn't find ${name}. Check the editor command in Settings.`,
      );
      // marked as not there, so the toast says "find" as spawn's ENOENT does elsewhere
      expect(() => windowsLaunch(name, ["x"], ENV, has())).toThrow(
        expect.objectContaining({ notFound: true }),
      );
    }
  });

  it("a .bat named with its folder starts through cmd.exe", () => {
    const bat = "C:\\tools\\ed.BAT";
    const l = windowsLaunch(bat, ["x"], ENV, has(bat));
    expect(l.file).toBe(ENV.ComSpec);
    expect(l.args.at(-1)).toBe('""C:\\tools\\ed.BAT" "%KINETIC_EDITOR_ARG_1%""');
    expect(l.env).toEqual({ KINETIC_EDITOR_ARG_1: "x" });
  });

  it("refuses a double quote or a control character with a plain next step, never EINVAL", () => {
    for (const bad of ['say "hi"', "a\nb", "a\rb", "a\tb", "a\0b"]) {
      expect(() => windowsLaunch("code", [bad], ENV, has(SHIM))).toThrow(EditorLaunchError);
    }
    expect(() => windowsLaunch("code", ['say "hi"'], ENV, has(SHIM))).toThrow(
      "Couldn't start code: a .cmd editor can't take a double quote. Remove it from the editor command in Settings, or use the editor's .exe.",
    );
    expect(() => windowsLaunch("code", ["a\tb"], ENV, has(SHIM))).toThrow(
      "Couldn't start code: a .cmd editor can't take a control character. Remove it from the editor command in Settings, or use the editor's .exe.",
    );
  });

  it("refuses a .cmd whose own path has a % sign", () => {
    const odd = "C:\\100%\\code.cmd";
    expect(() => windowsLaunch(odd, [], ENV, has(odd))).toThrow(
      "Couldn't start code.cmd: its folder path has a % sign. Set the editor command in Settings to the editor's .exe.",
    );
  });

  const TOO_LONG =
    "Couldn't start code: the file's path is too long for a .cmd editor. Move the project to a shorter path, or use the editor's .exe in Settings.";

  it("refuses a line longer than cmd.exe reads, and accepts one just under", () => {
    const long = `C:\\${"a".repeat(CMD_MAX)}.ts`;
    expect(() => windowsLaunch("code", [long], ENV, has(SHIM))).toThrow(TOO_LONG);
    expect(() => windowsLaunch("code", [`C:\\${"a".repeat(7900)}`], ENV, has(SHIM))).not.toThrow();
  });

  it("counts the batch file's own line too: code.cmd adds its folder twice before %*", () => {
    const codeCmd = [
      "@echo off",
      "setlocal",
      '"%~dp0..\\Code.exe" "%~dp0..\\resources\\app\\out\\cli.js" %*',
      "endlocal",
    ].join("\r\n");
    const read = (p: string) => (p === SHIM ? codeCmd : null);
    const plain = () => "@echo off\r\nexit /b 0\r\n"; // hands nothing on: only our line counts
    const arg = `C:\\${"a".repeat(8080)}`; // fits our line, not code.cmd's
    expect(() => windowsLaunch("code", [arg], ENV, has(SHIM), plain)).not.toThrow();
    expect(() => windowsLaunch("code", [arg], ENV, has(SHIM), read)).toThrow(TOO_LONG);
    expect(() =>
      windowsLaunch("code", [`C:\\${"a".repeat(8050)}`], ENV, has(SHIM), read),
    ).not.toThrow();
    // a batch file that can't be read counts as its folder twice plus 64
    expect(
      longestLine(
        SHIM,
        `cmd /c ""${SHIM}" "%KINETIC_EDITOR_ARG_1%""`,
        { KINETIC_EDITOR_ARG_1: "x" },
        () => null,
      ),
    ).toBe(' "x"'.length + 2 * SHIM.length + 64);
  });

  it("only Windows takes this path: elsewhere the program and arguments go to spawn unchanged", () => {
    expect(launchFor("code.cmd", ["a & b"], "linux")).toEqual({
      file: "code.cmd",
      args: ["a & b"],
      verbatim: false,
    });
  });
});

describe("programFile: what counts as a program on disk", () => {
  type Fs = Parameters<typeof programFile>[1];
  const fail = () => {
    throw Object.assign(new Error("cannot follow"), { code: "UNKNOWN" });
  };
  const fs = (stat: () => { isFile(): boolean }, lstat: () => { isSymbolicLink(): boolean }) =>
    ({ statSync: stat, lstatSync: lstat }) as unknown as Fs;

  it("a plain file counts; a folder doesn't", () => {
    expect(
      programFile(
        "a",
        fs(() => ({ isFile: () => true }), fail),
      ),
    ).toBe(true);
    expect(
      programFile(
        "a",
        fs(() => ({ isFile: () => false }), fail),
      ),
    ).toBe(false);
  });

  it("a Microsoft Store app alias (stat can't follow it, lstat says link) counts", () => {
    expect(
      programFile(
        "kate.exe",
        fs(fail, () => ({ isSymbolicLink: () => true })),
      ),
    ).toBe(true);
  });

  it("nothing there, or something stat can't read that isn't a link, doesn't", () => {
    expect(programFile("a", fs(fail, fail))).toBe(false);
    expect(
      programFile(
        "a",
        fs(fail, () => ({ isSymbolicLink: () => false })),
      ),
    ).toBe(false);
  });
});

describe("spawnDetached through cmd.exe: a failing .cmd is never silent", () => {
  // node stands in for cmd.exe, so this runs everywhere; the Windows block below uses the real one.
  // The code has no spaces or quotes: on Windows a verbatim launch passes it unquoted.
  const via = (code: string) => () => ({
    file: process.execPath,
    args: ["-e", code],
    verbatim: true,
  });

  it("an exit code other than 0 is a plain error", async () => {
    await expect(spawnDetached("code", [], via("process.exit(1)"), 5000)).rejects.toThrow(
      "Couldn't start code. Check the editor command in Settings.",
    );
  });

  it("exit code 0, or still running after the wait, counts as started", async () => {
    await expect(spawnDetached("code", [], via("process.exit(0)"), 5000)).resolves.toBeUndefined();
    await expect(
      spawnDetached("code", [], via("setTimeout(Object,1500)"), 100),
    ).resolves.toBeUndefined();
  });

  it("a refusal from the launch comes through as it is", async () => {
    const refuse = () => {
      throw new EditorLaunchError("Couldn't find ghost. Check the editor command in Settings.");
    };
    await expect(spawnDetached("ghost", [], refuse)).rejects.toThrow("Couldn't find ghost.");
  });
});

// ---------------------------------------------------------------------------------------------
// The real thing: cmd.exe, a batch file's %* and node's argv. The Windows CI job runs these.

const temps: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A folder (with an awkward name) holding `name`.cmd, which records the arguments it gets. */
function fakeEditor(name: string): { bin: string; out: string } {
  const root = mkdtempSync(join(tmpdir(), "kinetic-wincmd-"));
  temps.push(root);
  const bin = join(root, "bin (x86) & co");
  mkdirSync(bin);
  const out = join(root, "args.json");
  writeFileSync(
    join(bin, "dump.cjs"),
    `require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));\n`,
  );
  // the shape of VS Code's code.cmd: a program, a script, then %*
  writeFileSync(
    join(bin, `${name}.cmd`),
    `@echo off\r\nsetlocal\r\n"${process.execPath}" "%~dp0dump.cjs" %*\r\nendlocal\r\n`,
  );
  writeFileSync(join(bin, name), "#!/bin/sh\necho not for Windows\n"); // as VS Code ships it
  return { bin, out };
}

describe.runIf(process.platform === "win32")(
  "on Windows: a real .cmd gets the names unchanged",
  () => {
    it("every awkward name reaches the program behind a .cmd unchanged", () => {
      const { bin, out } = fakeEditor("code");
      const env = { ...process.env, PATH: `${bin};${process.env.PATH ?? ""}`, x: "EXPANDED" };
      const names = [...NASTY.filter((n) => n !== ""), ...PRINTABLE.map((c) => `a${c}b`)];
      for (let i = 0; i < names.length; i += 25) {
        const args = names.slice(i, i + 25);
        const l = windowsLaunch("code", args, env, existsSync);
        rmSync(out, { force: true });
        const r = spawnSync(l.file, l.args, {
          env: { ...env, ...l.env },
          windowsVerbatimArguments: l.verbatim,
          windowsHide: true,
          encoding: "utf8",
        });
        expect(r.status, r.stderr).toBe(0);
        expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(args);
      }
    });

    // Store app aliases: winget is one on the hosted runners; skipped where there is none
    const apps = join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps");
    const alias = ["winget.exe"]
      .map((n) => join(apps, n))
      .find((p) => {
        try {
          return lstatSync(p).isSymbolicLink();
        } catch {
          return false;
        }
      });
    it.runIf(alias !== undefined)(
      "a Microsoft Store app alias is found on PATH and really starts",
      () => {
        const env = { ...process.env, PATH: apps };
        expect(programFile(alias as string)).toBe(true);
        const l = launchFor("winget", ["--version"], "win32", env);
        expect(l.file.toLowerCase()).toBe((alias as string).toLowerCase());
        const r = spawnSync(l.file, l.args, {
          encoding: "utf8",
          timeout: 60_000,
          windowsHide: true,
        });
        expect(r.error).toBeUndefined();
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout).toMatch(/\d+\.\d+/);
      },
      90_000,
    );

    it("a .cmd that fails gives a plain error, not silence", async () => {
      const { bin } = fakeEditor("code");
      writeFileSync(join(bin, "broken.cmd"), "@echo off\r\nexit /b 3\r\n");
      vi.stubEnv("PATH", `${bin};${process.env.PATH ?? ""}`);
      await expect(spawnDetached("broken", ["x"])).rejects.toThrow(
        "Couldn't start broken. Check the editor command in Settings.",
      );
    }, 30_000);

    it("Open in editor finds `code` on PATH and opens an awkwardly named project file", async () => {
      const { bin, out } = fakeEditor("code");
      vi.stubEnv("PATH", `${bin};${process.env.PATH ?? ""}`);
      expect(await programOnPath("code")).toBe(true);
      const dir = join(
        mkdtempSync(join(tmpdir(), "kinetic-wincmd-")),
        "proj & (x) 100% !a! ^b, c; é 日本",
      );
      temps.push(join(dir, ".."));
      mkdirSync(join(dir, "components"), { recursive: true });
      writeFileSync(join(dir, "components", "c d.ts"), "x\n");
      await openInEditor({ dir }, "components/c d.ts", 3);
      const deadline = Date.now() + 15_000;
      // timing-budget: a hang bound on an outside editor process (Windows only), not a speed claim
      while (!existsSync(out) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      const got = JSON.parse(readFileSync(out, "utf8")) as string[];
      expect(got[0]).toBe("--goto");
      expect(got[1]?.endsWith(join("components", "c d.ts:3"))).toBe(true);
      expect(got[1]).toContain("proj & (x) 100% !a! ^b, c; é 日本");
    }, 30_000);
  },
);
