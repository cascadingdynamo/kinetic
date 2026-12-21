/** Where the focus goes as a kit dialog closes (kit/Dialog.tsx): back to the opener, or the
    shell's fallback, never left in the closed dialog. The real window: app-agent-drafts.test.ts. */
import { expect, it } from "vitest";
import { focusLeftBehind } from "../../src/ui/look/kit/Dialog.js";

const doc = { body: null as unknown };
const el = (inside: unknown[] = []) => {
  const e = { ownerDocument: doc, contains: (o: unknown) => o === e || inside.includes(o) };
  return e as unknown as Element;
};

it("gives the focus back when the closed dialog, or a control in it, still has it", () => {
  const control = el();
  const dialog = el([control]);
  doc.body = el();
  // opened while the page itself had the focus: no opener the browser could restore
  expect(focusLeftBehind(dialog, dialog, doc.body as Element)).toBe(true);
  expect(focusLeftBehind(control, dialog, doc.body as Element)).toBe(true);
  expect(focusLeftBehind(doc.body as Element, dialog, null)).toBe(true);
  expect(focusLeftBehind(null, dialog, null)).toBe(true);
  const opener = el();
  expect(focusLeftBehind(opener, dialog, opener)).toBe(true);
  // something else took it as the dialog closed: it keeps it
  expect(focusLeftBehind(el(), dialog, opener)).toBe(false);
});
