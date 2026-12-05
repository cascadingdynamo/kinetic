/** Value homes (registry.ts): value types, kinds of value, their home hosts and `requestValue`. */
export {
  BUILT_IN_OWNER,
  currentOf,
  defineBuiltInValueKind,
  defineValueKind,
  defineValueType,
  fieldParse,
  getValueRequest,
  isDeadAsk,
  isOpenRequest,
  type NumberValueField,
  registerValueHost,
  requestValue,
  useValueRequest,
  type ValueField,
  type ValueHost,
  type ValueKind,
  type ValueRequest,
  type ValueRequestInit,
  type ValueScope,
  type ValueType,
} from "./registry.js";
export { editingName, requestName } from "./words.js";
