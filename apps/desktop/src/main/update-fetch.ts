import { hash } from "node:crypto";
import { z } from "zod";
import { updateAsset } from "./update-candidate.js";
import {
  isUpdateCommit,
  PROOF_LIMITS,
  UPDATE_PROOFS,
  UPDATE_REPOSITORY,
  UPDATE_REPOSITORY_ID,
  versionRank,
} from "./update-package.js";

const api = `https://api.github.com/repos/${UPDATE_REPOSITORY}`;
// GitHub's signed release redirect identifies this repository by numeric ID.
const cdn = new RegExp(
  String.raw`^https://release-assets\.githubusercontent\.com/github-production-release-asset/${UPDATE_REPOSITORY_ID}/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\?[^#\s]+$`,
);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const unavailable = () => new Error("Update source unavailable");

export class UpdateRateLimit extends Error {
  constructor(readonly retryAt: number) {
    super("Update check rate limited");
  }
}

// https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
function checkLimit({ status, headers }: Response) {
  const retry = headers.get("retry-after");
  const exhausted = headers.get("x-ratelimit-remaining") === "0";
  if (status !== 403 && status !== 429 && retry === null && !exhausted) return;
  const reset = exhausted ? headers.get("x-ratelimit-reset") : null;
  const seconds = (value: string | null) =>
    value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value) * 1000)
      ? Number(value) * 1000
      : 0;
  const after = retry?.endsWith(" GMT") ? Date.parse(retry) || 0 : Date.now() + seconds(retry);
  throw new UpdateRateLimit(Math.max(after, seconds(reset)));
}

function redirect(location: string | null, file: string) {
  if (!location || !cdn.test(location)) throw unavailable();
  const dispositions = new URL(location).searchParams.getAll("rscd");
  if (dispositions.length !== 1 || dispositions[0] !== `attachment; filename=${file}`)
    throw unavailable();
  return location;
}

async function read(response: Response, limit: number, signal: AbortSignal) {
  const length = response.headers.get("content-length");
  const maximum = length === null ? limit : Number(length);
  if (
    !response.body ||
    (length !== null && !/^\d+$/.test(length)) ||
    maximum > limit ||
    maximum <= 0
  )
    throw unavailable();
  const bytes = Buffer.alloc(maximum);
  const reader = response.body.getReader();
  const stop = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  try {
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) {
        if (!size || (length !== null && size !== maximum)) throw unavailable();
        return bytes.subarray(0, size);
      }
      if (size + value.byteLength > maximum) throw unavailable();
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    signal.removeEventListener("abort", stop);
    reader.releaseLock();
  }
}

/** Only these public endpoints and proof files can be requested. */
export function updateSource(signal: AbortSignal) {
  async function get(url: string, limit: number, file?: string) {
    for (let hop = 0; ; hop++) {
      let response: Response | undefined;
      try {
        signal.throwIfAborted();
        response = await fetch(url, {
          signal,
          redirect: "manual",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          headers: {
            "User-Agent": "Kinetic",
            "Accept-Encoding": "identity",
            Accept: file ? "application/octet-stream" : "application/vnd.github+json",
          },
        });
        signal.throwIfAborted();
        checkLimit(response);
        if (file && hop === 0 && response.status === 302) {
          url = redirect(response.headers.get("location"), file);
          continue;
        }
        if (response.status !== 200) throw unavailable();
        return await read(response, limit, signal);
      } catch (error) {
        // Network errors can include the temporary signed address.
        if (error instanceof UpdateRateLimit) throw error;
        throw unavailable();
      } finally {
        void response?.body?.cancel().catch(() => {});
      }
    }
  }

  async function json(path: string, limit: number) {
    return JSON.parse(utf8.decode(await get(`${api}/${path}`, limit))) as unknown;
  }

  function checkTag(tag: string) {
    if (!tag.startsWith("v") || versionRank(tag.slice(1)) === undefined) throw unavailable();
  }

  return {
    latest: () => json("releases/latest", 256 * 1024),

    async resolve(tag: string) {
      checkTag(tag);
      const ref = z
        .object({
          ref: z.literal(`refs/tags/${tag}`),
          object: z.object({ type: z.literal("commit"), sha: z.string() }),
        })
        .safeParse(await json(`git/ref/tags/${tag}`, 4096)).data;
      if (!ref || !isUpdateCommit(ref.object.sha)) throw unavailable();
      return ref.object.sha;
    },

    async proof(metadata: unknown, tag: string, role: keyof typeof UPDATE_PROOFS) {
      checkTag(tag);
      async function file(kind: keyof typeof PROOF_LIMITS) {
        const name = UPDATE_PROOFS[role][kind];
        const asset = updateAsset(metadata, tag, name);
        if (!asset || asset.size > PROOF_LIMITS[kind]) throw unavailable();
        const bytes = await get(asset.browser_download_url, asset.size, name);
        if (bytes.length !== asset.size || `sha256:${hash("sha256", bytes)}` !== asset.digest)
          throw unavailable();
        return bytes;
      }
      return { manifest: await file("manifest"), bundle: await file("bundle") };
    },
  };
}
