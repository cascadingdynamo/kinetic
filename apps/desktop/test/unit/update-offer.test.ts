import { hash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createUpdateCheck } from "../../src/main/update-offer.js";
import * as proof from "../../src/main/update-proof.js";

const installed = { os: "windows", install: "installer", arch: "x64", version: "0.9.9" } as const;
const mac = { ...installed, os: "mac", arch: "arm64" } as const;
const tag = "v0.10.0";
const commit = "a".repeat(40);
const repository = "cascadingdynamo/kinetic";
const api = `https://api.github.com/repos/${repository}`;
const latest = `${api}/releases/latest`;
const reference = `${api}/git/ref/tags/${tag}`;
const releases = `https://github.com/${repository}/releases`;
const url = (name: string) => `${releases}/download/${tag}/${name}`;
const windows = "Kinetic-0.10.0-windows-x64-setup.exe";
const dmg = "Kinetic-0.10.0-mac-arm64.dmg";
const primary = ["Kinetic-release.json", "Kinetic-release.sigstore.json"];
const apple = ["Kinetic-mac.json", "Kinetic-mac.sigstore.json"];

function asset(name: string) {
  return {
    name,
    state: "uploaded",
    browser_download_url: url(name),
    size: name.length,
    digest: `sha256:${hash("sha256", name)}`,
  };
}
const release = {
  tag_name: tag,
  target_commitish: "main",
  html_url: `${releases}/tag/${tag}`,
  draft: false,
  prerelease: false,
  published_at: "2026-01-01T00:00:00Z",
  assets: [windows, dmg, ...primary, ...apple].map(asset),
};
const ref = { ref: `refs/tags/${tag}`, object: { type: "commit", sha: commit } };

const measured = (name: string) => ({ name, bytes: name.length, sha256: hash("sha256", name) });
const win = { ...measured(windows), platform: "win32", arch: "x64" } as const;
const linux = {
  ...measured("Kinetic-0.10.0-linux-x64.AppImage"),
  platform: "linux",
  arch: "x64",
} as const;
const deb = { ...linux, ...measured("kinetic_0.10.0_amd64.deb") };
const darwin = { ...measured(dmg), platform: "darwin", arch: "arm64" } as const;

function verified() {
  return vi.spyOn(proof, "verifyUpdateProof").mockImplementation(({ role }) => ({
    tag,
    commit,
    packages: role === "mac" ? [darwin] : [win, linux, deb],
  }));
}

