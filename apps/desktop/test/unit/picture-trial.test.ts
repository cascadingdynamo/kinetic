/** Trial T2 (evals/mcp/picture-trial.ts) without a model: its answers can be told right from wrong. */
import { expect, it } from "vitest";
import {
  CELLS,
  codeOf,
  firstFrame,
  PICTURES,
  scoreOf,
  TOOLS,
} from "../../../../evals/mcp/picture-trial.js";

it("counts the codes that were read right, by tool, picture and size", () => {
  const right = TOOLS.flatMap((tool) =>
    PICTURES.flatMap(({ name }) =>
      Array.from({ length: CELLS }, (_, i) => {
        const frame = firstFrame(tool, name) + i;
        const codes = ["large", "medium", "small"].map((size) => codeOf(frame, size));
        return `${tool} ${name} ${frame} ${codes.join(" ")}`;
      }),
    ),
  );
  for (const row of scoreOf(right.join("\n")))
    expect(row).toMatchObject({ large: CELLS, medium: CELLS, small: CELLS, arrived: true });

  const [first, second] = scoreOf(
    [
      (right[0] as string).replace(/\S+$/, "?"),
      // a right code under another frame's number is wrong
      (right[1] as string).replace(/ 1 /, " 2 "),
      "trial_alone small-line no picture",
    ].join("\n"),
  );
  expect(first).toMatchObject({ large: 1, medium: 1, small: 0, arrived: true });
  expect(second).toMatchObject({ large: 0, arrived: false });
});
