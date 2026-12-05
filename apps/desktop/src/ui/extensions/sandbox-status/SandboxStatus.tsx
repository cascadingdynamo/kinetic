import type { KineticApi } from "../../extension-api/index.js";
import { ShieldAlertIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";

/**
 * A warning badge while the sandbox is off; nothing (no room taken) while it is on. The state is
 * fixed for the session, so the badge never comes or goes while the app runs. Its words (the
 * tooltip and accessible label only) are the owner's key `sandbox-status.label`.
 */
export function SandboxStatus({ api }: { api: KineticApi }) {
  if (api.app.facts.sandbox !== "off") return null;
  return (
    <span data-status="sandbox">
      <BadgeGroup
        label={api.t("sandbox-status.label")}
        announce={false}
        onClick={() => void api.runCommand("help.sandboxGuide")}
        badges={[<Badge key="sandbox" name="sandbox" tone="warn" icon={<ShieldAlertIcon />} />]}
      />
    </span>
  );
}