function github(metadata: unknown = release, resolved: unknown = ref) {
  const request = vi.fn(async (address: string) => {
    if (address === latest) return Response.json(metadata);
    if (address === reference) return Response.json(resolved);
    const file = [...primary, ...apple].find((name) => url(name) === address);
    return file ? new Response(file) : new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("makes no requests for a development build, unsupported install or cancelled check", async () => {
  const request = github();
  for (const change of [{ install: "dev" }, { version: "1.2.3-beta" }, { arch: "ia32" }] as const)
    expect(await createUpdateCheck({ ...installed, ...change })()).toEqual({ kind: "unsupported" });
  expect(await createUpdateCheck(installed)(AbortSignal.abort())).toEqual({ kind: "cancelled" });
  expect(request).not.toHaveBeenCalled();
});

it("distinguishes a current release from an inconclusive check", async () => {
  const request = github();
  expect(await createUpdateCheck({ ...installed, version: "0.10.0" })()).toEqual({
    kind: "current",
  });
  expect(request.mock.calls).toHaveLength(1);
  const check = createUpdateCheck(installed);
  for (const change of [
    { draft: true },
    { prerelease: true },
    { assets: [] },
    { tag_name: "v../" },
  ]) {
    const bad = github({ ...release, ...change });
    expect(await check()).toEqual({ kind: "unavailable" });
    expect(bad.mock.calls).toHaveLength(1);
  }
  github().mockRejectedValue(new Error("Private request details"));
  expect(await check()).toEqual({ kind: "unavailable" });
});

it("reads only the fixed endpoints and the selected proof files in order", async () => {
  const verify = vi.spyOn(proof, "verifyUpdateProof");
  const request = github();
  expect(await createUpdateCheck(installed)()).toEqual({ kind: "unavailable" });
  expect(request.mock.calls.map(([address]) => address)).toEqual([
    latest,
    reference,
    ...primary.map(url),
  ]);
  expect(verify).toHaveBeenCalledWith(
    { role: "primary", tag, commit },
    Buffer.from("Kinetic-release.json"),
    Buffer.from("Kinetic-release.sigstore.json"),
  );
});

it("offers the exact signed package for each install without fetching an installer", async () => {
  const verify = verified();
  for (const [system, expected] of [
    [installed, win],
    [{ ...installed, os: "linux", install: "appimage" }, linux],
    [{ ...installed, os: "linux", install: "deb" }, deb],
    [mac, darwin],
  ] as const) {
    verify.mockClear();
    const request = github({
      ...release,
      assets: [asset(expected.name), ...[...primary, ...apple].map(asset)],
    });
    expect(await createUpdateCheck(system)()).toEqual({
      kind: "verified",
      tag,
      commit,
      ...expected,
      url: url(expected.name),
    });
    const files = system === mac ? [...primary, ...apple] : primary;
    expect(request.mock.calls.map(([address]) => address)).toEqual([
      latest,
      reference,
      ...files.map(url),
    ]);
    expect(verify.mock.calls.map(([identity]) => identity)).toEqual(
      (system === mac ? ["primary", "mac"] : ["primary"]).map((role) => ({ role, tag, commit })),
    );
  }
});

it("offers nothing when the signed package has another name", async () => {
  github();
  const verify = verified();
  const packages = [{ ...win, name: "Kinetic-0.10.0-other.exe" }, linux, deb];
  verify.mockReturnValue({ tag, commit, packages } as ReturnType<typeof proof.verifyUpdateProof>);
  expect(await createUpdateCheck(installed)()).toEqual({ kind: "unavailable" });
});

it("requires a direct commit for the exact release tag", async () => {
  const check = createUpdateCheck(installed);
  for (const bad of [
    { ref: "refs/tags/v0.10.1" },
    { object: { type: "tag", sha: commit } },
    { object: { type: "commit", sha: "0".repeat(40) } },
    { object: { type: "commit", sha: commit.slice(1) } },
  ]) {
    const request = github(release, { ...ref, ...bad });
    expect(await check()).toEqual({ kind: "unavailable" });
    expect(request.mock.calls).toHaveLength(2);
  }
});

it("requires unique, complete proof files whose bytes agree with the release", async () => {
  const verify = verified();
  const check = createUpdateCheck(mac);
  for (const name of [...primary, ...apple]) {
    const others = release.assets.filter((file) => file.name !== name);
    const file = asset(name);
    for (const problem of [
      [],
      [file, file],
      [{ ...file, state: "open" }],
      [{ ...file, size: file.size + 1 }],
      [{ ...file, digest: asset("other").digest }],
      [{ ...file, browser_download_url: url(dmg) }],
    ]) {
      github({ ...release, assets: [...others, ...problem] });
      expect(await check()).toEqual({ kind: "unavailable" });
    }
  }
  const requests = github();
  verify.mockReturnValueOnce(undefined);
  expect(await check()).toEqual({ kind: "unavailable" });
  expect(requests.mock.calls.map(([address]) => address)).toEqual([
    latest,
    reference,
    ...primary.map(url),
  ]);
});

it("refuses a selected package with a changed digest or length in either manifest", async () => {
  verified();
  for (const expected of [win, darwin]) {
    const others = release.assets.filter((file) => file.name !== expected.name);
    for (const change of [{ size: expected.bytes + 1 }, { digest: asset("replaced").digest }]) {
      github({ ...release, assets: [...others, { ...asset(expected.name), ...change }] });
      expect(await createUpdateCheck(expected === win ? installed : mac)()).toEqual({
        kind: "unavailable",
      });
    }
  }
});

it("serializes one check, cancels a stalled read and never returns a late offer", async () => {
  const request = github();
  const cancelled = vi.fn();
  const stream = new ReadableStream({ cancel: cancelled });
  request.mockResolvedValueOnce(new Response(stream));
  const check = createUpdateCheck(installed);
  const caller = new AbortController();
  const first = check(caller.signal);
  await vi.waitFor(() => expect(stream.locked).toBe(true));
  expect(await check()).toEqual({ kind: "busy" });
  expect(request).toHaveBeenCalledTimes(1);
  caller.abort("private reason");
  expect(await first).toEqual({ kind: "cancelled" });
  expect(cancelled).toHaveBeenCalledOnce();
  verified();
  expect((await check()).kind).toBe("verified");
});

it("applies one deadline across requests, including a stalled proof body", async () => {
  vi.useFakeTimers();
  const request = github();
  const cancelled = vi.fn();
  const stream = new ReadableStream({ cancel: cancelled });
  request
    .mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10000));
      return Response.json(release);
    })
    .mockResolvedValueOnce(Response.json(ref))
    .mockResolvedValueOnce(new Response(stream));
  const result = createUpdateCheck(installed)();
  await vi.advanceTimersByTimeAsync(10000);
  expect(stream.locked).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toEqual({ kind: "unavailable" });
  expect(cancelled).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledTimes(3);
});

