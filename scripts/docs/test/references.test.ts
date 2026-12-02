import { describe, expect, it } from "vitest";
import { checkDocMap, checkOrphans, checkReferences } from "../check-references.ts";
import { DOC_MAP, tempRepo, writeFiles } from "./helpers.ts";

const base = {
  "package.json": JSON.stringify({ scripts: { build: "x" }, workspaces: ["packages/*"] }),
  "packages/engine/src/real.ts": "export {};",
  "packages/engine/package.json": JSON.stringify({ scripts: { wsscript: "x" } }),
  "docs/guide/real.md": "# Real\n\n## Sub heading\n",
};

function findings(docs: Record<string, string>) {
  return checkReferences(tempRepo({ ...base, ...docs }));
}

describe("checkReferences", () => {
  it("flags a missing repo path with file:line", () => {
    const f = findings({ "README.md": "# Hi\n\nSee `packages/engine/src/nope.ts` here.\n" });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ file: "README.md", line: 3 });
    expect(f[0]?.problem).toContain("packages/engine/src/nope.ts");
  });

  it("accepts existing paths and scripts", () => {
    const f = findings({
      "README.md": "`packages/engine/src/real.ts` and `npm run build` and `npm run wsscript`.\n",
    });
    expect(f).toEqual([]);
  });

  it("flags unknown npm scripts", () => {
    const f = findings({ "README.md": "Run `npm run doesnotexist` now.\n" });
    expect(f).toHaveLength(1);
    expect(f[0]?.problem).toContain("doesnotexist");
  });

  it("flags missing link files and missing anchors, accepts valid ones", () => {
    const f = findings({
      "README.md":
        "[a](docs/guide/missing.md)\n[b](docs/guide/real.md#nope)\n[c](docs/guide/real.md#sub-heading)\n[d](#top)\n\n# Top\n",
    });
    expect(f.map((x) => x.line)).toEqual([1, 2]);
  });

  it("anchors follow GitHub: underscores kept, duplicate suffixes, link markup stripped", () => {
    const f = findings({
      "docs/guide/real.md":
        "# my_func API\n\n## Dup\n\n## Dup\n\n## See [x](http://e.com) `code`\n",
      "README.md":
        "[a](docs/guide/real.md#my_func-api)\n[b](docs/guide/real.md#dup-1)\n[c](docs/guide/real.md#see-x-code)\n[d](docs/guide/real.md#dup-2)\n",
    });
    expect(f.map((x) => x.line)).toEqual([4]);
  });

  it("treats dotfiles as paths and ignores CLI flags", () => {
    const f = findings({
      "docs/generated/cli.md": "## export\n",
      ".gitignore": "x",
      "README.md": "`.nope-config.cjs` `.gitignore` `kinetic --help`\n",
    });
    expect(f.map((x) => x.problem)).toEqual([expect.stringContaining(".nope-config.cjs")]);
  });

  it("honors the ignore-next-line comment", () => {
    const f = findings({
      "README.md":
        "<!-- docs-check: ignore-next-line -->\n`packages/engine/src/nope.ts`\n`packages/engine/src/nope2.ts`\n",
    });
    expect(f).toHaveLength(1);
    expect(f[0]?.line).toBe(3);
  });

  it("does not scan archive, superpowers or decisions", () => {
    const f = findings({
      "docs/archive/old.md": "`packages/engine/src/gone.ts`\n",
      "docs/superpowers/plans/p.md": "`packages/engine/src/gone.ts`\n",
      "docs/decisions/0001-x.md": "`packages/engine/src/gone.ts`\n",
    });
    expect(f).toEqual([]);
  });

  it("checks CLI commands only once docs/generated/cli.md exists", () => {
    const doc = { "README.md": "Run `kinetic export x` and `kinetic frobnicate`.\n" };
    expect(findings(doc)).toEqual([]);
    const f = findings({ ...doc, "docs/generated/cli.md": "# CLI\n\n## export\n\n## validate\n" });
    expect(f).toHaveLength(1);
    expect(f[0]?.problem).toContain("frobnicate");
  });
});

