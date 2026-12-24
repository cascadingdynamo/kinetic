/**
 * Kinetic's words are a branded `Sentence` (packages/engine/src/quote.ts) so that project text
 * can't pass for them. A cast gets round any brand, so no source file but quote.ts casts to a type
 * that names one (directly, through an alias, a renamed import or `import(...)`), nor
 * to `never`, `any` or a literal, which go into a Sentence unchecked. Read from the syntax tree,
 * so a cast over two lines is one too. JSON.parse's `any` is cast at once (`as unknown`), and an
 * `any` written out is a lint error in src (biome.json).
 *
 * A backstop behind the brand, the mark-planting tests (mcp-project-text.test.ts) and review: it
 * reads names, not types, so it doesn't catch `as typeof x`, `as ReturnType<typeof say>`, an
 * indexed type (`Problem["message"]`), a generic `x as T`, a type predicate (`x is Sentence`), an
 * assertion function (`asserts x is Sentence`), an overload whose signature returns a Sentence, `as
 * unknown as SomeObjectType`, or a cast to an object type with a Sentence member (Problem,
 * Refusal). shortcut: those limits, until the TypeScript API is back (TS 7 has none in JS yet) to
 * check each cast's type for the brand.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "@swc/core";
import { describe, expect, it } from "vitest";

type Node = { type?: string; span?: { start: number; end: number } } & Record<string, unknown>;

const BRANDS = ["Sentence", "Quoted"];
/** Casts that stay, each with its reason. */
const ALLOWED: Record<string, string> = {
  // a strings-table text whose values are sentences
  "apps/desktop/src/shared/strings/index.ts: t(key, values) as string as Sentence":
    "a strings-table text with sentences for values",
};

function children(n: unknown): Node[] {
  if (Array.isArray(n)) return n.flatMap(children);
  if (n === null || typeof n !== "object") return [];
  return [n as Node];
}
function* walk(n: Node): Generator<Node> {
  yield n;
  for (const [k, v] of Object.entries(n))
    if (k !== "span") for (const c of children(v)) yield* walk(c);
}

const parse = (file: string, code: string) =>
  parseSync(`;${code}`, { syntax: "typescript", tsx: file.endsWith(".tsx") }) as unknown as Node;

/** The type names in `type` (references, `A.B`'s B, `import("x").B`'s B), at any depth. */
function namesIn(type: Node): string[] {
  const out: string[] = [];
  for (const n of walk(type)) {
    const ref = n.type === "TsTypeReference" ? (n.typeName as Node) : undefined;
    if (ref)
      out.push(String(ref.type === "TsQualifiedName" ? (ref.right as Node).value : ref.value));
    if (n.type === "TsImportType" && n.qualifier)
      for (const q of walk(n.qualifier as Node))
        if (q.type === "Identifier") out.push(String(q.value));
  }
  return out;
}

/** The parts a value of `type` may be: a union's, an intersection's, an array's items. */
function parts(type: Node): Node[] {
  if (type.type === "TsParenthesizedType") return parts(type.typeAnnotation as Node);
  if (type.type === "TsUnionType" || type.type === "TsIntersectionType")
    return (type.types as Node[]).flatMap(parts);
  if (type.type === "TsArrayType") return parts(type.elemType as Node);
  if (type.type === "TsTypeOperator") return parts(type.typeAnnotation as Node);
  return [type];
}

/** Type names, in any of `files`, that stand for Kinetic's words themselves (`type S = Sentence`,
    `import { type Sentence as S }`); a type that only has a member of them (Problem) is left to
    the compiler. */
function brandedNames(files: Map<string, Node>): Set<string> {
  const defs: [string, Node | string][] = [];
  for (const ast of files.values())
    for (const n of walk(ast)) {
      if (n.type === "TsTypeAliasDeclaration")
        defs.push([String((n.id as Node).value), n.typeAnnotation as Node]);
      if (n.type === "ImportSpecifier" && n.imported)
        defs.push([String((n.local as Node).value), String((n.imported as Node).value)]);
    }
  const branded = new Set(BRANDS);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, def] of defs) {
      if (branded.has(name)) continue;
      const is =
        typeof def === "string"
          ? branded.has(def)
          : parts(def).some(
              (t) =>
                namesIn(t).length === 1 &&
                t.type !== "TsTypeLiteral" &&
                branded.has(namesIn(t)[0] as string),
            );
      if (is) {
        branded.add(name);
        grew = true;
      }
    }
  }
  return branded;
}

/** Why `type` may not be cast to, or null: it names Kinetic's words anywhere in it, or a value of
    it may be `never`, `any` or a literal, which pass for them. */
function unsafe(type: Node, branded: Set<string>): string | null {
  if (namesIn(type).some((x) => branded.has(x))) return "Kinetic's words";
  for (const t of parts(type)) {
    if (t.type === "TsKeywordType" && (t.kind === "never" || t.kind === "any"))
      return String(t.kind);
    const literal = t.type === "TsLiteralType" ? (t.literal as Node) : undefined;
    if (literal && literal.type !== "TemplateLiteral" && literal.type !== "TsTemplateLiteralType")
      return "a literal";
  }
  return null;
}

