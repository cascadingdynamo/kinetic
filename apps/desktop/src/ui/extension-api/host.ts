/**
 * The app side of the extension API: builds a `KineticApi` for one owner on top of the real
 * registries and the store, and activates a list of extension modules. Features get the object it
 * builds; code under src/ui/extensions/ never imports this file.
 */

import type { FC } from "react";
import { checkCounts, registerCheckSource, subscribeChecks } from "../checks/registry.js";
import { type CommandCategory, registerCommand, runCommand } from "../commands/registry.js";
import type { ToastTone } from "../look/kit/Toast.js";
import { type Placement, registerPanel } from "../panels/registry.js";
import { registerStatusItem } from "../shell/status-items.js";
import { type StoreState, useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";
import {
  type ApiAsset,
  type ApiCategory,
  type ApiPlacement,
  type ApiTone,
  type ApiTrack,
  type ExtensionModule,
  KINETIC_API_VERSION,
  type KineticApi,
  type ProjectSnapshot,
  type Unregister,
} from "./index.js";

// Contract checks at compile time: the public copies must stay equal to the internal types.
// If the app adds or drops one, typecheck fails here, not inside a feature built on the API.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
type Within<A, B> = [A] extends [B] ? true : never;
// Every API category is a command category. The app's own "Edit" (Undo, Redo; plan Task 10) is
// not in the API yet: whether extensions may add to it is decided with kineticApi 0.4.0 (Task 14).
const sameCategory: Within<ApiCategory, CommandCategory> = true;
const onlyEditIsAppOwn: Same<Exclude<CommandCategory, ApiCategory>, "Edit"> = true;
void onlyEditIsAppOwn;
const samePlacement: Same<ApiPlacement, Placement> = true;
const sameTone: Same<ApiTone, ToastTone> = true;
void sameCategory;
void samePlacement;
void sameTone;

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** The snapshot of the open project. The store keeps project.json unvalidated: read defensively. */
function snapshotOf(p: NonNullable<StoreState["project"]>): ProjectSnapshot {
  const json = obj(p.load.project);
  const tracks: ApiTrack[] = arr(json?.tracks).flatMap((t) => {
    const o = obj(t);
    if (!o) return [];
    return [
      {
        id: str(o.id),
        name: str(o.name, str(o.id)),
        kind: o.kind === "audio" ? "audio" : "visual",
        clipCount: arr(o.clips).length,
      },
    ];
  });
  const assets: ApiAsset[] = arr(json?.assets).flatMap((a) => {
    const o = obj(a);
    return o ? [{ id: str(o.id), type: str(o.type), path: str(o.path) }] : [];
  });
  const { width, height } = videoSizeOf(json);
  return {
    name: p.name,
    width,
    height,
    fps: p.fps,
    durationFrames: p.durationFrames,
    tracks,
    assets,
  };
}

/** One snapshot shared by every API object, rebuilt only when the store's project changes. */
let cache: { project: StoreState["project"]; snap: ProjectSnapshot | null } | undefined;
function currentSnapshot(): ProjectSnapshot | null {
  const { project } = useStore.getState();
  if (cache?.project !== project) {
    cache = { project, snap: project ? snapshotOf(project) : null };
  }
  return cache.snap;
}

function subscribeProject(onChange: () => void): Unregister {
  let last = currentSnapshot();
  return useStore.subscribe(() => {
    const next = currentSnapshot();
    if (next === last) return;
    last = next;
    onChange();
  });
}

/** The largest minimum a panel may ask for, per axis, in CSS px (larger than any screen). */
const MAX_PANEL_MIN = 4000;

/** `minSize` as the API allows it (each axis finite, 0 to MAX_PANEL_MIN), or a throw. */
function checkedMinSize(id: string, v: unknown): { width?: number; height?: number } | undefined {
  if (v === undefined) return undefined;
  const o = obj(v);
  if (!o) throw new Error(`Panel "${id}": minSize must be { width?, height? }`);
  const out: { width?: number; height?: number } = {};
  for (const axis of ["width", "height"] as const) {
    const n = o[axis];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_PANEL_MIN) {
      throw new Error(
        `Panel "${id}": minSize.${axis} must be a number from 0 to ${MAX_PANEL_MIN} (px)`,
      );
    }
    out[axis] = n;
  }
  return out;
}

export interface HostDeps {
  copyText(text: string): Promise<void>;
  /** Left out: read from the bridge (false without one). */
  sandboxDisabled?: boolean;
}
const defaultDeps: HostDeps = {
  copyText: (text) => window.kinetic.clipboard.writeText(text),
};

