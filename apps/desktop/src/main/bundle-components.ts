import { readdir, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { componentHints, type Problem } from "@kinetic/project";
import { asarRefusal } from "../shared/asar-name.js";
import { isComponentEntry } from "../shared/code-files.js";
import { codeLineHash } from "../shared/code-line-hash.js";
import { LOADING, type Refusal } from "./bundler/components-plugin.js";
import { type BuildMessage, type BuildOutcome, BundlerTimeout, bundler } from "./bundler/index.js";
import { isInside } from "./library.js";
import { AsarPathError, LinkReadError, wayOut } from "./way-out.js";

/** Only the opening build has a consumer for the exact input bytes. */
export interface OpeningSources {
  readonly maxBytes: number;
  listed(names: readonly string[]): void;
  read(file: string, bytes: Buffer | null): void;
}

/** An import by name, not by path. */
const isBare = (spec: string) =>
  !/^\.{1,2}(\/|$)/.test(spec) && !isAbsolute(spec) && !/^[A-Za-z]:[\\/]/.test(spec);

/**
 * esbuild's "Could not resolve" in Kinetic's words, where the project boundary is why: a name ending
 * in .asar, a package esbuild looks for only in the project, or a path that leads outside it (by its
 * letters, or through a link the boundary refused). `dir`: the folder built, `root`: the one
 * readable. `named` gets the item of each .asar refusal said here. A link the boundary couldn't check
 * is named only here, for an import that failed: esbuild also meets unreadable folders in good builds.
 */
function unresolved(
  m: BuildMessage,
  dir: string,
  root: string,
  { refused, asar, unsure }: BuildOutcome,
  named: Set<string>,
): Sentence | null {
  const said = /^Could not resolve "((?:[^"\\]|\\.)*)"$/.exec(m.text)?.[1];
  if (said === undefined) return null;
  let spec: string;
  try {
    spec = JSON.parse(`"${said}"`) as string;
  } catch {
    return null; // esbuild writes odd characters as Go does (\x.., \U........): its own words stay
  }
  const rename = (at: (path: string) => boolean) => {
    const item = asar.find(([path]) => at(path))?.[1];
    if (item === undefined) return null;
    named.add(item);
    return asarRefusal(item);
  };
  const from =
    m.location && m.location.file !== "<stdin>" ? dirname(join(dir, m.location.file)) : dir;
  if (isBare(spec)) {
    const parts = spec.split("/", spec.startsWith("@") ? 2 : 1);
    const name = parts.join(sep);
    const why = rename((p) => (p + sep).includes(`${sep}node_modules${sep}${name}${sep}`));
    if (why) return why;
    // a link where esbuild looks for it, from the importing file's folder up, leads nowhere inside
    let linkedOut = false;
    let unchecked: Sentence | undefined;
    for (let at = from; at === root || isInside(root, at); at = dirname(at)) {
      const folder = join(at, "node_modules");
      const pkg = join(folder, name);
      const onWay = (p: string) => p === folder || p === pkg || p.startsWith(pkg + sep);
      linkedOut ||= refused.some(onWay);
      unchecked ??= unsure.find(([p]) => onWay(p))?.[1];
      if (at === root) break; // a drive's root is its own dirname
    }
    if (unchecked) return unchecked;
    if (linkedOut)
      return say`The link to ${quoted(parts.join("/"))} doesn't lead to a place inside the project folder. Keep its files in the project's node_modules folder`;
    return spec.startsWith("#")
      ? say`Could not resolve ${quoted(spec)} from the project folder`
      : say`Could not resolve ${quoted(spec)} from the project folder. Install it in the project's node_modules folder`;
  }
  // esbuild also leaves out what follows a "?" or a "#"
  // and a ".js" may stand for a ".ts"
  const targets = [spec, spec.replace(/(?<=.)[?#].*$/s, "")]
    .map((s) => resolve(from, s))
    .flatMap((t) => [t, t.replace(/\.[cm]?jsx?$/, "")]);
  const meant = (p: string) =>
    targets.some((t) => p === t || p.startsWith(t) || t.startsWith(p + sep));
  const why = rename(meant);
  if (why) return why;
  const outside = say`${quoted(spec)} is outside the project folder`;
  if (targets.some((t) => t !== root && !isInside(root, t))) return outside;
  const unchecked = unsure.find(([p]) => meant(p))?.[1];
  if (unchecked) return unchecked;
  return refused.some((p) => isInside(root, p) && meant(p)) ? outside : null;
}

/** Kinetic's words for a refusal of its plugin. */
function refusalSentence(r: Refusal): Sentence {
  switch (r.kind) {
    case "blocked":
      return say`${quoted(r.spec)} is not available to components`;
    case "style-sheet":
      return say`${quoted(r.file)} is a style sheet, which a component can only import as text: with { type: "text" }`;
    case "type":
      return say`Importing with a type attribute of ${quoted(r.type)} is not supported`;
    case "loader":
      return say`No loader is configured for ${quoted(r.ending)} files: ${quoted(r.file)}`;
  }
}

function toProblem(m: BuildMessage, why: Sentence | null): Problem {
  const loc = m.location;
  const problem: Problem = {
    severity: "error",
    code: "component-build",
    message: why ?? (m.kinetic ? refusalSentence(m.kinetic) : say`${quoted(m.text)}`),
    path: [],
  };
  if (loc && loc.file !== "<stdin>") {
    problem.file = loc.file.split(sep).join("/");
    problem.line = loc.line;
    problem.column = loc.column + 1;
    problem.lineHash = codeLineHash(loc.lineText);
  }
  return problem;
}

/** A code file of the components folder, as the build names it (from the project folder), not one of
    a package in it. */
const PROJECT_CODE = /^components\/(?!(?:.*\/)?node_modules\/).*\.[cm]?[jt]sx?$/;

/** The "make it a prop" suggestion of each of the project's own code files in the build, so a value
    counts the same in a file the components share (asked only after a clean build: a file that
    doesn't build has its build error to fix first). A file gone since the build has none. */
async function hints(dir: string, files: string[]): Promise<Problem[]> {
  const out: Problem[] = [];
  for (const f of files) {
    const text = await readFile(join(dir, f), "utf8").catch(() => null);
    if (text !== null) out.push(...componentHints(text, f));
  }
  return out;
}

/** The module esbuild builds for the components folder's entry files (names in it, sorted). */
export function componentsEntry(files: string[]): string {
  // Keep the generated source map independent of the folder that a snapshot lives in.
  const entries = files.map((f) => `components/${f}`);
  const imports = files
    .map(
      (f, i) =>
        `import ${JSON.stringify(LOADING + f)};\nimport d${i} from ${JSON.stringify(`./${entries[i]}`)};`,
    )
    .join("\n");
  // `files[i]` names the file of `default[i]`, so load problems can point at the right file.
  return `${imports}\nexport default [${files.map((_, i) => `d${i}`).join(", ")}];\nexport const files = ${JSON.stringify(entries)};\n`;
}

/** What the bundler gives for `componentsEntry([])`, whatever the project holds
    (bundle-components.test.ts compares them). */
export const EMPTY_BUILD =
  "// <stdin>\nvar stdin_default = [];\nvar files = [];\nexport {\n  stdin_default as default,\n  files\n};\n//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiJTNDc3RkaW4lM0UiXSwKICAic291cmNlc0NvbnRlbnQiOiBbIlxuZXhwb3J0IGRlZmF1bHQgW107XG5leHBvcnQgY29uc3QgZmlsZXMgPSBbXTtcbiJdLAogICJtYXBwaW5ncyI6ICI7QUFDQSxJQUFPLGdCQUFRLENBQUM7QUFDVCxJQUFNLFFBQVEsQ0FBQzsiLAogICJuYW1lcyI6IFtdCn0K\n";

interface ComponentBundle {
  code: string | null;
  files: string[];
  problems: Problem[];
}

export async function bundleComponents(
  projectDir: string,
  dependencyRoot?: string,
  opening?: OpeningSources,
): Promise<ComponentBundle> {
  const dir = await realpath(projectDir);
  const also = resolve(projectDir);
  const components = join(dir, "components");
  const refusedBundle = (message: Sentence): ComponentBundle => ({
    code: null,
    files: [],
    problems: [{ severity: "error", code: "component-build", message, path: [] }],
  });
  let out: string | null;
  try {
    out = await wayOut(dir, components, { also });
  } catch (e) {
    if (e instanceof AsarPathError || e instanceof LinkReadError) return refusedBundle(e.why);
    throw e;
  }
  if (out !== null)
    return refusedBundle(
      say`The components folder is a link that leads outside the project folder`,
    );
  let files: string[];
  try {
    const entries = await readdir(components, { withFileTypes: true });
    opening?.listed(entries.map((e) => e.name));
    files = entries
      .filter((e) => e.isFile() && isComponentEntry(`components/${e.name}`))
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") opening?.listed([]);
    files = [];
  }
  const root = dependencyRoot ? await realpath(dependencyRoot) : dir;
  // decided by the listing the build's entry comes from, after the folder's checks: a process for
  // nothing would cost a bundler start (ADR 0019)
  if (files.length === 0) return { code: EMPTY_BUILD, files: [], problems: [] };
  const entries = files.map((f) => `components/${f}`);
  const contents = componentsEntry(files);

  let outcome: BuildOutcome;
  try {
    outcome = await bundler().build({
      root,
      projectDir: dir,
      entry: contents,
      ...(opening && { openingMaxBytes: opening.maxBytes }),
    });
  } catch (e) {
    // the bundler hung or died (out of memory, a crash); the next build gets a new one
    return refusedBundle(
      e instanceof BundlerTimeout
        ? say`The components took too long to build, so the build was stopped`
        : say`The component bundler stopped: ${quoted(e instanceof Error ? e.message : String(e))}`,
    );
  }
  for (const [file, bytes] of outcome.reads)
    opening?.read(file, bytes && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (outcome.errors.length === 0 && outcome.asar.length === 0) {
    const own = outcome.inputs.filter((f) => PROJECT_CODE.test(f));
    const code = outcome.code;
    return { code, files: code === null ? [] : entries, problems: await hints(dir, own.sort()) };
  }
  const named = new Set<string>();
  const problems = outcome.errors.map((m) => {
    // A missing default export is reported at the generated entry; name the file instead.
    const missing = /No matching export in "([^"]+)" for import "default"/.exec(m.text);
    if (missing?.[1]) {
      const file = missing[1];
      return {
        severity: "error",
        code: "component-build",
        message: say`${quoted(file)} has no default export (expected export default defineComponent(...))`,
        path: [],
        file: file.split(sep).join("/"),
      } satisfies Problem;
    }
    return toProblem(m, unresolved(m, dir, root, outcome, named));
  });
  // esbuild goes on without a settings file, a source map or a folder of an import pattern
  for (const item of new Set(outcome.asar.map(([, i]) => i)))
    if (!named.has(item)) problems.push(...refusedBundle(asarRefusal(item)).problems);
  return { code: null, files: [], problems };
}
