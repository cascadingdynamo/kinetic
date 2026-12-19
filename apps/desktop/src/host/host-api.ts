import type { HostJob, HostReply, TaggedDiag } from "../worker/protocol.js";

/** The whole preload surface the host page gets (`window.hostApi`). Keep it this small. */
export interface HostApi {
  onJob(cb: (job: HostJob) => void): void;
  chunk(jobId: number, position: number, bytes: Uint8Array): Promise<boolean>;
  sample(jobId: number, position: number, length: number): Promise<Uint8Array | null>;
  reply(msg: HostReply): void;
  diagnostics(msg: TaggedDiag): void;
}
