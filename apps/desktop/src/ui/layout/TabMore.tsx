/**
 * A narrow strip's overflow button and list (#93): the kit MoreButton at the strip's end and,
 * under it, a kit Menu of the tabs the strip has no room for, in strip order. The list hangs from
 * a fixed point, the strip's bottom edge with its right edge on the button's, never from the
 * pointer, and never covers the strip. A row's name shows that tab; its X (or Delete) closes it.
 * When the shown tab has no room for its own X (bare), it is listed too, first and checked, so the
 * pointer can still close it; the button still counts the hidden tabs only.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { t } from "../../shared/strings/index.js";
import { isParkedFocus, lastModality } from "../look/kit/focus-modality.js";
import { hostDocument, hostWindow } from "../look/kit/host-window.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";
import { MoreButton } from "../look/kit/MoreButton.js";
import { panelName } from "../panels/registry.js";

export interface HiddenTab {
  id: string;
  title: string;
  /** the group's shown tab, listed because its own X has no room (first in the list) */
  current?: boolean;
}

/** What the strip tells the button, and what the button asks of the strip. */
export interface MoreSource {
  /** the listed tabs: the shown one first when it is bare, then the hidden ones in strip order
      (the same array until it changes) */
  get(): readonly HiddenTab[];
  subscribe(cb: () => void): () => void;
  /** shows the tab; `keyboard`: the keyboard goes to it */
  show(id: string, keyboard: boolean): void;
  close(id: string): void;
  /** the strip's bottom edge (client px): where the list hangs from */
  bottom(): number;
  /** keyboard focus to the group's shown tab */
  focusShown(): void;
}

/** "2 more tabs" */
export const moreWords = (n: number) => t("layout.more.count", { count: n });

/** The list's rows. With `choices` (fixed when the list opens: the shown tab was listed then)
    every row is a choice, the shown tab the checked one, until the list closes (even when the
    shown tab leaves it). */
export function moreItems(
  listed: readonly HiddenTab[],
  choices: boolean,
  src: Pick<MoreSource, "show" | "close">,
): MenuEntry[] {
  return listed.map((tab) => ({
    id: tab.id,
    label: panelName(tab.title),
    ...(choices ? { checked: !!tab.current } : {}),
    onSelect: () => src.show(tab.id, lastModality() === "keyboard"),
    remove: {
      label: t("layout.tab.close", { panel: tab.title }),
      onSelect: () => src.close(tab.id),
    },
  }));
}

/** The row the keyboard starts on: the first tab not shown already. */
export const firstToShow = (listed: readonly HiddenTab[]): number =>
  Math.max(
    0,
    listed.findIndex((t) => !t.current),
  );

export function TabMore({ src }: { src: MoreSource }) {
  const listed = useSyncExternalStore(src.subscribe, src.get);
  /** where the list hangs, and whether its rows are choices (fixed when it opens) */
  const [at, setAt] = useState<{ x: number; y: number; choices: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = useRef(false);
  open.current = at !== null;
  // A press on the button while the list is open closes it (the menu's press-outside); the click
  // that follows must not open it again. Registered before any menu opens, so it runs first.
  const pressedOpen = useRef(false);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      pressedOpen.current = open.current && !!button.current?.contains(e.target as Node);
    };
    // The flag lives for one press: cleared after its click (which comes in the same task as the
    // release), or when the press ends without one, so a later Enter is never swallowed.
    const up = () => {
      setTimeout(() => {
        pressedOpen.current = false;
      }, 0);
    };
    const win = hostWindow(button.current);
    win.addEventListener("pointerdown", down, true);
    win.addEventListener("pointerup", up, true);
    win.addEventListener("pointercancel", up, true);
    return () => {
      win.removeEventListener("pointerdown", down, true);
      win.removeEventListener("pointerup", up, true);
      win.removeEventListener("pointercancel", up, true);
    };
  }, []);
  // a window resize moves the strip: the list closes, as the tab menu does
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const win = hostWindow(button.current);
    win.addEventListener("resize", close);
    return () => win.removeEventListener("resize", close);
  }, [at]);
  // Nothing hidden any more (the last one closed or shown, the strip widened): the list closes,
  // and a keyboard that was in it goes to the shown tab (the strip does the same for one that
  // was on the button: tab-overflow.ts).
  const count = listed.filter((t) => !t.current).length;
  useLayoutEffect(() => {
    if (count > 0 || !open.current) return;
    setAt(null);
    if (lastModality() !== "keyboard") return;
    const doc = hostDocument(button.current);
    doc.defaultView?.requestAnimationFrame(() => {
      // nowhere, or only where the menu's focus fallback parked it (the button it would go back
      // to is hidden now): the shown tab is the better place
      const a = doc.activeElement;
      if (!a || a === doc.body || isParkedFocus(a)) src.focusShown();
    });
  }, [count, src]);

  const openList = () => {
    if (pressedOpen.current && lastModality() !== "keyboard") {
      pressedOpen.current = false;
      return;
    }
    const r = button.current?.getBoundingClientRect();
    if (!r || count === 0) return;
    setAt({ x: r.right, y: src.bottom(), choices: listed.some((t) => t.current) });
  };
  const items = moreItems(listed, at?.choices ?? false, src);
  const words = moreWords(count);
  return (
    <>
      <MoreButton
        ref={button}
        count={count}
        label={words}
        expanded={at !== null}
        onOpen={openList}
      />
      {at &&
        count > 0 &&
        createPortal(
          <Menu
            at={at}
            align="end"
            fixedSide
            label={t("layout.more.list")}
            items={items}
            start={firstToShow(listed)}
            onClose={() => setAt(null)}
          />,
          hostDocument(button.current).body,
        )}
    </>
  );
}

/** Mounts TabMore into `el`, the first paint at once (the strip measures the button's width);
    returns the unmount (on a microtask, as tab roots do). */
export function mountTabMore(el: HTMLElement, src: MoreSource): () => void {
  const root = createRoot(el);
  flushSync(() => root.render(<TabMore src={src} />));
  return () => queueMicrotask(() => root.unmount());
}
