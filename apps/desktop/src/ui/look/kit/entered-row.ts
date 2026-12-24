/**
 * Which row of a list the pointer entered last (review r3 R-I3): a pointer's click on any other row
 * landed where a row moved under the resting pointer, so its owner ignores it (`missed`); a key's
 * click never is. No time window: a click right after an arrival, on the row the pointer came to,
 * is the user's. The browser soon says a resting pointer entered the row that slid under it, so a
 * control that takes its row away also looks at `detail`, which counts a double-click's clicks.
 */
import { useState } from "react";

function enteredRow() {
  let entered: string | null = null;
  return {
    /** The pointer entered this row; null: it left the list. */
    enter(row: string | null) {
      entered = row;
    },
    /** Whether click `e` is the pointer's, on a `row` it didn't enter. */
    missed: (e: { detail: number }, row: string) => e.detail > 0 && entered !== row,
  };
}

export const useEnteredRow = () => useState(enteredRow)[0];
