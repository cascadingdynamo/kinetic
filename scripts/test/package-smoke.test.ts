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

const dir = mkdtempSync(join(tmpdir(), "kinetic-smoke-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const script = (name: string, body: string) => {
  const p = join(dir, name);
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

const runSmoke = (want: string, env: Record<string, string> = {}) =>
  spawnSync("bash", [smoke, "--sandbox", want, "--", launcher], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir, ...env },
  });

describe.skipIf(process.platform !== "linux" || !hasJq)("smoke.sh", () => {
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
});
