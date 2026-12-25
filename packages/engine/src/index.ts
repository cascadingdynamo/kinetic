export { boundsEnv, clipBounds } from "./bounds.js";
export { BUILTIN_COMPONENTS } from "./builtins/index.js";
export { formatColor, lerpColor, parseColor, type Rgba } from "./color.js";
export {
  type Bounds,
  type BoundsEnv,
  type BoundsFn,
  type ComponentDef,
  ComponentDefError,
  type ComponentRegistry,
  DRAW_HELPER_WORDS,
  DRAW_TIME_FIELDS,
  type DrawFn,
  type DrawHelpers,
  type DrawTime,
  defineComponent,
  MissingAssetError,
  noAssetSet,
  type TextStyle,
} from "./component.js";
export {
  type ContentField,
  type ContentRegistries,
  type ContentSection,
  clipContentSections,
  clipModifierSections,
} from "./content-sections.js";
export { EASING_NAMES, type Easing, type EasingName, ease } from "./easing.js";
export {
  copyJson,
  jsonBytes,
  MAX_JSON_DEPTH,
  MAX_PAYLOAD_DEPTH,
  tooDeepAt,
  tooDeepProblem,
} from "./json-walk.js";
export {
  type Animatable,
  isKeyframed,
  type Keyframe,
  resolveAnimatable,
} from "./keyframes.js";
export {
  createLayerPool,
  type Layer,
  type LayerFactory,
  type LayerPool,
  type PooledLayer,
} from "./layers.js";
export { FIT_TO_CLIPS, type LengthSetting, lastClipEnd, projectLength } from "./length.js";
export {
  componentMetadataProblems,
  modifierMetadataProblems,
  propMetadataProblems,
} from "./metadata.js";
export {
  type ApplyFn,
  defineModifier,
  type MarginFn,
  type ModifierDef,
  type ModifierEnv,
  type ModifierRegistry,
} from "./modifiers/define.js";
export { BUILTIN_MODIFIERS, getModifier, modifierTypes } from "./modifiers/registry.js";
export {
  defaultProps,
  easingSchema,
  KEYFRAME_KEYS,
  KEYFRAMES_KEYS,
  PROP_KIND_TRAITS,
  type PropDef,
  type PropKind,
  type PropMeta,
  type PropValueSchemaOptions,
  type PropWords,
  p,
  propDefProblem,
  propProblem,
  propValueSchema,
} from "./props.js";
export {
  asciiJson,
  capitalized,
  dotted,
  fileNamed,
  joined,
  jsonOf,
  listed,
  named,
  noHiddenBreaks,
  oneLine,
  pathText,
  plain,
  type Quoted,
  quoted,
  renamed,
  type Sentence,
  say,
  sentences,
  shortened,
  sliced,
  uncapitalized,
  zodSays,
} from "./quote.js";
export { seededRandom } from "./random.js";
export {
  type ClipError,
  type ClipSaid,
  clipErrorText,
  ERROR_PLACEHOLDER_COLOR,
  type RenderAssets,
  type RenderOptions,
  renderFrame,
} from "./render.js";
export {
  audibleAudioClips,
  contentTime,
  type DrawItem,
  type DrawList,
  type ResolvableAudioClip,
  type ResolvableClip,
  type ResolvableProject,
  type ResolvedModifier,
  resolveFrame,
} from "./resolve.js";
export { ImpureCallError, withSandbox } from "./sandbox.js";
export { type FrameStretch, SoundMeter, type SoundReading } from "./sound/meter.js";
export {
  type MixedSound,
  mixSound,
  type SoundNeed,
  type SoundReader,
  type SoundReaders,
  soundNeeds,
} from "./sound/mix.js";
export { MAX_SOURCE_RATE, MIN_SOURCE_RATE } from "./sound/resample.js";
export { resolveSound, SOUND_RATE, type SoundItem, sampleAtFrame } from "./sound/resolve.js";
export {
  applyTransform,
  defaultTransform,
  inverseTransformMatrix,
  TRANSFORM_FIELDS,
  TRANSFORM_KEYS,
  type Transform,
  type TransformKey,
  type TransformMatrix,
  transformMatrix,
  transformPoint,
} from "./transform.js";
export {
  isUnitWord,
  measuresTimeInSeconds,
  namesUnit,
  UNIT_WORDS,
  type UnitWord,
} from "./units.js";
