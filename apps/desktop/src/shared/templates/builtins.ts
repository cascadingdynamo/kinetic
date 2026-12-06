import type { TemplateDef } from "./types.js";

/**
 * Kinetic's own templates, in the order the picker shows them. Adding one is one entry here (and,
 * for a resource template, its folder and `extraResources` line). Bare ids are built-ins only;
 * `registerBuiltInTemplates` registers these.
 */
export const BUILTIN_TEMPLATES: readonly TemplateDef[] = [
  {
    id: "blank",
    title: "newProject.template.blank",
    defaultName: "newProject.name.untitled",
    defaultSize: { width: 1920, height: 1080 },
    source: { kind: "generated" },
  },
  {
    id: "example",
    title: "newProject.template.example",
    defaultName: "newProject.name.example",
    defaultSize: { width: 1080, height: 1920 },
    source: { kind: "resource", path: "templates/example" },
  },
];
