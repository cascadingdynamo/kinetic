import {
  BUILTIN_SETS,
  DEVICES,
  type Device,
  mapRegions,
  screensOf,
  type VideoSize,
  ZONE_LIMITS,
  type ZoneSet,
} from "@kinetic/project";
import { t } from "../../../shared/strings/index.js";

export type Area = ZoneSet["regions"][number];
export type Handle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type Horizontal = NonNullable<Area["h"]>["edge"];
type Vertical = NonNullable<Area["v"]>["edge"];
type Anchor = Horizontal | Vertical | "width" | "height";
type Point = { x: number; y: number };

export interface Draft {
  set: ZoneSet;
  screen: string;
  selected: string | null;
}

/** The picker and the new draft identify the same built-in viewer. */
export function copyName(set: ZoneSet) {
  const { name, viewer } = set;
  return viewer ? t("zoneEditor.viewer", { name, viewer }) : t("zoneEditor.copy", { name });
}

/** New and copied sets have no library identity. Only the host knows which file may be replaced. */
export function openDraft(initial: ZoneSet | null, video: VideoSize): Draft {
  let set: ZoneSet;
  if (!initial) {
    set = {
      id: "draft",
      name: t("zoneEditor.untitled"),
      fit: "contain",
      basis: "estimate",
      summary: "",
      screens: ["custom"],
      devices: [
        {
          id: "custom",
          name: t("zoneEditor.screenName", { n: 1 }),
          w: Math.min(video.w, ZONE_LIMITS.points),
          h: Math.min(video.h, ZONE_LIMITS.points),
          src: "estimate",
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
        },
      ],
      regions: [],
    };
  } else if (BUILTIN_SETS.some((s) => s.id === initial.id)) {
    const { app: _app, viewer: _viewer, ...fields } = initial;
    set = { ...fields, id: "draft", name: copyName(initial) };
  } else {
    set = initial;
  }
  const screen = set.screens[0];
  if (!screen) throw new Error("A zone set needs a screen.");
  return { set, screen, selected: set.regions[0]?.id ?? null };
}

export function screenOf({ set, screen }: Draft) {
  const device = screensOf(set, DEVICES).find((d) => d.id === screen);
  if (!device) throw new Error("The screen is missing from the set.");
  return device;
}

export const areaOf = ({ set, selected }: Draft) => set.regions.find((a) => a.id === selected);

export function screenActions({ set, screen }: Draft) {
  const local = set.devices?.some((device) => device.id === screen);
  const room = (set.devices?.length ?? 0) < ZONE_LIMITS.devices;
  return { local, edit: room || !!local, add: room && set.screens.length < ZONE_LIMITS.screens };
}

export function editScreen(
  d: Draft,
  change: Partial<Pick<Device, "w" | "h" | "name" | "insets">>,
): Draft {
  const { local, edit } = screenActions(d);
  if (!edit) return d;
  const devices = d.set.devices ?? [];
  // A built-in gets an override only here, in this set's own devices.
  const revised = { ...screenOf(d), ...change };
  return {
    ...d,
    set: {
      ...d.set,
      devices: local
        ? devices.map((device) => (device.id === d.screen ? revised : device))
        : [...devices, revised],
    },
  };
}

export function addScreen(d: Draft): Draft {
  if (!screenActions(d).add) return d;
  const { set } = d;
  const devices = set.devices ?? [];
  const names = [...DEVICES, ...devices];
  let n = set.screens.length + 1;
  while (names.some((s) => s.id === `custom-${n}` || s.name === t("zoneEditor.screenName", { n })))
    n++;
  const next = { ...screenOf(d), id: `custom-${n}`, name: t("zoneEditor.screenName", { n }) };
  return {
    ...d,
    screen: next.id,
    set: { ...set, screens: [...set.screens, next.id], devices: [...devices, next] },
  };
}

export function removeScreen(d: Draft): Draft {
  const { set, screen } = d;
  if (set.screens.length <= 1) return d;
  const screens = set.screens.filter((id) => id !== screen);
  const { devices, ...fields } = set;
  const kept = devices?.filter((device) => device.id !== screen);
  const next = screens[set.screens.indexOf(screen)] ?? screens.at(-1);
  if (!next) return d;
  return {
    ...d,
    screen: next,
    set: kept?.length ? { ...set, screens, devices: kept } : { ...fields, screens },
  };
}

export function editArea(d: Draft, change: Partial<Omit<Area, "id">>): Draft {
  const regions = d.set.regions.map((a) => (a.id === d.selected ? { ...a, ...change } : a));
  return { ...d, set: { ...d.set, regions } };
}

export function removeArea(d: Draft): Draft {
  const index = d.set.regions.findIndex((a) => a.id === d.selected);
  if (index < 0) return d;
  const regions = d.set.regions.filter((a) => a.id !== d.selected);
  return {
    ...d,
    selected: (regions[index] ?? regions.at(-1))?.id ?? null,
    set: { ...d.set, regions },
  };
}

