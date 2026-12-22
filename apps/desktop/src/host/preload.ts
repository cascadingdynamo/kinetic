/** Sandboxed preload: exposes only `hostApi` (see host-api.ts). Bundled to dist/preload.cjs. */
import { contextBridge, ipcRenderer } from "electron";
import { DIAGNOSTICS_CHANNEL } from "../diagnostics/channel.js";
import {
  CHUNK_CHANNEL,
  JOB_CHANNEL,
  REPLY_CHANNEL,
  SAMPLE_CHANNEL,
  SOUND_CHANNEL,
} from "../worker/protocol.js";
import type { HostApi } from "./host-api.js";

const api: HostApi = {
  onJob(cb) {
    ipcRenderer.on(JOB_CHANNEL, (_e, job) => cb(job));
  },
  chunk(jobId, position, bytes) {
    return ipcRenderer.invoke(CHUNK_CHANNEL, jobId, position, bytes);
  },
  sample(jobId, position, length) {
    return ipcRenderer.invoke(SAMPLE_CHANNEL, jobId, position, length);
  },
  sound(jobId, asset, position, length) {
    return ipcRenderer.invoke(SOUND_CHANNEL, jobId, asset, position, length);
  },
  reply(msg) {
    ipcRenderer.send(REPLY_CHANNEL, msg);
  },
  diagnostics(msg) {
    ipcRenderer.send(DIAGNOSTICS_CHANNEL, msg);
  },
};
contextBridge.exposeInMainWorld("hostApi", api);
