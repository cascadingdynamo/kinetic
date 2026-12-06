/** Checks a `project:create` call's argument before any disk work; the values themselves
    (name rules, size range, template id) are `createProject`'s to judge. */
import type { NewProjectRequest } from "../../shared/templates/index.js";

/** No real path or id is this long; stops a huge string being carried further. */
const MAX_TEXT = 4096;

const text = (o: Record<string, unknown>, key: string): string => {
  const v = o[key];
  if (typeof v !== "string" || v.length > MAX_TEXT) {
    throw new Error(`project:create expects ${key} to be text`);
  }
  return v;
};
const num = (o: Record<string, unknown>, key: string): number => {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new Error(`project:create expects ${key} to be a number`);
  }
  return v;
};

export function readNewProjectRequest(x: unknown): NewProjectRequest {
  if (typeof x !== "object" || x === null || Array.isArray(x)) {
    throw new Error("project:create expects a request object");
  }
  const o = x as Record<string, unknown>;
  return {
    templateId: text(o, "templateId"),
    width: num(o, "width"),
    height: num(o, "height"),
    name: text(o, "name"),
    parent: text(o, "parent"),
  };
}
