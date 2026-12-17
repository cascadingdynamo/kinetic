/** An MCP server's record, finds and edits on a real project folder, as its agents call them. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import {
  createOperationContext,
  isRefusal,
  type OperationCall,
  refusalLint,
} from "@kinetic/project";
import { type ApplyResult, applyCalls } from "../../../src/main/cli-apply.js";
import { SeenProjects } from "../../../src/main/mcp/seen.js";
import { type FindInput, type FoundPage, findPage } from "../../../src/main/mcp/tools/find.js";
import { describeComponents } from "../../../src/worker/describe-components.js";

const renderer = async () => ({
  inspect: async () => ({ problems: [], components: describeComponents(BUILTIN_COMPONENTS) }),
  renderFrame: () => Promise.reject(new Error("not here")),
  checkFrames: () => Promise.reject(new Error("not here")),
  strip: () => Promise.reject(new Error("not here")),
  componentTable: () => null,
});

export type Call = OperationCall;
export type Refused = Extract<ApplyResult, { ok: false }>["refusal"];

export class McpAgent {
  seen = new SeenProjects();
  constructor(readonly dir: string) {}

  /** A new server: it remembers nothing. */
  restart(): void {
    this.seen = new SeenProjects(this.seen.several);
  }

  /** The first page of a find, or its refusal. */
  ask(input: FindInput = {}) {
    return findPage(input, {
      project: async (dir) => dir ?? this.dir,
      reads: this.seen.hear(input, [this.dir]),
      renderer,
    });
  }

  async page(input: FindInput = {}): Promise<FoundPage> {
    const r = await this.ask(input);
    if (isRefusal(r)) throw new Error(`${r.code}: ${r.message}`);
    return r;
  }

  async pages(input: FindInput = {}): Promise<FoundPage[]> {
    const out = [await this.page(input)];
    for (let more = out[0]?.answer.more; more; more = out.at(-1)?.answer.more)
      out.push(await this.page({ cursor: more.cursor }));
    return out;
  }

  /** A find read to its last page: the id that gives. */
  async find(input: FindInput = {}): Promise<string> {
    return (await this.pages(input)).at(-1)?.answer.read_id as string;
  }

  /** What the last write found and left. */
  wrote: { bytes: Buffer; next: Buffer } | undefined;

  edit(
    readId: string | undefined,
    calls: Call | Call[],
    o: NonNullable<Parameters<typeof applyCalls>[5]> = {},
    io: Parameters<typeof applyCalls>[3] = {},
  ): Promise<ApplyResult> {
    const all = Array.isArray(calls) ? calls : [calls];
    const ctx = createOperationContext();
    this.wrote = undefined;
    const reads = this.seen.hear({ read_id: readId }, [this.dir]);
    return reads(this.dir).edit(readId, all, ctx, (seen) => {
      const writing = (w: { bytes: Buffer; next: Buffer }) => {
        this.wrote = w;
        seen.writing(w);
      };
      return applyCalls(this.dir, all, ctx, io, undefined, {
        agent: "Test",
        ...o,
        seen: { ...seen, writing },
      });
    });
  }

  async refused(readId: string | undefined, calls: Call | Call[]): Promise<Refused> {
    const before = this.text();
    const r = await this.edit(readId, calls);
    if (r.ok) throw new Error("it passed");
    if (this.text() !== before) throw new Error("refused, yet something was written");
    const { hard, defaults } = refusalLint(r.refusal, ["read_id", "calls"]);
    // what to do is in its `fix`
    const problems = [...hard, ...defaults.filter((d) => d !== "fix" || !r.refusal.fix)];
    if (problems.length > 0) throw new Error(`${r.refusal.code}: ${problems.join(" ")}`);
    return r.refusal;
  }

  /** Does exactly what a refusal says: its find, to the last page. Gives the newest id. */
  follow(refusal: Refused): Promise<string> {
    return this.find(nextCall(refusal));
  }

  text = () => readFileSync(join(this.dir, "project.json"), "utf8");
  // biome-ignore lint/suspicious/noExplicitAny: a document of any shape
  json = (): any => JSON.parse(this.text());
  /** Another program's save. */
  // biome-ignore lint/suspicious/noExplicitAny: a document of any shape
  save(change: (doc: any) => void): void {
    const doc = this.json();
    change(doc);
    writeFileSync(join(this.dir, "project.json"), JSON.stringify(doc));
  }
}

/** The find a refusal tells the agent to call. */
export function nextCall(refusal: Refused): FindInput {
  const json = /^Call find with (\{.*\}) and, while/.exec(refusal.fix ?? "")?.[1];
  if (json === undefined) throw new Error(`no find in: ${refusal.fix}`);
  return JSON.parse(json);
}
