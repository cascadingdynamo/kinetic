import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bundleFromJSON } from "@sigstore/bundle";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error -- the release script is plain JavaScript without declarations.
import { releaseManifest } from "../../../../scripts/package/release-manifest.mjs";
import { SIGSTORE_TRUSTED_ROOT } from "../../src/main/sigstore-trusted-root.js";
import { updateCandidate } from "../../src/main/update-candidate.js";
import * as packages from "../../src/main/update-package.js";
import { verifyUpdateProof } from "../../src/main/update-proof.js";

// SLSA bundle from https://registry.npmjs.org/-/npm/v1/attestations/@sigstore%2fverify@4.1.5
const fixture = readFileSync(
  join(import.meta.dirname, "../fixtures/update-proof/verify-4.1.5.sigstore.json"),
);
const upstream = JSON.parse(fixture.toString());
// https://github.com/cascadingdynamo/kinetic/releases/tag/v0.54.0
const published = (name: string) =>
  readFileSync(join(import.meta.dirname, "../fixtures/update-proof", name));
const realManifest = published("Kinetic-release-0.54.0.json");
const realProof = published("Kinetic-release-0.54.0.sigstore.json");
const realRelease = {
  role: "primary",
  tag: "v0.54.0",
  commit: "9b3a55a60882a9a43186cf68cca86c87c116ae93",
} as const;
const bytes = (value: unknown) => Buffer.from(`${JSON.stringify(value)}\n`);
const release = { tag: "v1.2.3", commit: "a".repeat(40) };
const primary = { ...release, role: "primary" } as const;
const mac = { ...release, role: "mac" } as const;
const measurement = { bytes: 42, sha256: "b".repeat(64) };
const windows = {
  name: "Kinetic-1.2.3-windows-x64-setup.exe",
  platform: "win32",
  arch: "x64",
  ...measurement,
};
const linux = {
  name: "Kinetic-1.2.3-linux-x64.AppImage",
  platform: "linux",
  arch: "x64",
  ...measurement,
};
const deb = { ...linux, name: "kinetic_1.2.3_amd64.deb" };
const dmg = {
  name: "Kinetic-1.2.3-mac-arm64.dmg",
  platform: "darwin",
  arch: "arm64",
  ...measurement,
};
const observed = (job: string, ...packages: (typeof windows)[]) => ({ ...release, job, packages });
const manifest = releaseManifest(release, "primary", [
  observed("primary", windows, linux, deb),
  observed("windows", windows),
  observed("ubuntu-22.04", linux, deb),
  observed("ubuntu-24.04", linux, deb),
]);
const raw = bytes(manifest);

const repository = "https://github.com/cascadingdynamo/kinetic";
const upstreamRepository = "https://github.com/sigstore/sigstore-js";
const ref = "refs/heads/main";
const issuer = "https://token.actions.githubusercontent.com";
const primarySigner = `${repository}/.github/workflows/release.yml@${ref}`;
const macSigner = `${repository}/.github/workflows/release-mac.yml@${ref}`;

// Match actions/attest's statement, including a workflow commit different from the tested one.
function statement(data: Buffer, isMac = false) {
  const path = isMac ? ".github/workflows/release-mac.yml" : ".github/workflows/release.yml";
  return {
    _type: "https://in-toto.io/Statement/v1",
    predicateType: "https://slsa.dev/provenance/v1",
    subject: [
      {
        name: isMac ? "Kinetic-mac.json" : "Kinetic-release.json",
        digest: { sha256: hash("sha256", data) },
      },
    ],
    predicate: {
      buildDefinition: {
        buildType: "https://actions.github.io/buildtypes/workflow/v1",
        externalParameters: { workflow: { repository, ref, path } },
        internalParameters: {
          github: {
            event_name: isMac ? "workflow_dispatch" : "workflow_run",
            runner_environment: "github-hosted",
          },
        },
        resolvedDependencies: [
          { uri: `git+${repository}@${ref}`, digest: { gitCommit: "c".repeat(40) } },
        ],
      },
      runDetails: { builder: { id: isMac ? macSigner : primarySigner } },
    },
  };
}

function bundle(value: unknown, payloadType = "application/vnd.in-toto+json") {
  return bytes({
    ...upstream,
    dsseEnvelope: {
      ...upstream.dsseEnvelope,
      payloadType,
      payload: bytes(value).toString("base64"),
    },
  });
}

