import { z } from "zod";
import type { MachineFacts } from "../shared/machine-facts.js";

type Installed = Pick<MachineFacts, "os" | "install"> & { arch: string; version: string };

const RELEASES = "https://github.com/cascadingdynamo/kinetic/releases";
const release = z.object({
  draft: z.literal(false),
  prerelease: z.literal(false),
  published_at: z.iso.datetime(),
  tag_name: z.string().startsWith("v"),
  html_url: z.string(),
  assets: z.array(z.looseObject({ name: z.string() })),
});
const uploaded = z.object({
  state: z.literal("uploaded"),
  browser_download_url: z.string(),
  size: z.int().positive(),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});

// Every release includes a Windows installer. Its three version fields are each 16 bits.
function versionRank(version: string): number | undefined {
  const parts = version.split(".");
  if (parts.length !== 3) return;
  let rank = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,4})$/.test(part) || Number(part) > 65535) return;
    rank = rank * 65536 + Number(part);
  }
  return rank;
}

function packagePattern({ os, install, arch }: Installed) {
  if (os === "mac" && install === "installer" && arch === "arm64")
    return "Kinetic-<v>-mac-arm64.dmg";
  if (arch !== "x64") return;
  if (os === "windows" && install === "installer") return "Kinetic-<v>-windows-x64-setup.exe";
  if (os === "linux" && install === "appimage") return "Kinetic-<v>-linux-x64.AppImage";
  if (os === "linux" && install === "deb") return "kinetic_<v>_amd64.deb";
}

/** Select one candidate for verification. Release metadata alone proves neither the commit
    behind the tag nor which package passed the release checks. */
export function updateCandidate(
  installed: Installed,
  metadata: unknown,
):
  | { kind: "unsupported" | "unavailable" | "current" }
  | { kind: "unverified"; tag: string; name: string; bytes: number; sha256: string } {
  const current = versionRank(installed.version);
  const pattern = packagePattern(installed);
  if (current === undefined || !pattern) return { kind: "unsupported" };

  const data = release.safeParse(metadata).data;
  if (!data || data.html_url !== `${RELEASES}/tag/${data.tag_name}`) return { kind: "unavailable" };
  const tag = data.tag_name;
  const version = tag.slice(1);
  const next = versionRank(version);
  if (next === undefined) return { kind: "unavailable" };

  const name = pattern.replace("<v>", version);
  const matches = data.assets.filter((a) => a.name === name);
  const asset = matches.length === 1 && uploaded.safeParse(matches[0]).data;
  if (!asset || asset.browser_download_url !== `${RELEASES}/download/${tag}/${name}`)
    return { kind: "unavailable" };
  if (next <= current) return { kind: "current" };
  return {
    kind: "unverified",
    tag,
    name,
    bytes: asset.size,
    sha256: asset.digest.slice("sha256:".length),
  };
}
