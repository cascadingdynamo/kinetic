/**
 * Test hooks only: generated templates `test.t1`…`test.tN` for the picker's scaling tests. They
 * go into this page's registry and, through the bridge's test door, into main's, so Create finds
 * them. Production code names none of them.
 */

import { t } from "../../shared/strings/index.js";
import { registerTemplate, type TemplateDef } from "../../shared/templates/index.js";

const SHAPES = [
  [1080, 1920],
  [1920, 1080],
  [1080, 1080],
  [1080, 1350],
] as const;

let made = 0;

/** Adds the next `n` test templates (numbering goes on from the last call). */
export async function addTemplates(n: number): Promise<void> {
  const defs: TemplateDef[] = [];
  for (let i = 0; i < n; i++) {
    const k = ++made;
    const [width, height] = SHAPES[(k - 1) % SHAPES.length] as readonly [number, number];
    defs.push({
      id: `test.t${k}`,
      title: { text: t("newProject.test.title", { n: String(k) }) },
      defaultName: { text: t("newProject.test.name", { n: String(k) }) },
      defaultSize: { width, height },
      source: { kind: "generated" },
    });
  }
  // main first: a card on the page is never one Create can't find
  await window.kinetic.project.testRegisterTemplates?.(defs);
  for (const def of defs) registerTemplate(def);
}
