import { hash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { updateSource } from "../../src/main/update-fetch.js";

const signal = new AbortController().signal;
const tag = "v1.2.3";
const releases = "https://github.com/cascadingdynamo/kinetic/releases";
const cdn =
  "https://release-assets.githubusercontent.com/github-production-release-asset/1478635567/00000000-0000-0000-0000-000000000000";
const location = (name: string) => `${cdn}?rscd=attachment%3B%20filename%3D${name}&sig=private`;
const redirect = (url: string) => new Response(null, { status: 302, headers: { Location: url } });
const manifest = "Kinetic-release.json";
const bundle = "Kinetic-release.sigstore.json";
function asset(name: string) {
  return {
    name,
    state: "uploaded",
    size: name.length,
    digest: `sha256:${hash("sha256", name)}`,
    browser_download_url: `${releases}/download/${tag}/${name}`,
  };
}
const metadata = { assets: [asset(manifest), asset(bundle)] };
const read = () => updateSource(signal).proof(metadata, tag, "primary");

function network() {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

it("sends only public GETs, following a single signed release redirect per file", async () => {
  const request = network().mockResolvedValueOnce(Response.json({}));
  for (const name of [manifest, bundle])
    request
      .mockResolvedValueOnce(redirect(location(name)))
      .mockResolvedValueOnce(new Response(name));
  await updateSource(signal).latest();
  expect(await read()).toEqual({ manifest: Buffer.from(manifest), bundle: Buffer.from(bundle) });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "https://api.github.com/repos/cascadingdynamo/kinetic/releases/latest",
    asset(manifest).browser_download_url,
    location(manifest),
    asset(bundle).browser_download_url,
    location(bundle),
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({
      redirect: "manual",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
    const headers = new Headers(init?.headers);
    expect(headers.get("User-Agent")).toBe("Kinetic");
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.has("Cookie")).toBe(false);
  }
});

it("rejects API redirects, untrusted release destinations and any second hop", async () => {
  const good = location(manifest);
  const request = network().mockResolvedValueOnce(redirect(good));
  await expect(updateSource(signal).latest()).rejects.toThrow();
  expect(request).toHaveBeenCalledOnce();
  for (const bad of [
    good.replace("https:", "http:"),
    good.replace("https://", "https://user@"),
    good.replace(".com/", ".com.example/"),
    good.replace(".com/", ".com:8443/"),
    good.replace("1478635567", "123"),
    good.replace("github-production-release-asset", "other"),
    good.replace(manifest, "installer.exe"),
    `${good}#fragment`,
    `${good}&rscd=another`,
    "/relative",
  ]) {
    request.mockClear().mockResolvedValueOnce(redirect(bad));
    await expect(read()).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  }
  request.mockClear().mockResolvedValueOnce(redirect(good)).mockResolvedValueOnce(redirect(good));
  await expect(read()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

it("keeps signed URLs out of transport and body errors", async () => {
  const address = location(manifest);
  const request = network()
    .mockResolvedValueOnce(redirect(address))
    .mockRejectedValueOnce(new Error(address));
  await expect(read()).rejects.toThrow(/^Update source unavailable$/);
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error(address));
    },
  });
  request.mockResolvedValueOnce(redirect(address)).mockResolvedValueOnce(new Response(stream));
  await expect(read()).rejects.toThrow(/^Update source unavailable$/);
});

it("rejects unvalidated tags before building any request", async () => {
  const request = network();
  const source = updateSource(signal);
  for (const invalid of ["v0.1.0/other", "v1.2.3?other", "v1.2.3-rc.0", "1.2.3"]) {
    await expect(source.resolve(invalid)).rejects.toThrow();
    await expect(source.proof(metadata, invalid, "primary")).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
});

it("bounds a response even without a trustworthy Content-Length and cancels excess input", async () => {
  const request = network();
  const limit = 256 * 1024;
  request.mockResolvedValueOnce(new Response("{}".padEnd(limit)));
  expect(await updateSource(signal).latest()).toEqual({});
  for (const declared of [null, "2", String(limit + 1), "invalid"]) {
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("{}"));
        controller.enqueue(Buffer.alloc(limit - 1, 32));
      },
      cancel,
    });
    const headers = new Headers();
    if (declared) headers.set("Content-Length", declared);
    request.mockResolvedValueOnce(new Response(stream, { headers }));
    await expect(updateSource(signal).latest()).rejects.toThrow();
    expect(cancel).toHaveBeenCalledOnce();
  }
  for (const response of [
    new Response("{}", { headers: { "Content-Length": "3" } }),
    new Response("{}", { status: 206 }),
    new Response(Buffer.from([34, 255, 34])),
    new Response("invalid"),
  ]) {
    request.mockResolvedValueOnce(response);
    await expect(updateSource(signal).latest()).rejects.toThrow();
  }
});

it("never requests a file above the verifier's bound", async () => {
  const request = network();
  for (const [name, size] of [
    [manifest, 4097],
    [bundle, 65537],
  ] as const) {
    const assets = metadata.assets.map((file) => (file.name === name ? { ...file, size } : file));
    request.mockClear().mockResolvedValueOnce(new Response(manifest));
    await expect(updateSource(signal).proof({ assets }, tag, "primary")).rejects.toThrow();
    expect(request).not.toHaveBeenCalledWith(asset(name).browser_download_url, expect.anything());
  }
});
