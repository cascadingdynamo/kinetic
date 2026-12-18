import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";

const root = mkdtempSync(join(tmpdir(), "kinetic-stream-"));
let driver: Driver;
beforeAll(async () => {
  driver = await startDriver();
});
afterAll(async () => {
  await driver?.quit();
  removeTestDir(root);
});

// Reuse the same pixels so the memory test measures the export, not the fixture's allocation rate.
const draw = `let pixels;
function draw(ctx,props,{width,height,frame}){
 let seed=frame+1;
 pixels??=ctx.createImageData(width,height);
 const words=new Uint32Array(pixels.data.buffer);
 for(let i=0;i<words.length;i++){
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   words[i]=0xff000000|(seed>>>8);
 }
 ctx.putImageData(pixels,0,0);
}`;
const small = { width: 512, height: 288, fps: 24, durationFrames: 24 };

/** The same deterministic pictures in the project and the original canvas encoder. */
async function noise(settings: typeof small, measure = false) {
  const dir = mkdtempSync(join(root, "noise-"));
  mkdirSync(join(dir, "components"));
  writeFileSync(
    join(dir, "components", "Noise.ts"),
    `import {defineComponent} from "kinetic";
 ${draw}
 export default defineComponent({name:"Noise",props:{},draw});`,
  );
  writeFileSync(
    join(dir, "project.json"),
    JSON.stringify({
      schemaVersion: 1,
      settings: { ...settings, background: "#000000" },
      assets: [],
      tracks: [
        {
          id: "t",
          kind: "visual",
          name: "Main",
          clips: [
            {
              id: "clip",
              component: "Noise",
              from: 0,
              duration: settings.durationFrames,
              props: {},
            },
          ],
        },
      ],
    }),
  );
  const out = join(dir, "out.mp4");
  const result = await driver.call<{
    ok: boolean;
    peak: number;
    initial: number;
    samples: number[];
    firstWrite: number;
  }>({
    cmd: "export",
    dir,
    out,
    measure,
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true, clipErrors: [] });
  return { out, dir, ...result };
}

