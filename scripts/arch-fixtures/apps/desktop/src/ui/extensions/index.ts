import { KINETIC_API_VERSION } from "../extension-api/index.js";
import { useStore } from "../store.js";
import { ok } from "./ok-ext/index.js";
export const EXTENSIONS = [ok, KINETIC_API_VERSION, useStore];
