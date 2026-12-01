import {
  Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioSampleSource, AudioSample,
  Input, ALL_FORMATS, BufferSource, canEncodeVideo, canEncodeAudio, QUALITY_HIGH,
} from './node_modules/mediabunny/dist/bundles/mediabunny.mjs';
// main.mjs rewrites this bundle's bare 'mediabunny' import to the same module URL as above (single instance).
import { registerAacEncoder } from './node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.mjs';

const log = (m) => postMessage({ log: typeof m === 'string' ? m : JSON.stringify(m) });
const W = 1080, H = 1920;

function drawText(ctx, x, fam = 'Inter') {
  ctx.fillStyle = '#101820'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ff5533'; ctx.fillRect(40 + x, 800, 300, 300);
  ctx.fillStyle = '#ffffff'; ctx.font = `700 120px ${fam}`; ctx.fillText('Hello Inter 123', 60, 400);
}
const hash = (b) => { let h = 2166136261; for (const v of b) { h ^= v; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };

async function run() {
  log(`worker: VideoEncoder=${typeof VideoEncoder} AudioEncoder=${typeof AudioEncoder} self.fonts=${typeof self.fonts}`);
  // Hardware probe (informational)
  for (const [codec, str] of [['avc', 'avc1.640032'], ['hevc', 'hev1.1.6.L153.B0']]) for (const hw of ['no-preference', 'prefer-hardware', 'prefer-software']) {
    try { const r = await VideoEncoder.isConfigSupported({ codec: str, width: W, height: H, bitrate: 8e6, framerate: 30, hardwareAcceleration: hw }); log(`HWPROBE ${codec} ${hw} supported=${r.supported}`); }
    catch (e) { log(`HWPROBE ${codec} ${hw} threw ${e}`); }
  }
  // Step 1
  const cv = await canEncodeVideo('avc', { width: W, height: H });
  const caNative = await canEncodeAudio('aac');
  log(`canEncodeAudio(aac) native, before registration=${caNative}`);
  // Host the extension's encode worker ourselves (no blob: URL needed).
  globalThis[Symbol.for('@mediabunny/aac-encoder:workerUrl')] = new URL('./node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js', import.meta.url).href;
  if (!caNative) registerAacEncoder();
  const ca = await canEncodeAudio('aac');
  log(`canEncodeAudio(aac) after registerAacEncoder()=${ca}`);
  log(`canEncodeVideo(avc,${W}x${H})=${cv} canEncodeAudio(aac)=${ca}`);
  try {
    const r = await VideoEncoder.isConfigSupported({ codec: 'avc1.640032', width: W, height: H, bitrate: 8e6, framerate: 30 });
    log(`VideoEncoder.isConfigSupported avc1.640032: ${r.supported}`);
    const a = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
    log(`AudioEncoder.isConfigSupported mp4a.40.2: ${a.supported}`);
  } catch (e) { log('isConfigSupported threw ' + e); }
  for (const c of ['opus', 'mp3', 'flac', 'vorbis']) log(`canEncodeAudio(${c})=${await canEncodeAudio(c)}`);
  for (const c of ['vp8', 'vp9', 'av1', 'hevc']) log(`canEncodeVideo(${c})=${await canEncodeVideo(c, { width: W, height: H })}`);
  // Gate: AAC/H.264 failure is reported, not worked around. Remaining steps run only for evidence (video-only if no AAC).

  // Step 4a: what happens if text is drawn BEFORE the font is registered/loaded?
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rect = [0, 250, 1000, 160];
  const fontBuf = await (await fetch('./Inter-Bold.ttf')).arrayBuffer();
  const rd = (fam) => { drawText(ctx, 0, fam); return hash(ctx.getImageData(...rect).data); };
  const wd = (fam) => { ctx.font = `700 120px ${fam}`; return ctx.measureText('Hello Inter 123').width.toFixed(2); };
  const earlyHash = rd('InterLate'); const earlyW = wd('InterLate');
  const lateFace = new FontFace('InterLate', fontBuf.slice(0), { weight: '700' });
  self.fonts.add(lateFace);
  log(`InterLate: added, status(before load())=${lateFace.status} drawHash=${rd('InterLate')} width=${wd('InterLate')}`);
  await lateFace.load();
  log(`InterLate: status(after load())=${lateFace.status} earlyHash(before register)=${earlyHash} earlyWidth=${earlyW} hashNow=${rd('InterLate')} widthNow=${wd('InterLate')}`);
  // Properly ordered: register + await load() BEFORE the first draw with this family
  const face = new FontFace('Inter', fontBuf, { weight: '700' });
  self.fonts.add(face);
  await face.load();
  log(`Inter: status=${face.status} width Inter700=${wd('Inter')} fallback(sans-serif)=${wd('sans-serif')}`);
  const hs = [];
  for (let i = 0; i < 3; i++) { drawText(ctx, 0); hs.push(hash(ctx.getImageData(...rect).data)); }
  const before = earlyHash, pending = earlyHash;
  drawText(ctx, 0); const f1 = ctx.getImageData(0, 0, W, H).data.slice();
  drawText(ctx, 0); const f2 = ctx.getImageData(0, 0, W, H).data;
  let same = f1.length === f2.length; for (let i = 0; same && i < f1.length; i++) if (f1[i] !== f2[i]) same = false;
  log(`loaded font hashes=${hs.join(',')} fullFrameByteIdentical=${same}`);

  // Step 2
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 1, hardwareAcceleration: self.HW });
  output.addVideoTrack(video, { frameRate: 30 });
  const audio = ca ? new AudioSampleSource({ codec: 'aac', bitrate: QUALITY_HIGH }) : null;
  if (audio) output.addAudioTrack(audio);
  await output.start();
  const SR = 48000, N = SR * 2;
  const pcm = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const v = 0.3 * Math.sin(2 * Math.PI * 440 * i / SR); pcm[i] = v; pcm[N + i] = v; }
  const aStart = performance.now();
  if (audio) { await audio.add(new AudioSample({ data: pcm, format: 'f32-planar', numberOfChannels: 2, sampleRate: SR, timestamp: 0 })); audio.close(); }
  log(`audio add (2s stereo 48k) took ${Math.round(performance.now() - aStart)}ms (encoding may finish at finalize)`);
  const vStart = performance.now();
  for (let i = 0; i < 60; i++) { drawText(ctx, i * 12); await video.add(i / 30, 1 / 30); }
  video.close();
  await output.finalize();
  log(`video+finalize in ${Math.round(performance.now() - vStart)}ms`);
  const bytes = new Uint8Array(target.buffer);
  log(`mp4 size=${bytes.length}`);

  // Step 3
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack(); const at = await input.getPrimaryAudioTrack();
  log({ readback: { duration: await input.computeDuration(), videoCodec: vt?.codec, w: vt?.displayWidth, h: vt?.displayHeight, audioCodec: at?.codec, sr: at?.sampleRate, ch: at?.numberOfChannels } });
  postMessage({ mp4: bytes }, [bytes.buffer]);
  return { ok: cv && ca, hw: self.HW, avc: cv, aac: ca, fontIdentical: same, note: ca ? '' : 'video-only evidence file; AAC unsupported' };
}
onmessage = async (e) => {
  self.HW = e.data?.hw ?? 'no-preference';
  try { postMessage({ done: await run() }); }
  catch (e) { postMessage({ done: { ok: false, error: String(e?.stack ?? e) } }); }
};
