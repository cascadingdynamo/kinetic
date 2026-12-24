import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { Driver } from "./electron-harness.js";

interface VideoSettings {
  width: number;
  height: number;
  fps: number;
  durationFrames: number;
}

/**
 * Runs `inspect` in a hidden window of `driver` on the video `out`, and gives what it puts in
 * `window.result`. It has `exported` (the file's bytes), `decode(bytes, read)`, which calls `read`
 * with a canvas of each frame in order, and the `settings`. Its page is written in `dir`.
 */
export async function readVideo<T>(
  driver: Driver,
  { dir, out, settings }: { dir: string; out: string; settings: VideoSettings },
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
