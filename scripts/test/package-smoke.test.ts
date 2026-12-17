/**
 * smoke.sh's verdict on a fake launcher that prints a smoke line, as the packaged app does under
 * KINETIC_SMOKE=1. A stub xvfb-run (first on PATH) just runs its command. Linux and macOS, needs jq.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const smoke = join(root, "scripts/package/smoke.sh");
const hasJq = spawnSync("jq", ["--version"]).status === 0;

const enabled = (process.platform === "linux" || process.platform === "darwin") && hasJq;
// Made only where the tests run: a skipped file never runs its afterAll, so a folder made at load
// time stayed behind on Windows and on Linux without jq (the temp guard caught it).
const dir = enabled ? mkdtempSync(join(tmpdir(), "kinetic-smoke-test-")) : "";
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const script = (name: string, body: string) => {
  const p = join(dir, name);
  if (!enabled) return p;
  // $PROFILE: the app's profile folder, which smoke.sh moves in its own way on each system
  const profile = process.platform === "darwin" ? "$KINETIC_USER_DATA" : "$XDG_CONFIG_HOME/Kinetic";
  writeFileSync(p, `#!/usr/bin/env bash\nPROFILE="${profile}"\n${body}`);
  chmodSync(p, 0o755);
  return p;
};
script(
  "xvfb-run",
  'while [ "$1" = -a ] || [ "$1" = -s ]; do [ "$1" = -s ] && shift; shift; done\nexec "$@"\n',
);
/** Reports the sandbox on, like the AppImage where user namespaces are allowed, and Settings'
    window opened (#120). */
const launcher = script(
  "fake-kinetic",
  'printf \'{"smoke":"ok","sandbox":true,"userData":"%s","settingsWindow":"opened"}\\n\' "$PROFILE"\n',
);
/** Starts and reports ok, but says Settings' window did not open. */
const noSettings = script(
  "fake-kinetic-no-settings",
  'printf \'{"smoke":"ok","sandbox":true,"userData":"%s","settingsWindow":"not drawn"}\\n\' "$PROFILE"\n',
);

/**
 * Opens like the real app, but its export crashes the way the CLI does: a JSON error line on
 * stdout, a line on stderr, a session log and a crash report in its profile, exit 70.
 */
