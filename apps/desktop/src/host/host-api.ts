import type { DiagMessage, HostJob, HostReply } from "../worker/protocol.js";

/** The whole preload surface the host page gets (`window.hostApi`). Keep it this small. */
export interface HostApi {
  onJob(cb: (job: HostJob) => void): void;
  reply(msg: HostReply): void;
  diagnostics(msg: DiagMessage): void;
}
