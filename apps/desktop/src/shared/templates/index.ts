/** The Templates registry, sizes and the name check (ADR 0013). Built-ins register only through
    `registerBuiltInTemplates`. */
export { BUILD_MARK, BUILD_RANDOM_LENGTH, buildFolderName } from "./build-folder-name.js";
export {
  freeName,
  NAME_MAX,
  type NameProblem,
  projectNameProblem,
  projectNameRulesProblem,
} from "./name.js";
export {
  getTemplate,
  listTemplates,
  registerBuiltInTemplates,
  registerTemplate,
  SEARCH_AFTER,
  subscribeTemplates,
  type TemplateDef,
  type TemplateSource,
  type TemplateText,
} from "./registry.js";
export {
  evenSize,
  isValidSize,
  NEW_PROJECT_FPS,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_PRESETS,
} from "./sizes.js";
export { isTemplateText, templateText } from "./text.js";
export type { CreateResult, NewProjectRequest } from "./types.js";
