/** The status bar's imports under way (`ui/shell/JobStatus.tsx`): one percent for all of them, one
    Cancel for all, and a slot that is there with nothing in it. */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { ShownJob } from "../../src/shared/imports.js";

let jobs: ShownJob[] = [];
vi.mock("../../src/ui/import-files.js", () => ({
  shownJobs: () => jobs,
  subscribeJobs: () => () => {},
}));
// the server renderer has no store to subscribe to
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));
const { IconButton } = await import("../../src/ui/look/kit/IconButton.js");
const { JobStatus } = await import("../../src/ui/shell/JobStatus.js");

const job = (id: number, done: number, total: number) => ({ id, done, total });
const html = () => renderToStaticMarkup(JobStatus());
function find(node: ReactNode, type: unknown): ReactElement<{ onClick(): void }> | undefined {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean);
  if (!isValidElement<{ children?: ReactNode; onClick(): void }>(node)) return undefined;
  return node.type === type ? node : find(node.props.children, type);
}
afterEach(() => vi.unstubAllGlobals());

it("keeps its slot with no import, and offers nothing to cancel", () => {
  jobs = [];
  expect(html()).toContain('class="k-job"');
  expect(html()).not.toContain("data-job");
  expect(html()).not.toContain("<button");
});

it("says how far all of them are together, also before a size is known", () => {
  jobs = [job(1, 0, 0)];
  expect(html()).toContain("Importing 0%");
  jobs = [job(1, 50, 100), job(2, 0, 300)];
  expect(html()).toContain("Importing 12%");
  expect(html()).toContain('aria-label="Cancel Import"');
});

it("cancels every one of them", () => {
  const cancel = vi.fn();
  vi.stubGlobal("window", { kinetic: { imports: { cancel } } });
  jobs = [job(3, 1, 2), job(5, 1, 2)];
  find(JobStatus(), IconButton)?.props.onClick();
  expect(cancel.mock.calls).toEqual([[3], [5]]);
});
