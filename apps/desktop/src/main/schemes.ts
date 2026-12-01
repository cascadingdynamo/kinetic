/**
 * Registers the app's custom schemes. `registerSchemesAsPrivileged` may be called only once and
 * only before the app is ready, so every scheme goes through here (idempotent).
 */
import { protocol } from "electron";
import { RENDER_HOST_SCHEME, UI_SCHEME } from "./request-filter.js";

let registered = false;
export function registerSchemes(): void {
  if (registered) return;
  registered = true;
  const privileges = { standard: true, secure: true, supportFetchAPI: true };
  protocol.registerSchemesAsPrivileged([
    { scheme: RENDER_HOST_SCHEME, privileges },
    { scheme: UI_SCHEME, privileges },
  ]);
}