/** An API object plus a way to undo everything registered (and subscribed) through it. */
function buildApi(owner: string, deps: HostDeps): { api: KineticApi; undo(): void } {
  const own = (kind: string, id: string) => {
    if (!id.startsWith(`${owner}.`)) {
      throw new Error(`${kind} "${id}" must start with "${owner}."`);
    }
  };
  const live = new Set<Unregister>();
  const track = (off: Unregister): Unregister => {
    const un = () => {
      live.delete(un);
      off();
    };
    live.add(un);
    return un;
  };
  const api: KineticApi = {
    apiVersion: KINETIC_API_VERSION,
    owner,
    app: Object.freeze({
      sandboxDisabled:
        deps.sandboxDisabled ??
        (typeof window !== "undefined" && window.kinetic?.app?.sandboxDisabled === true),
    }),
    registerPanel(panel) {
      own("Panel", panel.id);
      const { id, title, component, defaultPlacement } = panel;
      // Only the fields the API names: a script can pass anything at run time.
      const minSize = checkedMinSize(id, (panel as { minSize?: unknown }).minSize);
      const tabBadge: unknown = (panel as { tabBadge?: unknown }).tabBadge;
      if (tabBadge !== undefined && typeof tabBadge !== "function") {
        throw new Error(`Panel "${id}": the component drawn in its tab must be a function`);
      }
      return track(
        registerPanel({
          id,
          title,
          component,
          defaultPlacement,
          props: { api },
          ...(minSize ? { minSize } : {}),
          ...(tabBadge ? { tabBadge: tabBadge as FC<{ api: KineticApi }> } : {}),
        }),
      );
    },
    registerCommand(command) {
      own("Command", command.id);
      return track(registerCommand({ ...command }));
    },
    runCommand: (id) => runCommand(id),
    project: {
      get: currentSnapshot,
      subscribe: (onChange) => track(subscribeProject(onChange)),
    },
    checks: {
      counts: checkCounts,
      subscribe: (onChange) => track(subscribeChecks(onChange)),
    },
    toast: (text, tone) => useStore.getState().toast(text, tone),
    copyText: (text) => deps.copyText(text),
    registerCheckSource(source) {
      own("Check source", source.id);
      return track(registerCheckSource(source));
    },
    registerStatusItem(item) {
      own("Status item", item.id);
      return track(registerStatusItem({ ...item, api }));
    },
  };
  return {
    api,
    undo() {
      for (const un of [...live].reverse()) un();
    },
  };
}

/** The API object for `owner`. Every id it registers must start with "<owner>.". */
export function createKineticApi(owner: string, deps: HostDeps = defaultDeps): KineticApi {
  return buildApi(owner, deps).api;
}

export interface ActivationResult {
  active: string[];
  failed: { id: string; reason: string }[];
  /** Removes everything the active extensions registered. */
  deactivate(): void;
}

/**
 * Activates each module in order, as owner `<module id>`. One that throws while activating (or
 * whose `activate` returns a promise that rejects, later) has what it registered undone, leaves
 * `active` for `failed` and gets a warning toast; the others still start.
 */
export function activateExtensions(
  list: readonly ExtensionModule[],
  deps: HostDeps = defaultDeps,
): ActivationResult {
  const active: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  const running: { id: string; undo(): void }[] = [];
  const fail = (ext: ExtensionModule, undo: () => void, e: unknown) => {
    undo();
    const reason = e instanceof Error ? e.message : String(e);
    failed.push({ id: ext.id, reason });
    useStore.getState().toast(`“${ext.title}” didn't start: ${reason}`, "warn");
  };
  for (const ext of list) {
    const { api, undo } = buildApi(ext.id, deps);
    let returned: unknown;
    try {
      returned = ext.activate(api);
    } catch (e) {
      fail(ext, undo, e);
      continue;
    }
    const entry = { id: ext.id, undo };
    active.push(ext.id);
    running.push(entry);
    if (returned instanceof Promise) {
      returned.catch((e: unknown) => {
        const i = running.indexOf(entry);
        if (i < 0) return; // already deactivated
        running.splice(i, 1);
        active.splice(active.indexOf(ext.id), 1);
        fail(ext, undo, e);
      });
    }
  }
  return {
    active,
    failed,
    deactivate() {
      for (const r of running.splice(0).reverse()) r.undo();
    },
  };
}
