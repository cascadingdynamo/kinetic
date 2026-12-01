/** IPC channel the host page, worker and UI page use to forward `{type:"log"|"crash", payload}` to main. */
export const DIAGNOSTICS_CHANNEL = "diagnostics:event";
/** The UI page forwards the preview worker's events here; main labels them all proc "worker". */
export const DIAGNOSTICS_WORKER_CHANNEL = "diagnostics:worker-event";