function policy(repo: string, event: string, repositoryId: string, ownerId: string) {
  const claim = (id: number, text: string) => ({
    oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, id] },
    value: Buffer.from(text),
  });
  return {
    oids: [
      claim(11, "github-hosted"),
      claim(12, repo),
      claim(14, ref),
      claim(15, repositoryId),
      claim(17, ownerId),
      claim(20, event),
    ],
  };
}

function verifyFixture() {
  const verifier = new Verifier(
    toTrustMaterial(TrustedRoot.fromJSON(JSON.parse(SIGSTORE_TRUSTED_ROOT))),
  );
  return verifier.verify(
    toSignedEntity(bundleFromJSON(upstream)),
    policy(upstreamRepository, "push", "495574555", "71096353"),
  );
}

// Only the library's verification result is doubled. No test trust root or signing key.
function verified(subjectAlternativeName = primarySigner, authority = issuer) {
  const { key } = verifyFixture();
  return vi.spyOn(Verifier.prototype, "verify").mockReturnValue({
    key,
    identity: { subjectAlternativeName, extensions: { issuer: authority } },
  });
}
afterEach(() => vi.restoreAllMocks());

function candidate(name: string) {
  const releases = `${repository}/releases`;
  return updateCandidate(
    { os: "windows", install: "installer", arch: "x64", version: "1.2.2" },
    {
      draft: false,
      prerelease: false,
      published_at: "2026-01-01T00:00:00Z",
      tag_name: release.tag,
      html_url: `${releases}/tag/${release.tag}`,
      assets: [
        {
          name,
          state: "uploaded",
          size: measurement.bytes,
          digest: `sha256:${measurement.sha256}`,
          browser_download_url: `${releases}/download/${release.tag}/${name}`,
        },
      ],
    },
  );
}

it("applies the version rule to both candidate selection and signed measurements", () => {
  verified();
  const rank = packages.versionRank;
  vi.spyOn(packages, "versionRank").mockImplementation((v) =>
    v === "1.2.3" ? undefined : rank(v),
  );
  expect(candidate(windows.name)).toEqual({ kind: "unavailable" });
  expect(verifyUpdateProof(primary, raw, bundle(statement(raw)))).toBeUndefined();
});

it("uses one installer name for candidate selection and signed measurements", () => {
  verified();
  const name = "Kinetic-next-setup.exe";
  vi.spyOn(packages.UPDATE_PACKAGES.windows, "name").mockReturnValue(name);
  const data = bytes({ ...manifest, packages: [{ ...windows, name }, linux, deb] });
  const checked = verifyUpdateProof(primary, data, bundle(statement(data)));
  expect(candidate(name)).toEqual({ kind: "unverified", tag: release.tag, name, ...measurement });
  expect(checked?.packages[0]).toEqual({ ...windows, name });
});

it("checks real offline Sigstore provenance without authorizing another repository", () => {
  expect(hash("sha256", SIGSTORE_TRUSTED_ROOT)).toBe(
    "6494e21ea73fa7ee769f85f57d5a3e6a08725eae1e38c755fc3517c9e6bc0b66",
  );
  expect(verifyFixture().identity).toMatchObject({
    subjectAlternativeName: `${upstreamRepository}/.github/workflows/release.yml@${ref}`,
    extensions: { issuer },
  });
  const verify = vi.spyOn(Verifier.prototype, "verify");
  expect(verifyUpdateProof(primary, raw, fixture)).toBeUndefined();
  expect(verify.mock.results[0]).toMatchObject({
    type: "throw",
    value: { code: "UNTRUSTED_SIGNER_ERROR" },
  });
  expect(verifyUpdateProof(primary, raw, bundle(statement(raw)))).toBeUndefined();
  expect(verify.mock.results[1]).toMatchObject({
    type: "throw",
    value: { code: "TLOG_BODY_ERROR" },
  });
});

it("accepts the proof of a published Kinetic release, for that release only", () => {
  const verify = vi.spyOn(Verifier.prototype, "verify");
  expect(verifyUpdateProof(realRelease, realManifest, realProof)).toEqual(
    JSON.parse(realManifest.toString()),
  );
  // one entry each in the transparency and certificate logs, and one signed time
  expect(verify.mock.contexts[0]).toMatchObject({
    options: { tlogThreshold: 1, ctlogThreshold: 1, timestampThreshold: 1 },
  });
  const other = { ...realRelease, commit: "a".repeat(40) };
  expect(verifyUpdateProof(other, realManifest, realProof)).toBeUndefined();
  expect(verifyUpdateProof(realRelease, bytes(manifest), realProof)).toBeUndefined();
});

