import { useEffect, useState } from "react";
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
