import { type Installed, updateCandidate, updateTarget } from "./update-candidate.js";
import { UpdateRateLimit, updateSource } from "./update-fetch.js";
import { UPDATE_PACKAGES, type UpdatePackage } from "./update-package.js";
import { verifyUpdateProof } from "./update-proof.js";

const CHECK_MS = 15_000;

type CheckResult =
  | { kind: "unsupported" | "current" | "unavailable" | "cancelled" | "busy" }
  | { kind: "rate-limited"; retryAt: number }
  | {
      kind: "verified";
      tag: string;
      commit: string;
      name: string;
      bytes: number;
      sha256: string;
      platform: string;
      arch: string;
    };

async function check(
  installed: Installed,
  target: UpdatePackage,
  signal: AbortSignal,
): Promise<CheckResult> {
  const expires = performance.now() + CHECK_MS;
  const source = updateSource(signal);
  const metadata = await source.latest();
  const candidate = updateCandidate(installed, metadata);
  if (candidate.kind !== "unverified") return candidate;

  const { tag } = candidate;
  const commit = await source.resolve(tag);
  async function verified(role: "primary" | "mac") {
    const { manifest, bundle } = await source.proof(metadata, tag, role);
    signal.throwIfAborted();
    const result = verifyUpdateProof({ tag, commit, role }, manifest, bundle);
    // The timeout callback cannot interrupt synchronous signature verification.
    return performance.now() < expires ? result : undefined;
  }
  let signed = await verified("primary");
  if (signed && target === UPDATE_PACKAGES.mac) signed = await verified("mac");
  const match = signed?.packages.find(
    (p) =>
      p.platform === target.platform &&
      p.arch === target.arch &&
      p.name === candidate.name &&
      p.bytes === candidate.bytes &&
      p.sha256 === candidate.sha256,
  );
  if (!match) return { kind: "unavailable" };
  return { kind: "verified", tag, commit, ...match };
}

/** One instance per editor. Every request is explicit, including after a retry time (epoch ms). */
export function createUpdateCheck(installation: Installed) {
  const installed = { ...installation };
  const target = updateTarget(installed)?.target;
  let busy = false;
  let retryAt = 0;
  let backoff = 60_000;

  return async (cancel?: AbortSignal): Promise<CheckResult> => {
    if (!target) return { kind: "unsupported" };
    if (cancel?.aborted) return { kind: "cancelled" };
    if (busy) return { kind: "busy" };
    if (Date.now() < retryAt) return { kind: "rate-limited", retryAt };

    busy = true;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), CHECK_MS);
    const signal = cancel ? AbortSignal.any([cancel, deadline.signal]) : deadline.signal;
    try {
      const result = await check(installed, target, signal);
      signal.throwIfAborted();
      backoff = 60_000;
      return result;
    } catch (error) {
      if (error instanceof UpdateRateLimit) {
        const now = Date.now();
        retryAt = error.retryAt > now ? error.retryAt : now + backoff;
        backoff = Math.min(2 * backoff, 3_600_000);
        return { kind: "rate-limited", retryAt };
      }
      return { kind: cancel?.aborted ? "cancelled" : "unavailable" };
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  };
}
