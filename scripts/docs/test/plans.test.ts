import { describe, expect, it } from "vitest";
import { checkPlans } from "../check-plans.ts";
import { tempRepo } from "./helpers.ts";

const plan = (...tasks: string[]) =>
  `# A plan\n\n## Global Constraints\n- x\n\n${tasks.join("\n\n")}\n`;
const task = (n: number, risk?: string) =>
  `### Task ${n}: Do a thing\n\n${risk === undefined ? "" : `${risk}\n\n`}**Files:**\n- Modify: \`a.ts\`\n`;

describe("checkPlans (every task of a new plan has a risk tier with a reason)", () => {
  it("passes tasks with a tier and a reason", () => {
    const root = tempRepo({
      "docs/superpowers/plans/2026-12-03-x.md": plan(
        task(1, "**Risk:** High. Touches the project file format."),
        task(2, "**Risk:** Medium. Visible UI."),
        task(3, "**Risk:** Low. Docs only."),
      ),
    });
    expect(checkPlans(root)).toEqual([]);
  });

  it("flags a task with no Risk line, at the task's heading", () => {
    const root = tempRepo({
      "docs/superpowers/plans/2026-12-03-x.md": plan(task(1, "**Risk:** Low. Docs."), task(2)),
    });
    const f = checkPlans(root);
    expect(f).toHaveLength(1);
    const [first] = f;
    expect(first).toMatchObject({ file: "docs/superpowers/plans/2026-12-03-x.md" });
    expect(first?.problem).toMatch(/Task 2.*\*\*Risk:\*\*/);
    const lines = plan(task(1, "**Risk:** Low. Docs."), task(2)).split("\n");
    expect(lines[(first?.line ?? 0) - 1]).toMatch(/^### Task 2/);
  });

  it("flags an unknown tier and a tier without a reason", () => {
    const root = tempRepo({
      "docs/superpowers/plans/2026-12-03-x.md": plan(
        task(1, "**Risk:** Tiny. Docs."),
        task(2, "**Risk:** High."),
        task(3, "**Risk:** Medium"),
      ),
    });
    const f = checkPlans(root);
    expect(f.map((x) => x.problem)).toEqual([
      expect.stringMatching(/Task 1.*High, Medium or Low/),
      expect.stringMatching(/Task 2.*reason/),
      expect.stringMatching(/Task 3.*reason/),
    ]);
  });

  it("a Risk line in the next task does not count for this one", () => {
    const root = tempRepo({
      "docs/superpowers/plans/2026-12-03-x.md": plan(task(1), task(2, "**Risk:** Low. Docs.")),
    });
    expect(checkPlans(root).map((x) => x.problem)).toEqual([expect.stringMatching(/Task 1/)]);
  });

  it("leaves plans dated 2026-12-02 or earlier, other folders and other files alone", () => {
    const root = tempRepo({
      "docs/superpowers/plans/2026-12-02-x.md": plan(task(1)),
      "docs/superpowers/plans/2026-11-30-y.md": plan(task(1)),
      "docs/superpowers/plans/notes.md": plan(task(1)),
      "docs/archive/v0.7.0/2026-12-05-z.md": plan(task(1)),
      "docs/superpowers/specs/2026-12-05-s.md": plan(task(1)),
    });
    expect(checkPlans(root)).toEqual([]);
  });

  it("no plans folder is no problem", () => {
    expect(checkPlans(tempRepo({ "README.md": "# Kinetic\n" }))).toEqual([]);
  });
});
