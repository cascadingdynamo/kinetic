/**
 * The update badge and the row in Settings, by state (#27): what each says and what its button
 * does. The download itself is update-download.test.ts.
 */
import { createElement as h, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UpdateNotice } from "../../src/shared/update-notice.js";

let notice: UpdateNotice | null = null;
vi.mock("../../src/ui/updates/use-update-notice.js", () => ({ useUpdateNotice: () => notice }));

const { UpdateRow } = await import("../../src/ui/updates/UpdateRow.js");
const { registerUpdateStatus } = await import("../../src/ui/updates/update-status.js");
const { Button } = await import("../../src/ui/look/kit/Button.js");
const { IconButton } = await import("../../src/ui/look/kit/IconButton.js");

const updates = {
  open: vi.fn(async () => ({ kind: "verified" })),
  download: vi.fn(async () => undefined),
  cancelDownload: vi.fn(async () => {}),
  showDownload: vi.fn(async () => {}),
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { kinetic: { updates } });
});
afterEach(() => vi.unstubAllGlobals());

type Click = (e: { detail: number }) => void;
function buttons(node: ReactNode): { words: string; click: Click }[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode; label?: string; onClick?: Click }>(node)) return [];
  const { children, label, onClick } = node.props;
  if ((node.type === Button || node.type === IconButton) && onClick)
    return [{ words: String(label ?? children), click: onClick }];
  return buttons(children);
}
const at = (download?: UpdateNotice["download"]): UpdateNotice => ({
  version: "0.60.0",
  bytes: 112_400_000,
  ...(download ? { download } : {}),
});

const { component: Status } = (() => {
  let item: { component: () => ReactNode } | undefined;
  registerUpdateStatus({
    registerStatusItem: (i: typeof item) => {
      item = i;
      return () => {};
    },
  } as never);
  if (!item) throw new Error("nothing registered");
  return item;
})();

it.each([
  [undefined, "Download", "112 MB", "Verified release 0.60.0 is available", "download"],
  [
    { kind: "running", percent: 42 },
    "Cancel",
    "42% of 112 MB",
    "Downloading release 0.60.0, 42%",
    "cancelDownload",
  ],
  [
    { kind: "failed", problem: "connection" },
    "Try Again",
    "Couldn&#x27;t download the release. Check the connection.",
    "Release 0.60.0 wasn&#x27;t downloaded",
    "download",
  ],
  [
    { kind: "failed", problem: "altered" },
    "Try Again",
    "The file didn&#x27;t match the release, so it was deleted.",
    "Release 0.60.0 wasn&#x27;t downloaded",
    "download",
  ],
  [
    { kind: "failed", problem: "space" },
    "Try Again",
    "The disk is full. Free 112 MB.",
    "Release 0.60.0 wasn&#x27;t downloaded",
    "download",
  ],
  [
    { kind: "failed", problem: "folder" },
    "Try Again",
    "Couldn&#x27;t save in the downloads folder. Check its permissions.",
    "Release 0.60.0 wasn&#x27;t downloaded",
    "download",
  ],
  [
    { kind: "done" },
    "Show in Folder",
    "Downloaded and verified",
    "Release 0.60.0 downloaded and verified",
    "showDownload",
  ],
] as const)("%o: one next step, in words", (download, button, says, badge, does) => {
  notice = at(download);
  const row = renderToStaticMarkup(h(UpdateRow));
  expect(row).toContain("Kinetic 0.60.0");
  expect(row).toContain(says);
  expect(renderToStaticMarkup(h(Status))).toContain(`aria-label="${badge}"`);
  const [step, notes, ...more] = buttons(UpdateRow());
  expect([step?.words, notes?.words, more]).toEqual([button, "Open Release Notes", []]);
  step?.click({ detail: 1 });
  expect(updates[does]).toHaveBeenCalledOnce();
  // the second half of a double click never takes the step that came after it
  step?.click({ detail: 2 });
  expect(updates[does]).toHaveBeenCalledOnce();
});

it("the percentages are never announced", () => {
  notice = at({ kind: "running", percent: 42 });
  for (const part of [UpdateRow, Status]) {
    const live = /role="status"[^>]*>([^<]*)</.exec(renderToStaticMarkup(h(part)))?.[1];
    expect(live).toBe("Downloading release 0.60.0");
  }
});

it("without a newer release there is no row", () => {
  notice = null;
  expect(renderToStaticMarkup(h(UpdateRow))).toBe("");
});
