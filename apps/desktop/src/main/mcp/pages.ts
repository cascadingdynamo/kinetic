/**
 * Splits the items of an answer into pages that fit a budget. Every item comes once, and no value is
 * dropped: what doesn't fit one page with its item follows on the next ones, a very long value in
 * parts. Each page says which of the project's values it showed whole.
 */
import type { Touched } from "@kinetic/project";
import { cut, type Item, type ItemValue } from "./items.js";

/** A value that comes after its item: whole, or one part of its text. */
export interface Rest {
  id: string;
  name: string;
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
  shown: Touched[];
  /** Items that come on later pages. */
  left: number;
  /** The item whose values go on with the next page. */
  goesOn?: string;
}

const sizeOf = (v: unknown) => JSON.stringify(v).length;
/** What an item's own groups (`props`, `other`…) take, at most. */
const GROUPS = 120;

/** `item` with `values`, each where an agent looks for it. */
function assemble(item: Item, values: readonly ItemValue[], follows: boolean) {
  const inGroup = (name: string) => values.filter((v) => v.path[0] === name && v.path.length === 2);
  const map = (vs: readonly ItemValue[]) =>
    Object.fromEntries(vs.map((v) => [v.path.at(-1), v.value]));
  const own = values.filter((v) => v.own && v.path.length === 1);
  const others = values.filter((v) => !v.own && v.path.length === 1);
  const groups = {
    transform: map(inGroup("transform")),
    other: map(others),
  };
  const modifiers = inGroup("modifiers").map((v) => v.value);
  return {
    ...item.short,
    ...map(own),
    ...(item.kind === "clip" || item.kind === "component" ? { props: map(inGroup("props")) } : {}),
    ...Object.fromEntries(Object.entries(groups).filter(([, g]) => Object.keys(g).length > 0)),
    ...(modifiers.length > 0 ? { modifiers } : {}),
    ...(follows ? { rest_follows: true } : {}),
  };
}

/** The first characters of `text` whose JSON is at most `room`, never half of a sign. */
export function piece(text: string, room: number): string {
  let out = text.slice(0, room);
  while (sizeOf(out) - 2 > room) out = out.slice(0, Math.floor(out.length * 0.8));
  return out.length < text.length ? out.replace(/[\uD800-\uDBFF]$/, "") : out;
}

/** `room`: the characters a page has for its items. `detailed`: with every value, not in short. */
export function pagesOf(items: readonly Item[], room: number, detailed: boolean): Page[] {
  const pages: Page[] = [];
  let used = 0;
  const turn = (): Page => {
    const page: Page = { items: [], rest: [], shown: [], left: 0 };
    pages.push(page);
    used = 0;
    return page;
  };
  let page = turn();
  const isEmpty = () => page.items.length + page.rest.length === 0;

  // an order is seen once a list is here whole: with its last item
  const passed = new Map<string, number>();
  const begin = (item: Item, values: readonly ItemValue[], follows: boolean) => {
    page.items.push(detailed ? assemble(item, values, follows) : item.short);
    page.shown.push(...item.shown);
    for (const v of values) see(item, v);
    if (detailed && !follows && item.whole) page.shown.push(item.whole);
    const { list } = item;
    if (!list) return;
    const key = JSON.stringify(list.path);
    passed.set(key, (passed.get(key) ?? 0) + 1);
    if (passed.get(key) === list.length) page.shown.push({ path: [...list.path, "#order"] });
  };
  const see = (item: Item, { path, own }: ItemValue) => {
    if (!own && item.at) page.shown.push(item.at(path));
  };

  items.forEach((item, i) => {
    const values = detailed ? item.values : [];
    const sizes = values.map((v) => sizeOf([v.path, v.value]));
    const base = sizeOf(item.short) + (detailed ? GROUPS : 1);
    const all = sizes.reduce((a, b) => a + b, base);
    if (used + all > room && !isEmpty()) page = turn();
    if (all <= room) {
      begin(item, values, false);
      used += all;
      page.left = items.length - i - 1;
      return;
    }
    // too much for any page: first what fits beside the item, then the rest, one by one
    used = base;
    const fits = values.map((_, n) => {
      const size = sizes[n] as number;
      if (used + size > room) return false;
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
        page.goesOn = item.short.name;
        page = turn();
        page.left = items.length - i - 1;
      }
      page.rest.push(entry);
      used += size;
    };
    // a member whose own name had to be cut isn't seen
    let named = true;
    for (const value of values.filter((_, n) => !fits[n])) {
      const head = {
        id: item.short.id,
        name: item.short.name,
        path: value.path.map((p) => cut(p)),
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
      if (head.path.every((p, n) => p === value.path[n])) see(item, value);
      else named = false;
    }
    if (item.whole && named) page.shown.push(item.whole);
  });
  return pages;
}
