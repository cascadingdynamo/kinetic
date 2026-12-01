import { type Area, arg, git, isMain, matchesAny, readDocMap } from "./lib.ts";

const TEST_FILE = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/;
const TRAILER = /^Docs: unaffected[ \t]*[—–-][ \t]*(\S.*)$/m;

export type Result = { ok: boolean; failures: string[] };

export function checkDocsTouched(opts: { root: string; base: string }): Result {
  const { root, base } = opts;
  const changed = git(root, "diff", "--name-only", `${base}...HEAD`)
    .split("\n")
    .filter(Boolean)
    .filter((f) => !TEST_FILE.test(f));
  const messages = git(root, "log", "--format=%B%x00", `${base}..HEAD`).split("\0");
  const unaffected = messages.some((m) => TRAILER.test(m));

  const failures: string[] = [];
  const areas: Area[] = readDocMap(root).areas;
  for (const area of areas) {
    const codeChanged = changed.filter((f) => matchesAny(f, area.code));
    if (codeChanged.length === 0) continue;
    const docsChanged = changed.some((f) => matchesAny(f, area.docs));
    if (docsChanged || unaffected) continue;
    failures.push(
      `area "${area.name}": code changed (${codeChanged.slice(0, 3).join(", ")}${codeChanged.length > 3 ? ", ..." : ""}) ` +
        `but none of its docs did.\n  Docs: ${area.docs.join(", ")}\n` +
        "  Update a doc, or add a commit trailer: `Docs: unaffected — <reason>` (the reason is required).",
    );
  }
  return { ok: failures.length === 0, failures };
}

if (isMain(import.meta.url)) {
  const base = arg("--base");
  if (!base) {
    console.error("usage: check-docs-touched.ts --base <ref>");
    process.exit(2);
  }
  const r = checkDocsTouched({ root: process.cwd(), base });
  for (const f of r.failures) console.error(f);
  if (!r.ok) process.exit(1);
  console.log("docs: every touched area has a doc change or a Docs: unaffected trailer");
}
