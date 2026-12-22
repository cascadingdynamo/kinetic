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
import { PNG } from "pngjs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { layoutOf } from "../../src/main/frame-strip.js";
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
const noise = `let pixels;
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

async function exportFixture(
  settings: typeof small,
  draw = noise,
  measure = false,
  compare?: number[],
  range?: { first: number; last: number },
) {
  const dir = mkdtempSync(join(root, "frames-"));
  mkdirSync(join(dir, "components"));
  writeFileSync(
    join(dir, "components", "Fixture.ts"),
    `import {defineComponent} from "kinetic";
 ${draw}
 export default defineComponent({name:"Fixture",props:{},draw});`,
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
              component: "Fixture",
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
    comparison?: string | null;
    unlikeFrames: number[] | null;
    encoderCheck?: { software: boolean; failed: boolean; errors: string[]; ms: number };
  }>({
    cmd: "export",
    dir,
    out,
    measure,
    ...(compare ? { compare } : {}),
    ...(range ? { range } : {}),
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true, clipErrors: [] });
  // an encoder made the test frames and they were read back: no open answer
  const { software, failed, errors = ["no answer"] } = result.encoderCheck ?? {};
  expect({ failed, errors }).toEqual({
    failed: false,
    errors: software ? [expect.any(String)] : [],
  });
  return { out, dir, settings, ...result };
}

async function readVideo<T>(
  { dir, out, settings }: Awaited<ReturnType<typeof exportFixture>>,
  inspect: string,
) {
  const page = join(dir, "decode.html");
  const script = await build({
    bundle: true,
    write: false,
    platform: "browser",
    loader: { ".mp4": "binary" },
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
   import {Output,BufferTarget,Mp4OutputFormat,VideoSample,VideoSampleSource,QUALITY_HIGH,
           Input,BufferSource,MP4,VideoSampleSink} from "mediabunny";
   import exported from ${JSON.stringify(out)};
   const {width,height,fps,durationFrames}=${JSON.stringify(settings)};
   async function decode(src, read) {
     // Seeking a video element can paint the same picture twice. Decode in presentation order.
     const input=new Input({source:new BufferSource(src),formats:[MP4]});
     const canvas=new OffscreenCanvas(width,height);
     const ctx=canvas.getContext("2d",{willReadFrequently:true});
     const frames=[];
     try{
       const sink=new VideoSampleSink(await input.getPrimaryVideoTrack());
       for await(const sample of sink.samples()){
         try{
           if(sample.displayWidth!==width || sample.displayHeight!==height)
             throw new Error("Decoded frame dimensions differ from the project");
           sample.draw(ctx,0,0);
           frames.push(await read(ctx,sample));
         }finally{sample.close()}
       }
     }finally{
       input.dispose();
     }
     return frames;
   }
   ${inspect}
   `,
    },
  });
  writeFileSync(join(dir, "decode.js"), script.outputFiles[0]?.text ?? "");
  writeFileSync(page, '<script src="./decode.js"></script>');
  return driver.call<T>({ cmd: "test-video", page: pathToFileURL(page).href });
}

it.each([
  { first: 0, last: 23 },
  { first: 7, last: 16 },
  { first: 23, last: 23 },
])(
  "matches the original canvas encoder on every decoded frame of $first to $last",
  async (range) => {
    const { first, last } = range;
    const whole = last - first + 1 === small.durationFrames;
    const fixture = await exportFixture(small, noise, false, undefined, whole ? undefined : range);
    // Build the old path only for this comparison. Both encodings use this machine's codec.
    const decoded = await readVideo<{ actual: string[]; expected: string[] }>(
      fixture,
      `
   ${noise}
   async function reference(){
     const target=new BufferTarget();
     const output=new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}),target});
     const source=new VideoSampleSource({codec:"avc",bitrate:QUALITY_HIGH,keyFrameInterval:1});
     output.addVideoTrack(source,{frameRate:fps});
     const canvas=new OffscreenCanvas(width,height);
     const ctx=canvas.getContext("2d");
     await output.start();
     for(let frame=${first};frame<=${last};frame++){
       draw(ctx,{}, {width,height,frame});
       const sample=new VideoSample(canvas,{timestamp:(frame-${first})/fps,duration:1/fps});
       await source.add(sample);
       sample.close();
     }
     source.close();
     await output.finalize();
     return target.buffer;
   }
   async function hash(ctx) {
     const bytes=await crypto.subtle.digest("SHA-256",ctx.getImageData(0,0,width,height).data);
     return Array.from(new Uint8Array(bytes)).join(".");
   }
   window.result=(async()=>({expected:await decode(await reference(),hash),actual:await decode(exported,hash)}))();
   `,
    );
    expect(decoded.expected).toHaveLength(last - first + 1);
    expect(new Set(decoded.expected).size).toBe(last - first + 1);
    expect(decoded.actual).toEqual(decoded.expected);
    expect(fixture.unlikeFrames).toEqual([]);
  },
);

