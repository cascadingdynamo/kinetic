/**
 * HeaderRow: the line over what a dialog lists, one control tall whatever it holds. Its label at
 * the left (New Project's "Start From") or a `lead` control there (Settings' App | Project), the
 * search, and at the right end the spot of a ⋯ menu (Settings' Reset and Export…), held empty
 * while there is no menu, so one coming later moves nothing. The search fills the row
 * (`searchWidth="fill"`, Settings) or has one width (`"fixed"`, beside a label); a fixed search
 * that is not shown (a short list) leaves its room empty. Beside a lead the search gives up its
 * room first, down to `--k-headrow-search-min-w`; then the lead narrows (a segmented control cuts
 * its titles, its tooltip saying them). `labelId` lets the list it heads be named by the label.
 * `bar`: it runs edge to edge across the dialog under its header, with a line under it (Settings,
 * whose body has no padding). `className` is for placement.
 */
import type { ReactNode } from "react";
import type { Text } from "./text.js";

export interface HeaderRowProps {
  label?: Text<"label">;
  /** The label's id, for `aria-labelledby` on what it heads. */
  labelId?: string;
  /** A control before the search, in the label's place (Settings' App | Project). */
  lead?: ReactNode;
  search?: ReactNode;
  searchWidth?: "fill" | "fixed";
  /** The ⋯ menu's button; its room is held when there is none. */
  more?: ReactNode;
  /** Edge to edge across the dialog, with a line under it. */
  bar?: boolean;
  className?: string;
}

export function HeaderRow({
  label,
  labelId,
  lead,
  search,
  searchWidth = "fill",
  more,
  bar = false,
  className,
}: HeaderRowProps) {
  const searchClass =
    searchWidth === "fixed" ? "k-headrow-search k-headrow-search--fixed" : "k-headrow-search";
  return (
    <div className={["k-headrow", bar && "k-headrow--bar", className].filter(Boolean).join(" ")}>
      {label !== undefined && (
        <span id={labelId} className="k-headrow-label">
          {label}
        </span>
      )}
      {lead !== undefined && <div className="k-headrow-lead">{lead}</div>}
      {search !== undefined ? (
        <div className={searchClass}>{search}</div>
      ) : (
        searchWidth === "fixed" && <div className={searchClass} aria-hidden="true" />
      )}
      {more !== undefined ? (
        <span className="k-headrow-more">{more}</span>
      ) : (
        <span className="k-headrow-more" aria-hidden="true" />
      )}
    </div>
  );
}
