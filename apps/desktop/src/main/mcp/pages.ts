/**
 * Splits the items of an answer into pages that fit a budget. Every item comes once, and no value is
 * dropped: what doesn't fit one page with its item follows on the next ones, a very long value in
 * parts.
 */
import { cut, type Item, type ItemValue } from "./items.js";

/** A value that comes after its item: whole, or one part of its text. */
export interface Rest {
  id: string;
  name: string;
  /** Of a clip's values at frames: the frames. */
  at_frames?: number[];
  path: string[];
  value?: unknown;
  /** `as: "json"`: the value's JSON is in pieces, to be joined before it is read. */
  as?: "text" | "json";
  text?: string;
  part?: number;
  last?: boolean;
}

export interface Page {
  items: Record<string, unknown>[];
  rest: Rest[];
  /** Items that come on later pages. */
  left: number;
  /** More values of its last item come with the next page. */
  goesOn?: true;
}

const sizeOf = (v: unknown) => JSON.stringify(v).length;
/** What an item's own groups (`props`, `other`…) take, at most. */
const GROUPS = 120;
/** The longest a member's own name is beside a value that comes after its item, as JSON. */
const MAX_MEMBER = 2000;

/** `item` with `values`, each where an agent looks for it. */
function assemble(item: Item, values: readonly ItemValue[], follows: boolean) {
  const inGroup = (name: string) => values.filter((v) => v.path[0] === name && v.path.length === 2);
  const map = (vs: readonly ItemValue[]) =>
    Object.fromEntries(vs.map((v) => [v.path.at(-1), v.value]));
  const own = values.filter((v) => v.path.length === 1);
  const groups = Object.fromEntries(
    ["transform", "settings", "other"].map((name) => [name, map(inGroup(name))]),
  );
  const modifiers = inGroup("modifiers").map((v) => v.value);
  return {
    ...item.short,
    ...map(own),
    ...(["clip", "component", "values"].includes(item.kind)
      ? { props: map(inGroup("props")) }
      : {}),
    ...Object.fromEntries(Object.entries(groups).filter(([, g]) => Object.keys(g).length > 0)),
    ...(modifiers.length > 0 ? { modifiers } : {}),
    ...(follows ? { rest_follows: true } : {}),
  };
}

/** The first characters of `text` whose JSON is at most `room`, never half of a sign. One sign at
    least, whatever the room: who takes a text piece by piece gets to its end. */
export function piece(text: string, room: number): string {
  let out = text.slice(0, Math.max(room, 1));
  while (out.length > 1 && sizeOf(out) - 2 > room) out = out.slice(0, Math.floor(out.length * 0.8));
  return out.length < text.length ? out.replace(/[\uD800-\uDBFF]$/, "") || text.slice(0, 2) : out;
}

/** `room`: the characters a page has for its items. `detailed`: with every value, not in short. */
export function pagesOf(items: readonly Item[], room: number, detailed: boolean): Page[] {
  const pages: Page[] = [];
  let used = 0;
  const turn = (): Page => {
    const page: Page = { items: [], rest: [], left: 0 };
    pages.push(page);
    used = 0;
    return page;
  };
  let page = turn();
  const isEmpty = () => page.items.length + page.rest.length === 0;

  const begin = (item: Item, values: readonly ItemValue[], follows: boolean) => {
    page.items.push(detailed ? assemble(item, values, follows) : item.short);
  };

  items.forEach((item, i) => {
    const values = detailed ? item.values : [];
    const sizes = values.map((v) => sizeOf([v.path, v.value]));
    const base = sizeOf(item.short) + (detailed ? GROUPS : 1);
    const all = sizes.reduce((a, b) => a + b, base);
    // the output's schema drops this name from a map, and not from a value of its own
    const apart = values.map((v) => v.path.at(-1) === "__proto__");
    if (used + all > room && !isEmpty()) page = turn();
    if (all <= room && !apart.includes(true)) {
      begin(item, values, false);
      used += all;
      page.left = items.length - i - 1;
      return;
    }
    // too much for any page: first what fits beside the item, then the rest, one by one
    if (!isEmpty()) page = turn();
    used = base;
    const fits = values.map((_, n) => {
      const size = sizes[n] as number;
      if (apart[n] || used + size > room) return false;
      used += size;
      return true;
    });
    begin(
      item,
      values.filter((_, n) => fits[n]),
      true,
    );
    page.left = items.length - i - 1;
    const add = (entry: Rest) => {
      const size = sizeOf(entry) + 1;
      if (used + size > room && !isEmpty()) {
        page.goesOn = true;
        page = turn();
        page.left = items.length - i - 1;
      }
      page.rest.push(entry);
      used += size;
    };
    const later = values.filter((_, n) => !fits[n]);
    const isModifier = (v: ItemValue) => v.path[0] === "modifiers";
    // they come apart, so their order comes too
    if (later.some(isModifier))
      later.push({
        path: ["modifiers", "#order"],
        value: values.filter(isModifier).map((v) => v.path[1]),
      });
    for (const value of later) {
      const head = {
        id: item.short.id,
        name: item.short.name,
        ...(item.short.at_frames ? { at_frames: item.short.at_frames as number[] } : {}),
        path: value.path.map((p) => cut(p, MAX_MEMBER)),
      };
      const plain: Rest = { ...head, value: value.value };
      if (sizeOf(plain) + 1 <= room) add(plain);
      else {
        const as = typeof value.value === "string" ? "text" : "json";
        let left = as === "text" ? (value.value as string) : JSON.stringify(value.value);
        const around = sizeOf({ ...head, as, text: "", part: 1_000_000, last: false }) + 1;
        for (let part = 1; left !== ""; part++) {
          const text = piece(left, room - around);
          left = left.slice(text.length);
          add({ ...head, as, text, part, last: left === "" });
        }
      }
    }
  });
  return pages;
}