it("requires the numbers of Kinetic's repository and its owner, not only their names", () => {
  for (const id of ["UPDATE_REPOSITORY_ID", "UPDATE_OWNER_ID"] as const) {
    const verify = vi.spyOn(Verifier.prototype, "verify");
    const changed = vi.spyOn(packages, id, "get").mockReturnValue("1" as never);
    expect(verifyUpdateProof(realRelease, realManifest, realProof)).toBeUndefined();
    expect(verify.mock.results[0]).toMatchObject({
      type: "throw",
      value: { code: "UNTRUSTED_SIGNER_ERROR" },
    });
    changed.mockRestore();
    verify.mockRestore();
  }
});

it("rejects a real proof without its log entry or signed time, or in an older format", () => {
  const changed = (change: (proof: typeof upstream) => void) => {
    const proof = JSON.parse(realProof.toString());
    change(proof);
    return verifyUpdateProof(realRelease, realManifest, bytes(proof));
  };
  expect(changed(() => {})).toBeDefined();
  expect(
    changed((p) => {
      p.verificationMaterial.tlogEntries = [];
    }),
  ).toBeUndefined();
  expect(
    changed((p) => {
      delete p.verificationMaterial.tlogEntries[0].inclusionPromise;
    }),
  ).toBeUndefined();
  expect(
    changed((p) => {
      p.mediaType = "application/vnd.dev.sigstore.bundle+json;version=0.2";
    }),
  ).toBeUndefined();
});

it("takes only a proof signed with a certificate", () => {
  const verify = verified();
  const { certificate: _, ...material } = upstream.verificationMaterial;
  const signed = JSON.parse(bundle(statement(raw)).toString());
  const proof = { ...signed, verificationMaterial: { ...material, publicKey: { hint: "key" } } };
  expect(verifyUpdateProof(primary, raw, bytes(proof))).toBeUndefined();
  expect(verify).not.toHaveBeenCalled();
});

it("accepts only the corresponding primary and Mac proofs for the resolved release", () => {
  const apple = releaseManifest(release, "mac", [observed("mac", dmg), observed("macos", dmg)]);
  const data = bytes(apple);
  const proof = bundle(statement(data, true));
  const verify = verified();
  expect(verifyUpdateProof(primary, raw, bundle(statement(raw)))).toEqual(manifest);
  expect(verify.mock.calls[0]?.[1]).toEqual(
    policy(repository, "workflow_run", "1478635567", "94256104"),
  );
  expect(verifyUpdateProof(mac, data, proof)).toBeUndefined();
  expect(verify.mock.calls[1]?.[1]).toEqual(
    policy(repository, "workflow_dispatch", "1478635567", "94256104"),
  );
  verify.mockRestore();
  verified(macSigner);
  expect(verifyUpdateProof(mac, data, proof)).toEqual(apple);
  expect(verifyUpdateProof(primary, data, proof)).toBeUndefined();
  expect(verifyUpdateProof(mac, raw, bundle(statement(raw, true)))).toBeUndefined();
});

it("requires the exact issuer and release workflow identity on main", () => {
  const proof = bundle(statement(raw));
  for (const [identity, authority] of [
    [primarySigner, `${issuer}.example`],
    [`prefix${primarySigner}`, issuer],
    [`${primarySigner}-other`, issuer],
    [primarySigner.replace("github.com", "githubXcom"), issuer],
    [primarySigner.replace("kinetic/", "other/"), issuer],
    [macSigner, issuer],
  ]) {
    const verify = verified(identity, authority);
    expect(verifyUpdateProof(primary, raw, proof)).toBeUndefined();
    verify.mockRestore();
  }
});