/** 1:1 screen coordinates include the bars and areas outside the fitted video. */
export function screenAreas(set: Pick<ZoneSet, "regions">, screen: Device) {
  return mapRegions({ fit: "contain", regions: set.regions }, screen, screen).rects;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Inverse of an edge anchor. Zero includes the system bar. A full axis stays responsive. */
function span<E extends Horizontal | Vertical>(
  start: number,
  end: number,
  length: number,
  insets: Device["insets"],
  from: E,
  to: E,
  previous?: { edge: E; near: number; far: number } | null,
) {
  if (start === 0 && end === length) return null;
  const exactFrom = start > insets[from] || (start === 0 && end >= insets[from]);
  const exactTo = length - end > insets[to] || (end === length && length - start >= insets[to]);
  const edge =
    exactFrom === exactTo
      ? (previous?.edge ?? (start <= length - end ? from : to))
      : exactFrom
        ? from
        : to;
  // A new drawing can snap to a bar. Never stretch an existing area to reach one.
  if (previous !== undefined && !(edge === from ? exactFrom : exactTo)) return previous;
  const inset = insets[edge];
  return {
    edge,
    near: Math.max(0, (edge === from ? start : length - end) - inset),
    far: Math.max(0, (edge === from ? end : length - start) - inset),
  };
}

/** Moves the area to that side at the size it shows. A full axis takes a third of the screen. */
export function anchor(d: Draft, edge: Anchor): Draft {
  const old = areaOf(d);
  if (!old || old.h?.edge === edge || old.v?.edge === edge) return d;
  if (edge === "width") return editArea(d, { h: null });
  if (edge === "height") return editArea(d, { v: null });
  const screen = screenOf(d);
  // Project only this axis. The other one can be entirely off the current screen.
  const horizontal = edge === "left" || edge === "right";
  const [box] = screenAreas({ regions: [{ ...old, [horizontal ? "v" : "h"]: null }] }, screen);
  if (!box) {
    // No visible box to preserve here. Keep its distances from the chosen edge.
    if (horizontal && old.h) return editArea(d, { h: { ...old.h, edge } });
    if (!horizontal && old.v) return editArea(d, { v: { ...old.v, edge } });
    return d;
  }
  const axis = horizontal ? old.h : old.v;
  const { w, h, insets } = screen;
  const length = horizontal ? w : h;
  const inset = insets[edge];
  const size = !axis
    ? Math.max(Math.min(1, length), Math.round(length / 3))
    : horizontal
      ? box.x1 - box.x0
      : box.y1 - box.y0;
  // Zero reaches the screen's edge and includes the system bar.
  let near = 0;
  let far = size - inset;
  if (far < 0) {
    // Too thin to cover the bar: rest just inside it. Never stretch a clipped area to do so.
    const clipped = axis && insets[axis.edge] + axis.far > length;
    if (clipped || inset + 1 + size > length) return d;
    near = 1;
    far = 1 + size;
  }
  return editArea(d, { [horizontal ? "h" : "v"]: { edge, near, far } });
}

export function addArea(d: Draft, a?: Point, b?: Point): Draft {
  const { set } = d;
  if (set.regions.length >= ZONE_LIMITS.regions) return d;
  const { w, h, insets } = screenOf(d);
  const start = a ?? { x: w / 3, y: h * 0.4 };
  const end = b ?? { x: (w * 2) / 3, y: h * 0.6 };
  const l = clamp(Math.round(Math.min(start.x, end.x)), 0, w - Math.min(1, w));
  const top = clamp(Math.round(Math.min(start.y, end.y)), 0, h - Math.min(1, h));
  const right = clamp(Math.round(Math.max(start.x, end.x)), l + Math.min(1, w), w);
  const bottom = clamp(Math.round(Math.max(start.y, end.y)), top + Math.min(1, h), h);
  let n = set.regions.length + 1;
  while (
    set.regions.some((r) => r.id === `area-${n}` || r.label === t("zoneEditor.areaName", { n }))
  )
    n++;
  const region: Area = {
    id: `area-${n}`,
    label: t("zoneEditor.areaName", { n }),
    src: "estimate",
    h: span(l, right, w, insets, "left", "right"),
    v: span(top, bottom, h, insets, "top", "bottom"),
  };
  return { ...d, selected: region.id, set: { ...set, regions: [...set.regions, region] } };
}

/** Only change the axes the gesture touched. A region may extend beyond this screen on purpose. */
export function moveArea(d: Draft, handle: Handle, dx: number, dy: number): Draft {
  const screen = screenOf(d);
  const area = areaOf(d);
  const box = screenAreas(d.set, screen).find((a) => a.id === d.selected);
  if (!area || !box) return d;
  const { w, h, insets } = screen;
  let { x0, x1, y0, y1 } = box;
  if (handle === "move") {
    const x = clamp(Math.round(dx), -x0, w - x1);
    const y = clamp(Math.round(dy), -y0, h - y1);
    x0 += x;
    x1 += x;
    y0 += y;
    y1 += y;
  } else {
    const x = Math.round(dx);
    const y = Math.round(dy);
    if (x && handle.includes("w")) x0 = clamp(x0 + x, 0, x1 - Math.min(x1, 1));
    if (x && handle.includes("e")) x1 = clamp(x1 + x, Math.min(w, x0 + 1), w);
    if (y && handle.includes("n")) y0 = clamp(y0 + y, 0, y1 - Math.min(y1, 1));
    if (y && handle.includes("s")) y1 = clamp(y1 + y, Math.min(h, y0 + 1), h);
  }
  return editArea(d, {
    h: x0 === box.x0 && x1 === box.x1 ? area.h : span(x0, x1, w, insets, "left", "right", area.h),
    v: y0 === box.y0 && y1 === box.y1 ? area.v : span(y0, y1, h, insets, "top", "bottom", area.v),
  });
}
