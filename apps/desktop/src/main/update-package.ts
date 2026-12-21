export const UPDATE_REPOSITORY = "cascadingdynamo/kinetic";
/** GitHub's own numbers for that repository and its owner: a name can pass to someone else. */
export const UPDATE_REPOSITORY_ID = "1478635567";
export const UPDATE_OWNER_ID = "94256104";
export const UPDATE_PROOFS = {
  primary: { manifest: "Kinetic-release.json", bundle: "Kinetic-release.sigstore.json" },
  mac: { manifest: "Kinetic-mac.json", bundle: "Kinetic-mac.sigstore.json" },
} as const;
export const PROOF_LIMITS = { manifest: 4096, bundle: 65536 };

export function isUpdateCommit(value: unknown): value is string {
  return typeof value === "string" && /^(?!0{40})[0-9a-f]{40}$/.test(value);
}

// Every release includes a Windows installer. Its three version fields are each 16 bits.
export function versionRank(version: string): number | undefined {
  if (version.length > 17) return; // Bound the split at 65535.65535.65535.
  const parts = version.split(".");
  if (parts.length !== 3) return;
  let rank = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,4})$/.test(part) || Number(part) > 65535) return;
    rank = rank * 65536 + Number(part);
  }
  return rank;
}

// Match an installed copy to the exact package measured by the release workflow.
export const UPDATE_PACKAGES = {
  windows: {
    os: "windows",
    install: "installer",
    platform: "win32",
    arch: "x64",
    name: (v: string) => `Kinetic-${v}-windows-x64-setup.exe`,
  },
  appImage: {
    os: "linux",
    install: "appimage",
    platform: "linux",
    arch: "x64",
    name: (v: string) => `Kinetic-${v}-linux-x64.AppImage`,
  },
  deb: {
    os: "linux",
    install: "deb",
    platform: "linux",
    arch: "x64",
    name: (v: string) => `kinetic_${v}_amd64.deb`,
  },
  mac: {
    os: "mac",
    install: "installer",
    platform: "darwin",
    arch: "arm64",
    name: (v: string) => `Kinetic-${v}-mac-arm64.dmg`,
  },
} as const;

export type UpdatePackage = (typeof UPDATE_PACKAGES)[keyof typeof UPDATE_PACKAGES];