it("matches the frames drawn for look at the start, middle and end of the finished MP4", async () => {
  const colors = ["#c03030", "#30c030", "#3030c0"];
  const fixture = await exportFixture(
    { ...small, durationFrames: colors.length },
    `
    function draw(ctx,props,{frame,width,height}){
      ctx.fillStyle=${JSON.stringify(colors)}[frame];
      ctx.fillRect(0,0,width,height);
    }`,
  );
  const drawn = [];
  for (const frame of colors.keys()) {
    const r = await driver.call<{ png: string; clipErrors: unknown[] }>({
      cmd: "render",
      dir: fixture.dir,
      frame,
    });
    expect(r.clipErrors).toEqual([]);
    const { width, height, data } = PNG.sync.read(Buffer.from(r.png, "base64"));
    expect([width, height]).toEqual([fixture.settings.width, fixture.settings.height]);
    const center = ((height / 2) * width + width / 2) * 4;
    drawn.push(data.subarray(center, center + 3));
  }
  const frames = await readVideo<{ frame: number; rgb: number[] }[]>(
    fixture,
    `
    window.result=decode(exported,(ctx,sample)=>({
      frame:sample.timestamp*fps,
      rgb:Array.from(ctx.getImageData(width/2,height/2,1,1).data.slice(0,3))
    }));`,
  );
  expect(frames).toHaveLength(colors.length);
  for (const [index, { frame, rgb }] of frames.entries()) {
    expect(frame).toBeCloseTo(index, 3);
    // Allow H.264 color conversion. Each sample must match exactly one drawn frame.
    const matches = drawn.flatMap((pixel, i) =>
      pixel.every((v, c) => Math.abs(v - (rgb[c] ?? Number.NaN)) <= 24) ? [i] : [],
    );
    expect(matches, `frame ${index}, decoded RGB ${rgb}`).toEqual([index]);
  }
});

it("reads only the chosen pictures across an MP4 key frame", async () => {
  const selected = [0, 1, 23, 24, 26];
  const colors = ["#c03030", "#30c030", "#3030c0", "#c0c030", "#30c0c0"];
  const draw = `
    function draw(ctx,props,{frame,width,height}){
      ctx.fillStyle=${JSON.stringify(colors)}[${JSON.stringify(selected)}.indexOf(frame)] ?? "#000000";
      ctx.fillRect(0,0,width,height);
    }`;
  const fixture = await exportFixture(
    { ...small, width: 128, height: 96, durationFrames: 27 },
    draw,
    false,
    selected,
  );
  const samples = await readVideo<
    { frame: number; timestamp: number; drawn: number[]; rgb: number[]; display: number[] }[]
  >(
    fixture,
    `
    import {exportSamples} from "../../src/host/export-comparison.ts";
    ${draw}
    const ctx=new OffscreenCanvas(width,height).getContext("2d",{willReadFrequently:true});
    const pixel=()=>Array.from(ctx.getImageData(width/2,height/2,1,1).data.slice(0,3));
    const pairs=[];
    window.result=exportSamples({
      video:{width,height,fps,total:durationFrames},
      frames:${JSON.stringify(selected)},
      size:exported.byteLength,
      read:async (at,length)=>exported.slice(at,at+length)
    },(frame,sample)=>{
      draw(ctx,{}, {frame,width,height});
      const drawn=pixel();
      ctx.clearRect(0,0,width,height);
      sample.draw(ctx,0,0);
      // Repeated readback can switch the video conversion to software. Match the strip's
      // display canvas separately, keeping the independent MP4 check on the readback canvas.
      const display=new OffscreenCanvas(width,height).getContext("2d");
      display.imageSmoothingQuality="high";
      sample.draw(display,0,0,width,height);
      pairs.push({frame,timestamp:sample.timestamp,drawn,rgb:pixel(),display:Array.from(display.getImageData(width/2,height/2,1,1).data.slice(0,3))});
    }).then(()=>pairs);`,
  );
  expect(samples.map((s) => s.frame)).toEqual(selected);
  expect(fixture.comparison).toBeTypeOf("string");
  const strip = PNG.sync.read(Buffer.from(fixture.comparison ?? "", "base64"));
  const layout = layoutOf(2 * selected.length, fixture.settings, 2);
  expect([strip.width, strip.height]).toEqual([layout.width, layout.height]);
  for (const [i, { frame, timestamp, drawn, rgb, display }] of samples.entries()) {
    expect(timestamp * small.fps).toBeCloseTo(frame, 3);
    expect(drawn.every((v, c) => Math.abs(v - (rgb[c] ?? Number.NaN)) <= 24)).toBe(true);
    for (const [side, expected] of [drawn, display].entries()) {
      const cell = layout.cells[2 * i + side];
      if (!cell) throw new Error("Missing pair");
      const center = ((cell.y + cell.height / 2) * strip.width + cell.x + cell.width / 2) * 4;
      const pixel = strip.data.subarray(center, center + 3);
      expect(
        expected.every((v, c) => Math.abs(v - (pixel[c] ?? Number.NaN)) <= 2),
        `frame ${frame}, side ${side}, expected ${expected}, got ${[...pixel]}`,
      ).toBe(true);
      // The white label must be visible above each side, including the narrow final pair.
      const at = (cell.y - 25) * strip.width + cell.x;
      const white = Array.from({ length: 21 }, (_, row) => (at + row * strip.width) * 4).some(
        (start) =>
          strip.data.subarray(start, start + cell.width * 4).some((v, c) => c % 4 === 0 && v > 200),
      );
      expect(white).toBe(true);
    }
  }
});