it("matches the original canvas encoder on every decoded frame", async () => {
  const { dir } = await noise(small);
  const page = join(dir, "decode.html");
  // Build the old path only for this comparison. Both encodings use this machine's codec.
  const reference = await build({
    bundle: true,
    write: false,
    platform: "browser",
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
   import {Output,BufferTarget,Mp4OutputFormat,VideoSample,VideoSampleSource,QUALITY_HIGH} from "mediabunny";
   ${draw}
   const {width,height,fps,durationFrames}=${JSON.stringify(small)};
   async function reference(){
     const target=new BufferTarget();
     const output=new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}),target});
     const source=new VideoSampleSource({codec:"avc",bitrate:QUALITY_HIGH,keyFrameInterval:1});
     output.addVideoTrack(source,{frameRate:fps});
     const canvas=new OffscreenCanvas(width,height);
     const ctx=canvas.getContext("2d");
     await output.start();
     for(let frame=0;frame<durationFrames;frame++){
       draw(ctx,{}, {width,height,frame});
       const sample=new VideoSample(canvas,{timestamp:frame/fps,duration:1/fps});
       await source.add(sample);
       sample.close();
     }
     source.close();
     await output.finalize();
     return URL.createObjectURL(new Blob([target.buffer],{type:"video/mp4"}));
   }
   async function decode(src) {
     const video = document.createElement("video");
     video.src=src;
     await new Promise((ok,no)=>{video.oncanplay=ok; video.onerror=()=>no(video.error.message)});
     const canvas=new OffscreenCanvas(width,height);
     const ctx=canvas.getContext("2d",{willReadFrequently:true});
     const hashes=[];
     for(let i=0;i<durationFrames;i++){
       await new Promise(ok=>{video.onseeked=ok;video.currentTime=(i+0.5)/fps});
       ctx.drawImage(video,0,0);
       const hash=await crypto.subtle.digest("SHA-256",ctx.getImageData(0,0,width,height).data);
       hashes.push(Array.from(new Uint8Array(hash)).join("."));
     }
     return hashes;
   }
   window.result=(async()=>({expected:await decode(await reference()),actual:await decode("./out.mp4")}))();
   `,
    },
  });
  writeFileSync(join(dir, "reference.js"), reference.outputFiles[0]?.text ?? "");
  writeFileSync(page, '<script src="./reference.js"></script>');
  const decoded = await driver.call<{ actual: string[]; expected: string[] }>({
    cmd: "test-video",
    page: pathToFileURL(page).href,
  });
  expect(new Set(decoded.expected).size).toBe(small.durationFrames);
  expect(decoded.actual).toEqual(decoded.expected);
});

/** Hold the connection at 25% until the browser can play. Ignore Range requests so only
 * a fast-start file can pass. A browser stall releases the rest of the control file. */
async function playback(bytes: Buffer) {
  let sent = 0;
  let metadata = 1;
  let canPlay = 1;
  let release = () => {};
  const server = createServer((req, res) => {
    if (req.url === "/video") {
      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": bytes.length,
        "Accept-Ranges": "none",
      });
      sent = Math.floor(bytes.length / 4);
      res.write(bytes.subarray(0, sent));
      release = () => {
        if (res.destroyed || res.writableEnded) return;
        res.end(bytes.subarray(sent));
        sent = bytes.length;
      };
      return;
    }
    if (req.url === "/stalled") release();
    if (req.url === "/metadata") metadata = Math.min(metadata, sent / bytes.length);
    if (req.url === "/canplay") {
      canPlay = Math.min(canPlay, sent / bytes.length);
      release();
    }
    if (req.url !== "/") {
      res.end();
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end(`<video muted></video><script>
     window.result=new Promise((resolve,reject)=>{
       const video=document.querySelector("video");
       video.onerror=()=>reject(video.error.message);
       video.onstalled=()=>fetch("/stalled");
       let metadata;
       video.onloadedmetadata=()=>{metadata=fetch("/metadata")};
       video.oncanplay=async()=>{await metadata;await fetch("/canplay");video.play()};
       video.onended=()=>resolve({duration:video.duration,ended:video.ended});
       video.src="/video";
     });
   </script>`);
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const at = server.address();
    if (!at || typeof at === "string") throw new Error("No test port");
    const result = await driver.call<{ duration: number; ended: boolean }>({
      cmd: "test-video",
      page: `http://127.0.0.1:${at.port}/`,
    });
    expect(result.ended).toBe(true);
    expect(result.duration).toBeCloseTo(small.durationFrames / small.fps, 3);
    return { metadata, canPlay };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
it("starts playing before 30% arrives, unlike a copy with its index at the end", async () => {
  const { out } = await noise(small);
  const bytes = readFileSync(out);
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const conversion = await Conversion.init({ input, output });
  await conversion.execute();
  input.dispose();
  if (!target.buffer) throw new Error("No control file");
  const fast = await playback(bytes);
  expect(fast.metadata).toBeLessThan(0.3);
  expect(fast.canPlay).toBeLessThan(0.3);
  const slow = await playback(Buffer.from(target.buffer));
  expect(slow.metadata).toBe(1);
  expect(slow.canPlay).toBe(1);
});

it.runIf(process.env.KINETIC_EXPORT_STRESS === "1")(
  "streams 15 and 30 s of noise within a fixed frame memory budget",
  async () => {
    for (const durationFrames of [450, 900]) {
      const settings = { width: 1080, height: 1920, fps: 30, durationFrames };
      const { firstWrite, peak, initial, samples, out } = await noise(settings, true);
      const frameBytes = settings.width * settings.height * 4;
      console.log({
        durationFrames,
        firstWrite,
        peak,
        initial,
        samples,
        frameBytes,
        bytes: statSync(out).size,
      });
      expect(firstWrite).toBeGreaterThan(0);
      expect(firstWrite).toBeLessThan(settings.durationFrames);
      expect.soft(peak - initial).toBeLessThan(64 * frameBytes);
    }
  },
);
