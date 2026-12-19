import { hash } from "node:crypto";
import { BUNDLE_V03_MEDIA_TYPE, bundleFromJSON, isBundleWithDsseEnvelope } from "@sigstore/bundle";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import { z } from "zod";
import { SIGSTORE_TRUSTED_ROOT } from "./sigstore-trusted-root.js";

type Release = { role: "primary" | "mac"; tag: string; commit: string };

const repository = "https://github.com/cascadingdynamo/kinetic";
const ref = "refs/heads/main";
const runner = "github-hosted";
const verifier = new Verifier(
  toTrustMaterial(TrustedRoot.fromJSON(JSON.parse(SIGSTORE_TRUSTED_ROOT) as unknown)),
);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const json = (bytes: Uint8Array) => JSON.parse(utf8.decode(bytes)) as unknown;

// Fulcio certificate extensions bind the source independently of the workflow's own claims.
// https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md
function extension(id: number, value: string) {
  return { oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, id] }, value: Buffer.from(value) };
}

function measurement(name: string, platform: string, arch: string) {
  return z.strictObject({
    name: z.literal(name),
    platform: z.literal(platform),
    arch: z.literal(arch),
    bytes: z.int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  });
}

// Match the complete output of scripts/package/release-manifest.mjs for this role.
function readManifest(data: Buffer, { role, tag, commit }: Release) {
  if (typeof tag !== "string" || tag.length > 18 || typeof commit !== "string") return;
  const version = tag.slice(1);
  const parts = version.split(".");
  if (
    !tag.startsWith("v") ||
    parts.length !== 3 ||
    !parts.every((n) => /^(0|[1-9]\d{0,4})$/.test(n) && Number(n) <= 65535) ||
    !/^(?!0{40})[0-9a-f]{40}$/.test(commit)
  )
    return;
  const packages =
    role === "mac"
      ? z.tuple([measurement(`Kinetic-${version}-mac-arm64.dmg`, "darwin", "arm64")])
      : z.tuple([
          measurement(`Kinetic-${version}-windows-x64-setup.exe`, "win32", "x64"),
          measurement(`Kinetic-${version}-linux-x64.AppImage`, "linux", "x64"),
          measurement(`kinetic_${version}_amd64.deb`, "linux", "x64"),
        ]);
  return z
    .strictObject({ tag: z.literal(tag), commit: z.literal(commit), packages })
    .parse(json(data));
}

/** Authenticate one manifest offline. The caller supplies the resolved release tag's commit. */
export function verifyUpdateProof(expected: Release, manifest: Uint8Array, proof: Uint8Array) {
  try {
    if (manifest.byteLength > 4096 || proof.byteLength > 65536) return;
    const { role } = expected;
    if (role !== "primary" && role !== "mac") return;
    const mac = role === "mac";
    const event = mac ? "workflow_dispatch" : "workflow_run";
    const path = mac ? ".github/workflows/release-mac.yml" : ".github/workflows/release.yml";
    const signer = `${repository}/${path}@${ref}`;
    const name = mac ? "Kinetic-mac.json" : "Kinetic-release.json";
    const bundle = bundleFromJSON(json(proof));
    if (
      bundle.mediaType !== BUNDLE_V03_MEDIA_TYPE ||
      !isBundleWithDsseEnvelope(bundle) ||
      bundle.verificationMaterial.content.$case !== "certificate"
    )
      return;
    const { payload, payloadType } = bundle.content.dsseEnvelope;
    if (payloadType !== "application/vnd.in-toto+json") return;
    const { identity } = verifier.verify(toSignedEntity(bundle), {
      oids: [
        extension(11, runner),
        extension(12, repository),
        extension(14, ref),
        extension(20, event),
      ],
    });
    if (
      identity?.extensions?.issuer !== "https://token.actions.githubusercontent.com" ||
      identity.subjectAlternativeName !== signer
    )
      return;

    const data = Buffer.from(manifest);
    // workflow_run's resolvedDependencies can describe a later commit on main.
    const digest = z.strictObject({ sha256: z.literal(hash("sha256", data)) });
    const workflow = z.strictObject({
      repository: z.literal(repository),
      ref: z.literal(ref),
      path: z.literal(path),
    });
    const github = z.object({
      event_name: z.literal(event),
      runner_environment: z.literal(runner),
    });
    const buildDefinition = z.object({
      buildType: z.literal("https://actions.github.io/buildtypes/workflow/v1"),
      externalParameters: z.object({ workflow }),
      internalParameters: z.object({ github }),
    });
    const runDetails = z.object({ builder: z.object({ id: z.literal(signer) }) });
    z.object({
      _type: z.literal("https://in-toto.io/Statement/v1"),
      predicateType: z.literal("https://slsa.dev/provenance/v1"),
      subject: z.tuple([z.strictObject({ name: z.literal(name), digest })]),
      predicate: z.object({ buildDefinition, runDetails }),
    }).parse(json(payload));
    return readManifest(data, expected);
  } catch {
    return undefined;
  }
}