describe("in a git repo, paths exist only if git tracks them", () => {
  // Local and CI must agree: build output on disk (gitignored) is absent in a clean checkout.
  function repoWithIgnoredBuild(doc: string) {
    const root = tempRepo(
      { ...base, ".gitignore": "apps/desktop/release/\nlocal.md\n", "README.md": "# r\n" },
      true,
    );
    writeFiles(root, {
      "apps/desktop/release/kinetic.AppImage": "bin",
      "local.md": "# untracked\n",
      "notes/scratch.ts": "untracked",
      "README.md": doc,
    });
    return root;
  }

  it("reports a gitignored folder that exists on disk", () => {
    const f = checkReferences(repoWithIgnoredBuild("Output: `apps/desktop/release/`.\n"));
    expect(f).toHaveLength(1);
    expect(f[0]?.problem).toContain("apps/desktop/release");
  });

  it("reports ignored or untracked files in code spans and links", () => {
    const f = checkReferences(
      repoWithIgnoredBuild(
        "`apps/desktop/release/kinetic.AppImage`\n`notes/scratch.ts`\n[l](local.md)\n",
      ),
    );
    expect(f.map((x) => x.line)).toEqual([1, 2, 3]);
  });

  it("accepts tracked files and folders that contain tracked files", () => {
    const f = checkReferences(
      repoWithIgnoredBuild(
        "`packages/engine/src/real.ts` `packages/engine/src/` `packages/engine` [g](docs/guide/real.md#sub-heading) [d](docs/guide/)\n",
      ),
    );
    expect(f).toEqual([]);
  });
});

describe("npm flags before the script name", () => {
  it("skips flags like --silent and still checks the script and CLI command", () => {
    const cli = { "docs/generated/cli.md": "# CLI\n\n## validate\n" };
    const ok = {
      "README.md": "`npm run --silent build` and `npm run --silent cli -- validate x`.\n",
    };
    expect(
      findings({
        ...ok,
        ...cli,
        "package.json": JSON.stringify({ scripts: { build: "x", cli: "x" } }),
      }),
    ).toEqual([]);
    const bad = { "README.md": "`npm run -s nope` and `npm run --silent cli -- frob x`.\n" };
    const f = findings({
      ...bad,
      ...cli,
      "package.json": JSON.stringify({ scripts: { cli: "x" } }),
    });
    expect(f.map((x) => x.problem)).toEqual([
      "unknown npm script `nope`",
      "unknown CLI command `frob` (not in docs/generated/cli.md)",
    ]);
  });
});

describe("checkDocMap", () => {
  it("fails when a glob matches nothing", () => {
    const root = tempRepo({
      ...base,
      "README.md": "x",
      "docs/doc-map.json": JSON.stringify({
        areas: [{ name: "a", code: ["nothing/here/**"], docs: ["README.md"] }],
      }),
    });
    const f = checkDocMap(root);
    expect(f).toHaveLength(1);
    expect(f[0]?.problem).toContain("nothing/here/**");
  });

  it("in a git repo, a glob matching only gitignored files matches nothing", () => {
    const root = tempRepo(
      {
        ...base,
        ".gitignore": "build/\n",
        "README.md": "x",
        "docs/doc-map.json": JSON.stringify({
          areas: [{ name: "a", code: ["build/**", "packages/engine/src/**"], docs: ["README.md"] }],
        }),
      },
      true,
    );
    writeFiles(root, { "build/out.js": "x" });
    expect(checkDocMap(root).map((x) => x.problem)).toEqual([
      'area "a" code glob "build/**" matches no files',
    ]);
  });

  it("passes when every glob matches", () => {
    const root = tempRepo({
      ...base,
      "README.md": "x",
      "CLAUDE.md": "x",
      "docs/doc-map.json": DOC_MAP,
    });
    expect(checkDocMap(root)).toEqual([]);
  });
});

describe("checkOrphans", () => {
  const hubs = (readme: string) => ({
    ...base,
    "README.md": readme,
    "CLAUDE.md": "# c\n",
    "docs/README.md": "# docs\n",
    "docs/doc-map.json": DOC_MAP,
  });

  it("flags a doc no hub links to", () => {
    const f = checkOrphans(tempRepo({ ...hubs("# r\n"), "docs/guide/a.md": "# a\n" }));
    const a = f.filter((x) => x.file === "docs/guide/a.md");
    expect(a).toHaveLength(1);
    expect(a[0]?.problem).toContain("orphan doc");
  });

  it("flags a linked doc missing from the doc map", () => {
    const root = tempRepo({
      ...hubs("[a](docs/other/a.md)\n"),
      "docs/other/a.md": "# a\n",
    });
    const f = checkOrphans(root);
    expect(f.map((x) => x.file)).toContain("docs/other/a.md");
  });

  it("passes for a doc linked (transitively) and mapped", () => {
    const root = tempRepo({
      ...hubs("[idx](docs/guide/index.md)\n"),
      "docs/guide/index.md": "[a](a.md) [r](real.md)\n",
      "docs/guide/a.md": "# a\n",
    });
    expect(checkOrphans(root)).toEqual([]);
  });
});
