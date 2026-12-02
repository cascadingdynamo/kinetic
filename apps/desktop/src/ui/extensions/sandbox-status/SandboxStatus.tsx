import type { KineticApi } from "../../extension-api/index.js";
import { ShieldAlertIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";

/** The words: tooltip and accessible label only (the badge itself is an icon). */
export const SANDBOX_OFF_LABEL = "Sandbox off. Install the .deb for full protection.";

/**
 * A warning badge while the sandbox is off; nothing (no room taken) while it is on. The state is
 * fixed for the session, so the badge never comes or goes while the app runs.
 */
export function SandboxStatus({ api }: { api: KineticApi }) {
  if (!api.app.sandboxDisabled) return null;
  return (
    <span data-status="sandbox">
      <BadgeGroup
        label={SANDBOX_OFF_LABEL}
        announce={false}
        onClick={() => void api.runCommand("help.sandboxGuide")}
        badges={[<Badge key="sandbox" name="sandbox" tone="warn" icon={<ShieldAlertIcon />} />]}
      />
    </span>
  );
}
