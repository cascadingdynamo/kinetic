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
import { type ReactNode, useRef } from "react";
import { t } from "../../../shared/strings/index.js";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import { type NoText, shownTip, type Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

/** No element to measure (a notice without `cutTip`). */
const NO_ELEMENT = { current: null };

export type NoticeTone = "info" | "warn" | "bad";

/** An error's words: what went wrong, then what to do about it. */
export interface NoticeError {
  what: Text<"errorWhat">;
  fix?: Text<"errorFix"> | undefined;
}

export type NoticeProps =
  // a toast's words too: the Settings dialog's footer says in place what would be a toast
  (
    | { tone: "info" | "warn"; text: Text<"notice" | "toast"> | NoText }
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
  const textEl = useRef<HTMLSpanElement>(null);
  const tipped = truncate && cutTip;
  // a cut line's whole words become its tooltip (measured on text, resize and font loads)
  const cut = useIsCut(tipped ? textEl : NO_ELEMENT, [text]);
  const words = cut ? (textEl.current?.textContent ?? "") : "";
  const role = live ? (urgent ? "alert" : "status") : undefined;
  const cls = ["k-notice", `k-notice--${tone}`, truncate && "k-notice--truncate", className]
    .filter(Boolean)
    .join(" ");
  const notice = (
    <Tag className={cls} role={role} title={title} {...data}>
      {icon && (
        <span className="k-notice-icon" aria-hidden="true">
          <IconSizeProvider size="sm">{icon}</IconSizeProvider>
        </span>
      )}
      <span ref={textEl} className="k-notice-text">
        {typeof text === "string"
          ? text
          : text.fix === undefined
            ? text.what
            : // one message, so a language can join the two sentences its own way
              t("app.error.toast", { what: text.what, fix: text.fix })}
      </span>
    </Tag>
  );
  return tipped ? (
    <Tooltip title={shownTip(words)} describe={false} disabled={words === ""}>
      {notice}
    </Tooltip>
  ) : (
    notice
  );
}
