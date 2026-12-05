export {
  aspectLabel,
  describeSize,
  findFormat,
  VIDEO_FORMATS,
  type VideoFormat,
} from "./formats.js";
export { type EditResult, setMemberAt, setTopLevelMember } from "./json-edit.js";
export {
  CURRENT_SCHEMA_VERSION,
  migrate,
  migrateText,
  newKeyframeId,
  renamedV1Key,
  V1_COLLIDING_KEYS,
} from "./migrate.js";
export {
  applyOperation,
  applyOperationToText,
  getOperation,
  isSettingId,
  MAX_EDITS_PER_OBJECT,
  MAX_PREF_BYTES,
  MAX_PREF_DEPTH,
  type Operation,
  type OperationCall,
  type OperationProblem,
  type ProjectDoc,
  registerOperation,
  type SetProjectPrefPayload,
  setProjectPref,
} from "./operations/index.js";
export { parseProjectText } from "./parse.js";
export { isPlainJson } from "./plain-json.js";
export { hasErrors, type Problem, type ProblemCode } from "./problems.js";
export {
  type Asset,
  type AudioClip,
  type AudioTrack,
  CLIP_LABELS,
  type ClipLabel,
  type Modifier,
  type MutedCheck,
  type Project,
  type Settings,
  type Track,
  type VisualClip,
  type VisualTrack,
} from "./schema.js";
export { serializeProject } from "./serialize.js";
export { validateProject } from "./validate.js";
