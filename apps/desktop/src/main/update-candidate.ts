import { z } from "zod";
import type { MachineFacts } from "../shared/machine-facts.js";
import { UPDATE_PACKAGES, UPDATE_REPOSITORY, versionRank } from "./update-package.js";

export type Installed = Pick<MachineFacts, "os" | "install"> & { arch: string; version: string };

const RELEASES = `https://github.com/${UPDATE_REPOSITORY}/releases`;
const release = z.object({
  draft: z.literal(false),
  prerelease: z.literal(false),
  published_at: z.iso.datetime(),
  tag_name: z.string().startsWith("v"),
  html_url: z.string(),
});
const files = z.object({ assets: z.array(z.unknown()) });
const named = z.object({ name: z.string() });
const uploaded = z.object({
  state: z.literal("uploaded"),
  browser_download_url: z.string(),
  size: z.int().positive(),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});

export function updateTarget(installed: Installed) {
  const current = versionRank(installed.version);
  const target = Object.values(UPDATE_PACKAGES).find(
    (p) => p.os === installed.os && p.install === installed.install && p.arch === installed.arch,
  );
  if (current !== undefined && target) return { current, target };
}

/** The address of a file on a release, made here and never taken from GitHub's answer. */
export const updateFileUrl = (tag: string, name: string) => `${RELEASES}/download/${tag}/${name}`;

/** The page of a release, made the same way: all the update badge ever opens. */
export const updateReleaseUrl = (tag: string) => `${RELEASES}/tag/${tag}`;

export function updateAsset(metadata: unknown, tag: string, name: string) {
  let match: unknown;
  for (const file of files.safeParse(metadata).data?.assets ?? []) {
    const entry = named.safeParse(file).data;
    if (!entry) return;
    if (entry.name !== name) continue;
    if (match) return;
    match = file;
  }
  const asset = uploaded.safeParse(match).data;
  if (asset && asset.browser_download_url === updateFileUrl(tag, name)) return asset;
}

/** Select one candidate for verification. Release metadata alone proves neither the commit
    behind the tag nor which package passed the release checks. */
export function updateCandidate(
  installed: Installed,
  metadata: unknown,
):
  | { kind: "unsupported" | "unavailable" | "current" }
  | { kind: "unverified"; tag: string; name: string; bytes: number; sha256: string } {
  const match = updateTarget(installed);
  if (!match) return { kind: "unsupported" };
  const { target, current } = match;

  const data = release.safeParse(metadata).data;
  if (!data || data.html_url !== `${RELEASES}/tag/${data.tag_name}`) return { kind: "unavailable" };
  const tag = data.tag_name;
  const version = tag.slice(1);
  const next = versionRank(version);
  if (next === undefined) return { kind: "unavailable" };

  const name = target.name(version);
  const asset = updateAsset(metadata, tag, name);
  if (!asset) return { kind: "unavailable" };
  if (next <= current) return { kind: "current" };
  return {
    kind: "unverified",
    tag,
    name,
    bytes: asset.size,
    sha256: asset.digest.slice("sha256:".length),
  };
}