/** Each cast in `code` (the file `file`) to a type it may not be cast to. */
function castFaults(
  file: string,
  code: string,
  branded: Set<string>,
  ast = parse(file, code),
): string[] {
  const name = file.replaceAll("\\", "/");
  if (name.endsWith("packages/engine/src/quote.ts")) return [];
  // spans count UTF-8 bytes, from where this parse began
  const bytes = Buffer.from(`;${code}`);
  const base = (ast.span as { start: number }).start;
  const out: string[] = [];
  const fault = (n: Node, why: string) => {
    const span = n.span as { start: number; end: number };
    const cast = bytes
      .subarray(span.start - base, span.end - base)
      .toString()
      .replace(/\s+/g, " ");
    const at = `${name}: ${cast}`;
    if (ALLOWED[at] === undefined) out.push(`${at} (${why})`);
  };
  const isParse = (n: Node | undefined) => {
    const callee = n?.type === "CallExpression" ? (n.callee as Node) : undefined;
    return (
      callee?.type === "MemberExpression" &&
      (callee.object as Node).value === "JSON" &&
      (callee.property as Node).value === "parse"
    );
  };
  /** JSON.parse calls whose `any` is cast or typed at once (the type checked as a cast's is). */
  const typed = new Set<Node>();
  for (const n of walk(ast)) {
    if (n.type === "TsAsExpression" || n.type === "TsTypeAssertion") {
      typed.add(n.expression as Node);
      const why = unsafe(n.typeAnnotation as Node, branded);
      if (why) fault(n, why);
    }
    const annotation = ((n.id as Node | undefined)?.typeAnnotation as Node | undefined)
      ?.typeAnnotation as Node | undefined;
    if (n.type === "VariableDeclarator" && isParse(n.init as Node) && annotation) {
      typed.add(n.init as Node);
      const why = unsafe(annotation, branded);
      if (why) fault(n, why);
    }
  }
  for (const n of walk(ast))
    if (isParse(n) && !typed.has(n)) fault(n, "any: cast it at once, `as unknown`");
  return out;
}

describe("the cast guard", () => {
  const faults = (code: string) => {
    const ast = parse("x.ts", code);
    return castFaults("apps/desktop/src/x.ts", code, brandedNames(new Map([["x.ts", ast]])), ast);
  };
  it.each([
    ["x as Sentence", "const a = x as Sentence;"],
    ["<Quoted>x", "const a = <Quoted>x;"],
    ["x as never", "const a: Sentence = x as never;"],
    ["x as any", "const a: Sentence = x as any;"],
    ['x as "lit"', 'const a = say`${x as "lit"}`;'],
    ["x as S", "type S = Sentence; const a = x as S;"],
    ["x as U", "type S = Sentence; type U = S | number; const a = x as U;"],
    ["x as { message: Sentence }", "const a = x as { message: Sentence };"],
    ['x as "a" | "b"', 'const a = x as "a" | "b";'],
    ["x as T", 'import { type Sentence as T } from "@kinetic/engine"; const a = x as T;'],
    [
      'x as import("@kinetic/engine").Sentence',
      'const a = x as import("@kinetic/engine").Sentence;',
    ],
    ["x as E.Sentence", "const a = x as E.Sentence;"],
    ["x as Sentence[]", "const a = x as Sentence[];"],
    ["x as Sentence", "const a = x as\n  Sentence;"],
    ["a: S = JSON.parse(t)", "type S = Sentence; const a: S = JSON.parse(t);"],
    ["JSON.parse(t)", "const a = JSON.parse(t); f(a);"],
    ["JSON.parse(t)", "say`${JSON.parse(t)}`;"],
  ])("finds %s", (cast, code) => {
    expect(
      faults(code).map((f) => f.replace("apps/desktop/src/x.ts: ", "").replace(/ \([^(]*\)$/, "")),
    ).toEqual([cast]);
  });
  it("lets other casts be", () => {
    const ok =
      "const p = JSON.parse(t) as unknown; const q: unknown = JSON.parse(t); " +
      'const a = x as string; const b = y as const; const c = z as T<"a">; const d = w as `a:${string}`;';
    expect(faults(ok)).toEqual([]);
  });
});

it("no source file but quote.ts casts to Kinetic's words, never, any or a literal", () => {
  const root = join(__dirname, "../../../..");
  const dirs = ["packages/engine/src", "packages/project/src", "apps/desktop/src"];
  const files = new Map<string, Node>();
  const code = new Map<string, string>();
  for (const d of dirs)
    for (const f of readdirSync(join(root, d), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(f) || f.endsWith(".d.ts")) continue;
      const name = `${d}/${f}`.replaceAll("\\", "/");
      code.set(name, readFileSync(join(root, d, f), "utf8"));
      files.set(name, parse(name, code.get(name) as string));
    }
  const branded = brandedNames(files);
  const found = [...files].flatMap(([name, ast]) =>
    castFaults(name, code.get(name) as string, branded, ast),
  );
  expect(
    found,
    "say, quoted, named or joined from @kinetic/engine; a cast lets project text in",
  ).toEqual([]);
}, 20_000);