it("checks the signed statement, workflow and one exact subject covering the original bytes", () => {
  verified();
  const good = statement(raw);
  const subject = good.subject[0];
  const definition = good.predicate.buildDefinition;
  const workflow = definition.externalParameters.workflow;
  const withDefinition = (patch: object) => ({
    predicate: { ...good.predicate, buildDefinition: { ...definition, ...patch } },
  });
  const invalid = [
    { _type: "https://in-toto.io/Statement/v0.1" },
    { predicateType: "other" },
    { predicate: {} },
    { predicate: statement(raw, true).predicate },
    withDefinition({ buildType: "other" }),
    withDefinition({
      externalParameters: { workflow: { ...workflow, repository: `${repository}-other` } },
    }),
    withDefinition({ externalParameters: { workflow: { ...workflow, ref: "refs/heads/other" } } }),
    withDefinition({ externalParameters: { workflow: { ...workflow, extra: true } } }),
    ...[{ event_name: "push" }, { runner_environment: "self-hosted" }].map((patch) =>
      withDefinition({
        internalParameters: { github: { ...definition.internalParameters.github, ...patch } },
      }),
    ),
    { predicate: { ...good.predicate, runDetails: { builder: { id: macSigner } } } },
    { subject: [] },
    { subject: [subject, subject] },
    { subject: [{ ...subject, extra: true }] },
    { subject: [{ ...subject, name: "Kinetic-mac.json" }] },
    { subject: [{ ...subject, digest: { sha256: measurement.sha256 } }] },
    { subject: [{ ...subject, digest: { ...subject?.digest, sha512: "extra" } }] },
  ];
  for (const patch of invalid)
    expect(verifyUpdateProof(primary, raw, bundle({ ...good, ...patch }))).toBeUndefined();
  expect(verifyUpdateProof(primary, raw, bundle(good, "application/json"))).toBeUndefined();
  expect(verifyUpdateProof(primary, raw.subarray(0, -1), bundle(good))).toBeUndefined();
  expect(
    verifyUpdateProof({ ...primary, commit: "d".repeat(40) }, raw, bundle(good)),
  ).toBeUndefined();
  expect(verifyUpdateProof({ ...primary, tag: "v1.2.4" }, raw, bundle(good))).toBeUndefined();
});

it("rejects malformed release identities and package data even with a matching subject", () => {
  verified();
  for (const tag of ["v01.2.3", "v1.2.3-4", "v65536.2.3", "x1.2.3"]) {
    const packages = [windows, linux, deb].map((p) => ({
      ...p,
      name: p.name.replace("1.2.3", tag.slice(1)),
    }));
    const data = bytes({ ...manifest, tag, packages });
    expect(verifyUpdateProof({ ...primary, tag }, data, bundle(statement(data)))).toBeUndefined();
  }
  const invalid = [
    { extra: true },
    { commit: "0".repeat(40) },
    { commit: "invalid" },
    { packages: [] },
    { packages: [windows, linux] },
    { packages: [windows, linux, linux] },
    { packages: [windows, linux, deb, dmg] },
    ...[
      { name: "../setup.exe" },
      { name: "Kinetic-1.2.4-windows-x64-setup.exe" },
      { platform: "linux" },
      { arch: "arm64" },
      { bytes: 0 },
      { bytes: 0.5 },
      { bytes: Number.MAX_SAFE_INTEGER + 1 },
      { sha256: "a".repeat(63) },
      { sha256: "g".repeat(64) },
      { url: "https://example.org" },
    ].map((patch) => ({ packages: [{ ...windows, ...patch }, linux, deb] })),
  ];
  for (const patch of invalid) {
    const data = bytes({ ...manifest, ...patch });
    expect(
      verifyUpdateProof({ ...primary, ...patch }, data, bundle(statement(data))),
    ).toBeUndefined();
  }
});

it("rejects malformed input and bounds both files before signature verification", () => {
  const verify = verified();
  for (const proof of ["", "{", "{}", "null"]) {
    expect(verifyUpdateProof(primary, raw, Buffer.from(proof))).toBeUndefined();
  }
  const padded = (data: Buffer, size: number) =>
    Buffer.concat([data, Buffer.alloc(size - data.length, 32)]);
  const largest = padded(raw, 4096);
  const proof = bundle(statement(largest));
  expect(verifyUpdateProof(primary, padded(raw, 4097), proof)).toBeUndefined();
  expect(verifyUpdateProof(primary, largest, padded(proof, 65537))).toBeUndefined();
  expect(verify).not.toHaveBeenCalled();
  expect(verifyUpdateProof(primary, largest, padded(proof, 65536))).toEqual(manifest);
});