// The first quarter must contain enough video to fill a decoder's queue on every platform.
const stream = { ...small, durationFrames: small.fps * 6 };

/** Hold at 25% until playback advances. Ignore Range requests so only a fast-start file
 * can pass. Release the control if the browser stalls waiting for its index. */
async function playback(bytes: Buffer) {
  let sent = 0;
  let metadata: number | undefined;
  let canPlay: number | undefined;
  let playing: number | undefined;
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
    if (req.url === "/no-index") release();
    if (req.url === "/metadata") metadata ??= sent / bytes.length;
    if (req.url === "/canplay") canPlay ??= sent / bytes.length;
    if (req.url === "/playing") {
      playing ??= sent / bytes.length;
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
       const deadline=setTimeout(()=>reject(new Error("Video playback did not finish")),20000);
       video.onerror=()=>reject(video.error.message);
       video.onstalled=()=>{
         if(video.readyState===video.HAVE_NOTHING) fetch("/no-index").catch(reject);
       };
       const reports=[];
       video.onloadedmetadata=()=>reports.push(fetch("/metadata"));
       video.oncanplay=()=>reports.push(fetch("/canplay"));
       video.ontimeupdate=()=>{
         if(video.currentTime>0 && !video.paused){
           video.ontimeupdate=null;
           Promise.all(reports).then(()=>fetch("/playing")).catch(reject);
         }
       };
       video.onended=()=>{
         clearTimeout(deadline);
         resolve({duration:video.duration,ended:video.ended});
       };
       video.src="/video";
       video.play().catch(reject);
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
    expect(result.duration).toBeCloseTo(stream.durationFrames / stream.fps, 3);
    return { metadata, canPlay, playing };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
it("starts playing before 30% arrives, unlike a copy with its index at the end", async () => {
  const { out } = await exportFixture(stream);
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
  expect(fast.playing).toBeLessThan(0.3);
  const slow = await playback(Buffer.from(target.buffer));
  expect(slow.metadata).toBe(1);
  expect(slow.canPlay).toBe(1);
  expect(slow.playing).toBe(1);
});

it.runIf(process.env.KINETIC_EXPORT_STRESS === "1")(
  "streams 15 and 30 s of noise within a fixed frame memory budget",
  async () => {
    for (const durationFrames of [450, 900]) {
      const settings = { width: 1080, height: 1920, fps: 30, durationFrames };
      const { firstWrite, peak, initial, samples, out } = await exportFixture(
        settings,
        noise,
        true,
      );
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
