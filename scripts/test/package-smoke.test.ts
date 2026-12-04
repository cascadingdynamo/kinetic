/**
 * smoke.sh's verdict on a fake launcher that prints a smoke line, as the packaged app does under
 * KINETIC_SMOKE=1. A stub xvfb-run (first on PATH) just runs its command. Linux only, needs jq.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const smoke = join(root, "scripts/package/smoke.sh");
const hasJq = spawnSync("jq", ["--version"]).status === 0;

const enabled = process.platform === "linux" && hasJq;
// Made only where the tests run: a skipped file never runs its afterAll, so a folder made at load
// time stayed behind on Windows and on Linux without jq (the temp guard caught it).
const dir = enabled ? mkdtempSync(join(tmpdir(), "kinetic-smoke-test-")) : "";
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const script = (name: string, body: string) => {
  const p = join(dir, name);
  if (!enabled) return p;
  writeFileSync(p, `#!/usr/bin/env bash\n${body}`);
  chmodSync(p, 0o755);
  return p;
};
script(
  "xvfb-run",
  'while [ "$1" = -a ] || [ "$1" = -s ]; do [ "$1" = -s ] && shift; shift; done\nexec "$@"\n',
);
/** Reports the sandbox on, like the AppImage where user namespaces are allowed. */
const launcher = script(
  "fake-kinetic",
  'printf \'{"smoke":"ok","sandbox":true,"userData":"%s/Kinetic"}\\n\' "$XDG_CONFIG_HOME"\n',
);

/**
 * Opens like the real app, but its export crashes the way the CLI does: a JSON error line on
 * stdout, a line on stderr, a session log and a crash report in its profile, exit 70.
 */
const crashing = script(
  "fake-kinetic-crash",
  `d="$XDG_CONFIG_HOME/Kinetic"
if [ "$1" != export ]; then
  printf '{"smoke":"ok","sandbox":true,"userData":"%s"}\\n' "$d"
  exit 0
fi
mkdir -p "$d/diagnostics/logs" "$d/diagnostics/crashes/c-1"
echo '{"level":"error","msg":"render host failed to start: the log line"}' >"$d/diagnostics/logs/s.jsonl"
echo '{"id":"c-1","message":"the crash report"}' >"$d/diagnostics/crashes/c-1/report.json"
echo 'the stderr line' >&2
echo '{"ok":false,"error":"unexpected error: the stdout line"}'
exit 70
`,
);

/**
 * A package that ships German: set to it (settings.json in its profile), its menu bar says
 * "Datei", or, `english`, stays English (a language file the package failed to read). Its
 * export writes a file and reports done.
 */
const withGerman = (english: boolean) =>
  script(
    english ? "fake-kinetic-de-unread" : "fake-kinetic-de",
    `if [ "$1" = export ]; then echo x >"$4"; echo '{"type":"done","ok":true}'; exit 0; fi
d="$XDG_CONFIG_HOME/Kinetic"
lang="$(jq -r '.values["kinetic.appearance.language"] // "en"' "$d/settings.json" 2>/dev/null || echo en)"
menu='["Kinetic","File"]'
${english ? "" : `[ "$lang" = de ] && menu='["Kinetic","Datei"]'`}
printf '{"smoke":"ok","sandbox":true,"userData":"%s","languages":["de","en"],"language":"%s","menu":%s}\n' "$d" "$lang" "$menu"
`,
  );
/** A package that ships only English (UK): a file of the texts that differ, with no menu texts. */
const withEnGb = script(
  "fake-kinetic-en-gb",
  `if [ "$1" = export ]; then echo x >"$4"; echo '{"type":"done","ok":true}'; exit 0; fi
d="$XDG_CONFIG_HOME/Kinetic"
printf '{"smoke":"ok","sandbox":true,"userData":"%s","languages":["en","en-GB"],"language":"en","menu":["Kinetic","File"]}\\n' "$d"
`,
);
const locales = enabled ? mkdtempSync(join(tmpdir(), "kinetic-smoke-locales-")) : "";
afterAll(() => {
  if (locales) rmSync(locales, { recursive: true, force: true });
});
if (enabled)
  writeFileSync(
    join(locales, "de.json"),
    JSON.stringify({ "menu.file": "Datei", "settings.section.appearance": "Darstellung" }),
  );
const enGbLocales = enabled ? mkdtempSync(join(tmpdir(), "kinetic-smoke-en-gb-")) : "";
afterAll(() => {
  if (enGbLocales) rmSync(enGbLocales, { recursive: true, force: true });
});
if (enabled)
  writeFileSync(
    join(enGbLocales, "en-GB.json"),
    JSON.stringify({ "layout.tab.maximize": "Maximise" }),
  );

const runSmoke = (want: string, env: Record<string, string> = {}, bin = launcher) =>
  spawnSync("bash", [smoke, "--sandbox", want, "--", bin], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir, ...env },
  });

describe.runIf(enabled)("smoke.sh", () => {
  it("fails on a sandbox mismatch and prints the hint it was given", () => {
    const r = runSmoke("false", { SMOKE_SANDBOX_HINT: "the runner image changed" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('expected "sandbox":false');
    expect(r.stderr).toContain("the runner image changed");
  });

  it("prints no hint when none is given", () => {
    const r = runSmoke("false");
    expect(r.status).toBe(1);
    expect(r.stderr).not.toContain("hint:");
  });

  it("shows the export's stdout, stderr, session log and crash report when it fails", () => {
    const r = runSmoke("true", {}, crashing);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("export exited 70");
    expect(r.stderr).toContain("unexpected error: the stdout line");
    expect(r.stderr).toContain("the stderr line");
    expect(r.stderr).toContain("render host failed to start: the log line");
    expect(r.stderr).toContain("the crash report");
  });

  it("starts a package that ships a language set to it and finds that language's menu text", () => {
    const r = runSmoke("true", { SMOKE_LOCALES_DIR: locales }, withGerman(false));
    expect(r.stderr).not.toContain("smoke FAIL");
    expect(r.stdout).toContain("language: de read from the package");
    expect(r.status).toBe(0);
  });

  it("fails when the package's menu bar stays English in a language it ships", () => {
    const r = runSmoke("true", { SMOKE_LOCALES_DIR: locales }, withGerman(true));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the menu bar shows none of de.json's menu texts");
  });

  it("passes a package whose only other language holds no menu texts, and says so", () => {
    const r = runSmoke("true", { SMOKE_LOCALES_DIR: enGbLocales }, withEnGb);
    expect(r.stderr).not.toContain("smoke FAIL");
    expect(r.stdout).toContain("language: en-GB has no menu texts to look for; skipped");
    expect(r.status).toBe(0);
  });

  it("says there is nothing to read when the package ships English only", () => {
    const r = runSmoke("true", {}, launcher);
    expect(r.stdout).toContain("language: the package ships English only");
  });
});
