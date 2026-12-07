/**
 * What a crash report says about each change (`operationRecord`, plan Task 18): its operation
 * types, the ids it named and who made it; never a value.
 */

import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { SessionLogger } from "../../src/diagnostics/logger.js";
import { operationRecord } from "../../src/main/operation-record.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

describe("operationRecord", () => {
  it("types, ids and source; no values", () => {
    const r = operationRecord(
      [
        {
          type: "setProp",
          payload: { clip: "c_1", path: ["props", "text"], value: "secret words" },
        },
        {
          type: "addClip",
          payload: { track: "t_1", clip: { id: "c_2", component: "Title", props: { text: "x" } } },
        },
        { type: "setProjectPref", payload: { id: "kinetic.a.b", value: 42 } },
      ],
      "ai",
      "change",
    );
    expect(r).toEqual({
      op: "setProp+addClip+setProjectPref",
      ids: ["c_1", "c_2", "t_1", "kinetic.a.b"],
      by: "ai",
      step: "change",
    });
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(JSON.stringify(r)).not.toContain("42");
  });

  it("a crash report keeps the last 50 records, as sanitized", () => {
    const dir = realTempDir("kinetic-oprec-");
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const logger = new SessionLogger(join(dir, "log.jsonl"), "main");
    for (let i = 0; i < 60; i++)
      logger.recordOperation(
        operationRecord(
          [{ type: "moveClip", payload: { clip: `c_${i}`, from: i } }],
          "you",
          "undo",
        ),
      );
    const kept = logger.recentOperations();
    expect(kept).toHaveLength(50);
    expect(kept[0]).toEqual({ op: "moveClip", ids: ["c_10"], by: "you", step: "undo" });
  });
});
