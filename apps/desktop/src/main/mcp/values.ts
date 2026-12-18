/**
 * A clip's values at frames: every prop and transform value after keyframes and easing, for `find`
 * and `kinetic inspect --clip`. `resolveFrame`, which draws the video, works them out; nothing here does.
 */
import { BUILTIN_MODIFIERS, resolveFrame, type Sentence, say } from "@kinetic/engine";
import { lastFrame, type Project, type Refusal } from "@kinetic/project";
import { componentTable } from "../../shared/component-table.js";
import type { ComponentInfo } from "../../worker/describe-components.js";
import type { Item, ItemValue } from "./items.js";
import { quote } from "./quote.js";

/** What these values leave out (#416), said with each answer. */
export const NOT_IN_VALUES =
  "Motion written inside a component's code isn't in these values: they are what the code is given.";

export interface FrameValues {
  at_frame: number;
  props: Record<string, unknown>;
  transform: Record<string, number>;
  /** Those that are on, in their order. */
  modifiers: { id: string; name: string; props: Record<string, unknown> }[];
  /** Values that can't be used, so that the default is drawn (a modifier: nothing). */
  not_valid?: string[];
}

type Refused = Refusal & { fix: Sentence };

/** The frames on which `clip` has values: its own, as far as the video goes. */
export function framesWithValues(
  project: Project,
  { name, clip }: Item,
): { first: number; last: number } | Refused {
  const none = (message: Sentence, fix: Sentence): Refused => ({
    code: "values.none",
    message,
    field: "item",
    fix,
  });
  const track = project.tracks.find((t) => t.id === clip?.track);
  if (!clip || track?.kind !== "visual")
    return none(
      say`${quote(name, 60)} is only sound, with no values to work out: use a clip that is drawn.`,
      say`Give a clip that has a \`component\`.`,
    );
  const end = lastFrame(project);
  if (clip.first > end)
    return none(
      say`${quote(name, 60)} starts after the video's last frame (${end}): use a clip that starts before it.`,
      say`Make the video longer or move the clip, or give another clip.`,
    );
  return { first: clip.first, last: Math.min(clip.last, end) };
}

/** The values of the clip `item` at `frames`, also when it is off or its track hidden.
    `components`: as the render window describes them. */
export function valuesAt(
  project: Project,
  components: Readonly<Record<string, ComponentInfo>>,
  item: Item,
  frames: readonly number[],
): FrameValues[] | Refused {
  const range = framesWithValues(project, item);
  if ("code" in range) return range;
  const beyond = frames.find((f) => f < range.first || f > range.last);
  if (beyond !== undefined)
    return {
      code: "values.badFrame",
      message: say`Frame ${beyond} isn't one ${quote(item.name, 60)} is drawn at: use frames ${range.first} to ${range.last}.`,
      field: "values_at_frames",
      fix: say`Give \`values_at_frames\` only frames from ${range.first} to ${range.last}.`,
    };
  const track = project.tracks.find((t) => t.id === item.clip?.track);
  const clip =
    track?.kind === "visual"
      ? track.clips.find((c) => c.id === item.id && c.from === item.clip?.first)
      : undefined;
  // the built-in ones are always among them, once they load
  if (Object.keys(components).length === 0)
    return {
      code: "values.none",
      message: say`Kinetic can't load this project's components, so it can't work out the values of ${quote(item.name, 60)}: correct the components first.`,
      fix: say`Call \`check\`: it says what is wrong.`,
    };
  const table = componentTable(components);
  if (track?.kind !== "visual" || !clip || !table.has(clip.component))
    return {
      code: "values.none",
      message: say`The component ${quote(clip?.component ?? "", 60)} can't be read, so its props aren't known: use a clip whose component builds.`,
      field: "item",
      fix: say`Call \`check\`: it says what is wrong with the component.`,
    };
  // the clip alone and shown: its values are the same, whatever is around it
  const alone = {
    settings: project.settings,
    tracks: [{ kind: "visual" as const, clips: [{ ...clip, enabled: true }] }],
  };
  return frames.map((frame) => {
    const [drawn] = resolveFrame(alone, table, frame).items;
    if (!drawn) throw new Error(`${clip.id} isn't drawn at frame ${frame}`);
    const bad = new Set(drawn.propIssues);
    // the drawing code leaves out those that are off or of no known type
    const on = (clip.modifiers ?? []).filter(
      (m) => m.enabled !== false && BUILTIN_MODIFIERS.has(m.type),
    );
    return {
      at_frame: frame,
      props: drawn.props,
      transform: { ...drawn.transform },
      modifiers: (drawn.modifiers ?? []).map((m, i) => ({
        id: on[i]?.id ?? "",
        name: m.type,
        props: m.props,
      })),
      ...(bad.size > 0
        ? {
            not_valid: [...bad].map((b) => (/^(transform|modifiers)\./.test(b) ? b : `props.${b}`)),
          }
        : {}),
    };
  });
}

/** `values` as items of an answer: what is the same on every frame once, then what differs, frame
    by frame. */
export function valueItems(item: Item, values: readonly FrameValues[]): Item[] {
  const { id, name, not_on_screen } = item.short;
  const perFrame = values.map(({ props, transform, modifiers, not_valid }): ItemValue[] => [
    ...(not_on_screen ? [{ path: ["not_on_screen"], value: not_on_screen }] : []),
    ...(not_valid ? [{ path: ["not_valid"], value: not_valid }] : []),
    ...Object.entries(props).map(([k, value]) => ({ path: ["props", k], value })),
    ...Object.entries(transform).map(([k, value]) => ({ path: ["transform", k], value })),
    ...modifiers.map((m) => ({ path: ["modifiers", m.id], value: m })),
  ]);
  const itemAt = (at_frames: number[], members: ItemValue[]): Item => ({
    kind: "values",
    id: item.id,
    name: item.name,
    short: { kind: "values", id, name, at_frames },
    values: members,
    text: [],
  });
  const [first = []] = perFrame;
  // every frame has the same members, in the same order
  const same = first.map((m, i) => {
    const text = JSON.stringify(m.value);
    return perFrame.every((of) => JSON.stringify(of[i]?.value) === text);
  });
  // modifiers apply in their order, which only all of them together show
  const isModifier = (i: number) => first[i]?.path[0] === "modifiers";
  if (same.some((s, i) => !s && isModifier(i)))
    for (const i of same.keys()) if (isModifier(i)) same[i] = false;
  const moving = same.includes(false)
    ? perFrame.map((of, n) =>
        itemAt(
          [values[n]?.at_frame as number],
          of.filter((_, i) => !same[i]),
        ),
      )
    : [];
  const still = first.filter((_, i) => same[i]);
  return [
    ...(still.length > 0
      ? [
          itemAt(
            values.map((v) => v.at_frame),
            still,
          ),
        ]
      : []),
    ...moving,
  ];
}
