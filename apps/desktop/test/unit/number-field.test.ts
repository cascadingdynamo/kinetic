/**
 * NumberField's commits (`ui/look/kit/NumberField.tsx`, `createNumberCommits`), as plain logic:
 * a change that asks first (a confirmEdit) must ask once per edit (Task 21 review). The field
 * calls `commit` on Enter, on a blur and on a step, and `newEdit` when the focus comes back.
 */
import { describe, expect, it } from "vitest";
import { createNumberCommits } from "../../src/ui/look/kit/NumberField.js";

/** A field showing `value`, its commits recorded; `answer` is what onChange answers. */
function field(value: number, answer: (n: number) => unknown = () => undefined) {
  const state = { value, text: String(value), sent: [] as number[] };
  const commits = createNumberCommits({
    now: () => ({
      value: state.value,
      min: 0,
      max: 100,
      onChange: (n) => {
        state.sent.push(n);
        return answer(n);
      },
    }),
    text: () => state.text,
    show: (t) => {
      state.text = t;
    },
  });
  return Object.assign(state, commits);
}

describe("NumberField commits", () => {
  it("Enter commits once; the blur that follows it is a no-op", () => {
    const f = field(10);
    f.text = "25";
    f.commit(f.text); // Enter
    f.commit(f.text); // the blur (a question opening takes the focus)
    expect(f.sent).toEqual([25]);
  });

  it("a new edit (the focus back) may send the same number again", () => {
    const f = field(10);
    f.commit("25");
    f.newEdit();
    f.commit("25");
    expect(f.sent).toEqual([25, 25]);
  });

  it("a declined commit shows the value again, and leaving the field then commits nothing", async () => {
    const f = field(10, async () => false);
    f.commit("25");
    expect(f.text).toBe("25");
    await Promise.resolve();
    await Promise.resolve();
    expect(f.text).toBe("10");
    f.commit(f.text); // the blur after the question closed
    expect(f.sent).toEqual([25]);
  });

  it("a declined commit doesn't reset text typed since, nor an answer about an older commit", async () => {
    let decline: (taken: boolean) => void = () => {};
    const f = field(10, () => new Promise<boolean>((r) => (decline = r)));
    f.commit("25");
    f.text = "3"; // the user went on typing
    decline(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.text).toBe("3");
  });

  it("text that is not a number, or the value itself, sends nothing; out of range is clamped", () => {
    const f = field(10);
    f.commit("abc");
    expect(f.text).toBe("10");
    f.commit("10");
    f.commit("250");
    expect([f.sent, f.text]).toEqual([[100], "100"]);
  });
});
