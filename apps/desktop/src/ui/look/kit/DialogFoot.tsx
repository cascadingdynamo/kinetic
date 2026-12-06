/**
 * DialogFoot: a dialog's footer row (the kit `Dialog`'s `footer`). The dialog's own feedback sits
 * at the left in a slot that is always there, one control tall, so a message coming or going never
 * moves the buttons; the actions sit at the right, the primary one last. Settings says a reset or
 * an import there; New Project says why a create failed.
 * `said` is what the slot holds now (nothing: an empty slot). `saidProps` puts the caller's own
 * hooks on the slot (a test's class or data attribute); never styling.
 */
import type { HTMLAttributes, ReactNode } from "react";

export interface DialogFootProps {
  said: ReactNode;
  saidProps?: HTMLAttributes<HTMLDivElement> & { [data: `data-${string}`]: string | undefined };
  /** The actions, primary last; none (a window's footer, closed by its X): no actions slot. */
  children?: ReactNode;
}

export function DialogFoot({ said, saidProps, children }: DialogFootProps) {
  const { className, ...rest } = saidProps ?? {};
  return (
    <div className="k-dialogfoot">
      <div className={className ? `k-dialogfoot-said ${className}` : "k-dialogfoot-said"} {...rest}>
        {said}
      </div>
      {children !== undefined && <div className="k-dialogfoot-actions">{children}</div>}
    </div>
  );
}