it("drops a verification that outlasts the deadline before the timer can run", async () => {
  const elapsed = vi.spyOn(performance, "now").mockReturnValue(0);
  const request = github();
  verified().mockImplementation(() => {
    elapsed.mockReturnValue(15001);
    return { tag, commit, packages: [win, linux, deb] };
  });
  for (const build of [installed, mac]) {
    elapsed.mockReturnValue(0);
    request.mockClear();
    expect(await createUpdateCheck(build)()).toEqual({ kind: "unavailable" });
    expect(request).toHaveBeenCalledTimes(4);
  }
});

it("observes retry and reset times across explicit checks with no automatic retry", async () => {
  vi.useFakeTimers();
  const now = Date.UTC(2026, 10, 1);
  vi.setSystemTime(now);
  const request = github();
  const check = createUpdateCheck(installed);
  request.mockResolvedValueOnce(
    new Response(null, {
      status: 403,
      headers: {
        "Retry-After": "120",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(now / 1000 + 300),
      },
    }),
  );
  const limited = { kind: "rate-limited", retryAt: now + 300000 };
  expect(await check()).toEqual(limited);
  await vi.advanceTimersByTimeAsync(299999);
  expect(await check()).toEqual(limited);
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledOnce();
  request.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "600" } }),
  );
  expect(await check()).toEqual({ kind: "rate-limited", retryAt: now + 900000 });
  expect(request).toHaveBeenCalledTimes(2);
});

it("backs off when GitHub supplies no usable retry time, even at the tag request", async () => {
  vi.useFakeTimers();
  const request = github();
  const check = createUpdateCheck(installed);
  for (const delay of [60000, 120000]) {
    request
      .mockResolvedValueOnce(Response.json(release))
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "not a delay" } }),
      );
    expect(await check()).toEqual({ kind: "rate-limited", retryAt: Date.now() + delay });
    await vi.advanceTimersByTimeAsync(delay);
  }
  expect(request).toHaveBeenCalledTimes(4);
});

it("waits for an explicit HTTP retry date and stops at an exhausted successful response", async () => {
  vi.useFakeTimers();
  const now = Date.UTC(2026, 9, 1);
  vi.setSystemTime(now);
  const request = github().mockResolvedValueOnce(
    new Response(null, {
      status: 503,
      headers: { "Retry-After": new Date(now + 240000).toUTCString() },
    }),
  );
  const check = createUpdateCheck(installed);
  expect(await check()).toEqual({ kind: "rate-limited", retryAt: now + 240000 });
  await vi.advanceTimersByTimeAsync(240000);
  request.mockResolvedValueOnce(
    Response.json(release, {
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 3600) },
    }),
  );
  expect(await check()).toEqual({ kind: "rate-limited", retryAt: now + 3600000 });
  expect(request).toHaveBeenCalledTimes(2);
});
