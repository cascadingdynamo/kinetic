/**
 * Notice: a visible one-line status in a tone ("Couldn't draw this frame", "Dropping frames").
 * Its words are `text`: a notice for "info" and "warn", and for "bad" an error's two halves,
 * `{ what, fix? }` (what went wrong, then what to do), shown as one line.
 * It is a live region: `role="status"`, or `role="alert"` when `urgent`. `live={false}` drops the
 * role for text that is announced elsewhere (one voice per fact). It is the only place besides
 * `Badge` that colours text with a status tone. `truncate` keeps it to one line with an ellipsis
 * (the words stay in `title`); with `cutTip` as well, a cut line shows its whole words as a kit
 * tooltip instead (the Settings dialog's footer). `className` is for placement only. Extra
 * `data-*` attributes (for tests) pass through.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

export type NoticeTone = "info" | "warn" | "bad";

/** An error's words: what went wrong, then what to do about it. */
export interface NoticeError {
  what: Text<"errorWhat">;
  fix?: Text<"errorFix"> | undefined;
}

export type NoticeProps =
  // a toast's words too: the Settings dialog's footer says in place what would be a toast
  (
    | { tone: "info" | "warn"; text: Text<"notice" | "toast"> }
    | { tone: "bad"; text: NoticeError }
  ) & {
    icon?: ReactNode;
    urgent?: boolean;
    live?: boolean;
    title?: Text<"tooltip">;
    truncate?: boolean;
    /** With `truncate`: a cut line shows its whole words as a tooltip. */
    cutTip?: boolean;
    className?: string;
    as?: "p" | "span" | "div";
  } & { [K in `data-${string}`]?: string | true };

export function Notice({
  tone,
  text,
  icon,
  urgent = false,
  live = true,
  title,
  truncate = false,
  cutTip = false,
  className,
  as: Tag = "p",
  ...data
}: NoticeProps) {
  const box = useRef<HTMLElement>(null);
  // the words of a cut line ("" while it fits), measured after each render and on resize
  const [cut, setCut] = useState("");
  const measure = useRef(() => {});
  measure.current = () => {
    const el = box.current?.querySelector<HTMLElement>(".k-notice-text");
    const now = el && el.scrollWidth > el.clientWidth ? (el.textContent ?? "") : "";
    setCut((was) => (was === now ? was : now));
  };
  const tipped = truncate && cutTip;
  useLayoutEffect(() => {
    if (tipped) measure.current();
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!tipped || !el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => measure.current());
    seen.observe(el);
    return () => seen.disconnect();
  }, [tipped]);
  const role = live ? (urgent ? "alert" : "status") : undefined;
  const cls = ["k-notice", `k-notice--${tone}`, truncate && "k-notice--truncate", className]
    .filter(Boolean)
    .join(" ");
  const notice = (
    <Tag ref={box as never} className={cls} role={role} title={title} {...data}>
      {icon && (
        <span className="k-notice-icon" aria-hidden="true">
          <IconSizeProvider size="sm">{icon}</IconSizeProvider>
        </span>
      )}
      <span className="k-notice-text">
        {typeof text === "string" ? (
          text
        ) : (
          <>
            {text.what}
            {text.fix !== undefined && <> {text.fix}</>}
          </>
        )}
      </span>
    </Tag>
  );
  return tipped ? (
    <Tooltip title={cut} describe={false} disabled={cut === ""}>
      {notice}
    </Tooltip>
  ) : (
    notice
  );
}
