/**
 * Placeholder panels: they reserve the Timeline and Inspector spots in the Edit layout, so the
 * default layout already looks like the finished app. Each says plainly when it arrives (E14: the
 * title alone; the panel's name already says what will be there).
 */
import "./panel.css";
import { t } from "../../shared/strings/index.js";
import { EmptyState } from "../look/kit/EmptyState.js";

export function Placeholder({ id }: { id: string }) {
  return (
    <div className="k-panel" data-placeholder={id}>
      <EmptyState title={t("panel.placeholder.title")} />
    </div>
  );
}
