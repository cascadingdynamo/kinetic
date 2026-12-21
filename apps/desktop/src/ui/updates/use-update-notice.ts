import { useEffect, useState } from "react";
import { create } from "zustand";
import type { UpdateNotice } from "../../shared/update-notice.js";

/** The verified newer release main knows, and its download. */
export function useUpdateNotice(): UpdateNotice | null {
  const [notice, setNotice] = useState<UpdateNotice | null>(null);
  useEffect(() => {
    const updates = window.kinetic?.updates;
    if (!updates) return;
    const off = updates.onNotice(setNotice);
    void updates.notice().then(setNotice, () => {});
    return off;
  }, []);
  return notice;
}

/** Whether the user saw the last failure in its row, for the badge, which is in another window. */
const useSeen = create(() => ({ failure: false }));

/** For the badge: this failure was seen in its row, so the badge needn't say it any more. */
export function useFailureSeen(notice: UpdateNotice | null): boolean {
  const failed = notice?.download?.kind === "failed";
  useEffect(() => {
    if (!failed) useSeen.setState({ failure: false });
  }, [failed]);
  return useSeen((s) => s.failure) && failed;
}

/** For the row, which shows the failure. */
export function useSeeFailure(notice: UpdateNotice | null): void {
  const failed = notice?.download?.kind === "failed";
  useEffect(() => {
    if (failed) useSeen.setState({ failure: true });
  }, [failed]);
}
