import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("lists the locked production packages and their licences in THIRD_PARTY_NOTICES.md", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "../..", file), "utf8");
  const { packages } = JSON.parse(read("package-lock.json")) as {
    packages: Record<string, { version: string; license: string; dev?: boolean; link?: boolean }>;
  };
  const expected = new Set<string>();
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path.includes("node_modules/") || pkg.dev || pkg.link) continue;
    // Nested copies at the same version share a notice, as do esbuild's platform binaries.
    const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    const component = name.startsWith("@esbuild/") ? "@esbuild/*" : name;
    expected.add(`${component} ${pkg.version} ${pkg.license}`);
  }

  const notices = read("THIRD_PARTY_NOTICES.md").replaceAll("\r\n", "\n");
  const sections: string[] = [];
  for (const [, name, version, license, role] of notices.matchAll(
    /^### (\S+) (\S+)\n\n- License: (.+)\n- Source: .+\n- Role: (.+)$/gm,
  )) {
    const entry = `${name} ${version} ${license}`;
    sections.push(entry);
    // The MCP SDK contains copies with their own versions outside the npm dependency graph.
    if (role?.startsWith("Copied into `@modelcontextprotocol/server`")) expected.add(entry);
  }

  // The example font has no npm version. The platform binary uses esbuild's licence text.
  const rows = Array.from(
    notices.matchAll(/^\| (\S+) \| (\S+) \| ([^|]+) \| https:\/\//gm),
    ([, name, version, license]) => `${name} ${version} ${license}`,
  ).sort();
  expect(rows, "Update the notices table from package-lock.json").toEqual([...expected].sort());
  expect(sections.sort(), "Update the matching licence sections").toEqual(
    rows.filter((row) => !row.startsWith("@esbuild/* ")),
  );
});
