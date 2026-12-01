/**
 * Placeholder panels: they reserve the Timeline and Inspector spots in the Edit layout, so the
 * default layout already looks like the finished app. Each says plainly when it arrives.
 */
import { EmptyState } from "../look/kit/EmptyState.js";

export const ARRIVES = "Arrives in milestone 3";

export function Placeholder({ id, body }: { id: string; body: string }) {
  return (
    <div className="k-panel" data-placeholder={id}>
      <EmptyState title={ARRIVES} body={body} />
    </div>
  );
}