const crashing = script(
  "fake-kinetic-crash",
  `d="$PROFILE"
if [ "$1" != export ]; then
  printf '{"smoke":"ok","sandbox":true,"userData":"%s","settingsWindow":"opened"}\\n' "$d"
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
 * A package that ships `languages`: set to one (settings.json in its profile), the app answers
 * for each key the smoke check names (KINETIC_SMOKE_KEYS) with that language file's text, or, when
 * `read` is false, with English (a language file the package failed to read). Its export writes a
 * file and reports done.
 */
const shipping = (name: string, languages: string[], read: boolean) =>
  script(
    name,
    `if [ "$1" = export ]; then echo x >"$4"; echo '{"type":"done","ok":true}'; exit 0; fi
if [ "$1" = mcp ]; then exec node ${JSON.stringify(join(root, "scripts/test/fake-mcp.mjs"))} "$@"; fi
d="$PROFILE"
lang="$(jq -r '.values["kinetic.appearance.language"] // "en"' "$d/settings.json" 2>/dev/null || echo en)"
keys="\${KINETIC_SMOKE_KEYS:-[]}"
if [ "${read}" = true ] && [ "$lang" != en ]; then
  texts="$(jq -c --argjson k "$keys" '. as $f | $k | map({(.): $f[.]}) | add // {}' "$SMOKE_LOCALES_DIR/$lang.json")"
else
  texts="$(jq -nc --argjson k "$keys" '$k | map({(.): "English"}) | add // {}')"
fi
if [ -n "\${SMOKE_ENGLISH_FILE:-}" ]; then
  english="$(jq -c --argjson k "$keys" '. as $f | $k | map({(.): $f[.]}) | add // {}' "$SMOKE_ENGLISH_FILE")"
else
  english="$(jq -nc --argjson k "$keys" '$k | map({(.): "English"}) | add // {}')"
fi
printf '{"smoke":"ok","sandbox":true,"userData":"%s","settingsWindow":"opened","languages":${JSON.stringify(languages)},"language":"%s","texts":%s,"english":%s}\n' "$d" "$lang" "$texts" "$english"
`,
  );
const withGerman = (english: boolean) =>
  shipping(english ? "fake-kinetic-de-unread" : "fake-kinetic-de", ["de", "en"], !english);
const withEnGb = (read: boolean) =>
  shipping(read ? "fake-kinetic-en-gb" : "fake-kinetic-en-gb-unread", ["en", "en-GB"], read);
const locales = enabled ? mkdtempSync(join(tmpdir(), "kinetic-smoke-locales-")) : "";
afterAll(() => {
  if (locales) rmSync(locales, { recursive: true, force: true });
});
if (enabled) {
  writeFileSync(
    join(locales, "de.json"),
    JSON.stringify({
      "menu.file": "Datei",
      "settings.section.appearance": "Darstellung",
      "preview.frame.value": "Bild {frame}",
    }),
  );
  // a file of differences only, with no menu texts, as en-GB is
  writeFileSync(join(locales, "en-GB.json"), JSON.stringify({ "layout.tab.maximize": "Maximise" }));
}

const runSmoke = (want: string, env: Record<string, string> = {}, bin = launcher) =>
  spawnSync("bash", [smoke, "--sandbox", want, "--", bin], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      TMPDIR: dir,
      SMOKE_LOCALES_DIR: locales,
      ...env,
    },
  });

describe.runIf(enabled)("smoke.sh", () => {
  it("fails on a sandbox mismatch and prints the hint it was given", () => {
    const r = runSmoke("false", { SMOKE_SANDBOX_HINT: "the runner image changed" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('expected "sandbox":false');
    expect(r.stderr).toContain("the runner image changed");
  });

  it("fails when Settings' window did not open (#120), naming what the app said", () => {
    const r = runSmoke("true", {}, noSettings);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Settings' window did not open: not drawn");
  });

  it.runIf(process.platform === "darwin")("ends an app that hangs on a Mac, and says so", () => {
    // smoke.sh's own alarm, with its 120 s shortened to 1 by a perl in front of the real one
    const bin = mkdtempSync(join(dir, "perl-"));
    writeFileSync(
      join(bin, "perl"),
      '#!/bin/bash\n[ "$3" = 120 ] || exit 9\nexec /usr/bin/perl "$1" "$2" 1 "${@:4}"\n',
      { mode: 0o755 },
    );
    const hang = script("fake-kinetic-hang", "exec sleep 30\n");
    const r = runSmoke("true", { PATH: `${bin}:${process.env.PATH}` }, hang);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the app did not exit within 120 s");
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

  it("starts a package that ships a language set to it and finds that language's texts", () => {
    const r = runSmoke("true", { SMOKE_LOCALES_DIR: locales }, withGerman(false));
    expect(r.stderr).not.toContain("smoke FAIL");
    expect(r.stdout).toContain("language: de read from the package");
    expect(r.status).toBe(0);
  });

  it("starts the server as an AI app does, last of all, and fails when that does", () => {
    const good = runSmoke("true", {}, withGerman(false));
    expect(good.stdout).toContain("read and wrote a project, ended cleanly");
    expect(good.status).toBe(0);
    const bad = runSmoke("true", { FAKE_MODE: "writes nothing" }, withGerman(false));
    expect(bad.stderr).toContain("the mcp check exited 1");
    expect(bad.stderr).toContain("project.json holds size 300, not 160");
    expect(bad.status).toBe(1);
  });

  it("asks only for keys with plain text: no placeholders, no quoting", () => {
    const r = runSmoke("true", {}, withGerman(false));
    expect(r.stdout).toContain('"menu.file"');
    expect(r.stdout).not.toContain("preview.frame.value");
  });

  it("fails when a language the package ships comes back in English", () => {
    const r = runSmoke("true", {}, withGerman(true));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the texts the app shows in de differ from de.json");
  });

  it("refuses a file whose checked keys all read the same as English", () => {
    const same = join(dir, "english-same.json");
    writeFileSync(same, readFileSync(join(locales, "de.json")));
    const r = runSmoke("true", { SMOKE_ENGLISH_FILE: same }, withGerman(false));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("could not be told from English");
  });

  it("checks a file of differences only, such as en-GB, by its own keys", () => {
    const r = runSmoke("true", {}, withEnGb(true));
    expect(r.stderr).not.toContain("smoke FAIL");
    expect(r.stdout).toContain("language: en-GB read from the package");
    expect(r.status).toBe(0);
  });

  it("fails when en-GB's file was not read", () => {
    const r = runSmoke("true", {}, withEnGb(false));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the texts the app shows in en-GB differ from en-GB.json");
  });

  it("says there is nothing to read when the package ships English only", () => {
    const r = runSmoke("true", {}, launcher);
    expect(r.stdout).toContain("language: the package has no language besides English");
  });
});
