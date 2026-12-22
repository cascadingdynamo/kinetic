import {
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from "mediabunny";

const VIDEO_CONFIG = Uint8Array.of(
  ...[1, 0x42, 0xc0, 0x0a, 0xff, 0xe1, 0, 7],
  ...[0x67, 0x42, 0xc0, 0x0a, 0xda, 0x27, 0x90],
  ...[1, 0, 2, 0x68, 0, 0],
);

export interface MadeSound {
  /** Samples before the video's start, which the file's edit list skips. Below 0: a late start. */
  delay: number;
  packets: number;
  /** Samples the last packet says it holds. */
  last?: number;
  rate?: number;
  channels?: number;
  config?: Uint8Array;
}
/** Enough packets for `total` frames after `delay`. */
export const soundFor = (
  { fps, total }: { fps: number; total: number },
  delay = 2112,
): MadeSound => ({ delay, packets: Math.ceil(((total / fps) * 48_000 + delay) / 1024) });

/** An MP4 written as the export writes one, through Mediabunny, but with made-up packets. Each
 *  picture ends in its frame number (one byte), with a key frame each second. `write` gets its
 *  pieces in the order the export would. `reordered` stores pictures in pairs, the later one first. */
export async function writeMp4(
  video: { width: number; height: number; fps: number; total: number },
  write: (position: number, bytes: Uint8Array) => void | Promise<void>,
  sound?: MadeSound,
  { order = "interleaved", pictureBytes = 6, soundBytes = 24, reordered = false } = {},
): Promise<void> {
  const { width, height, fps, total } = video;
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "reserve" }),
    target: new StreamTarget(
      new WritableStream({ write: ({ position, data }) => write(position, data) }),
      { chunked: true, chunkSize: 4 * 1024 * 1024 },
    ),
  });
  const pictures = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(pictures, { frameRate: fps, maximumPacketCount: total });
  const sounds = new EncodedAudioPacketSource("aac");
  if (sound) output.addAudioTrack(sounds, { maximumPacketCount: sound.packets });
  await output.start();

  const videoMeta = {
    decoderConfig: {
      codec: "avc1.42c00a",
      codedWidth: width,
      codedHeight: height,
      description: VIDEO_CONFIG,
    },
  };
  const addPicture = (frame: number) => {
    const key = frame % fps === 0;
    const data = new Uint8Array(pictureBytes);
    new DataView(data.buffer).setUint32(0, pictureBytes - 4);
    data[4] = key ? 0x65 : 0x41;
    data[pictureBytes - 1] = frame;
    const packet = new EncodedPacket(data, key ? "key" : "delta", frame / fps, 1 / fps);
    return pictures.add(packet, videoMeta);
  };
  const { delay = 0, packets = 0, last = 1024, rate = 48_000, channels = 2 } = sound ?? {};
  const soundMeta = {
    decoderConfig: {
      codec: "mp4a.40.2",
      sampleRate: rate,
      numberOfChannels: channels,
      description: sound?.config ?? Uint8Array.of(0x11, 0x90),
    },
  };
  const start = (packet: number) => (packet * 1024 - delay) / rate;
  const addSound = (packet: number) => {
    const samples = packet === packets - 1 ? last : 1024;
    const data = new Uint8Array(soundBytes).fill(7);
    return sounds.add(new EncodedPacket(data, "key", start(packet), samples / rate), soundMeta);
  };

  let next = 0;
  // Mediabunny holds back whatever is ahead of the other track: closing a track lets it write.
  if (order === "sound first") {
    while (next < packets) await addSound(next++);
    sounds.close();
  }
  for (let frame = 0; frame < total; frame++) {
    const inSecond = frame % fps;
    const later = inSecond % 2 === 1 && inSecond + 1 < fps && frame + 1 < total;
    const earlier = inSecond > 0 && inSecond % 2 === 0;
    await addPicture(reordered ? frame + (later ? 1 : earlier ? -1 : 0) : frame);
    if (order === "interleaved")
      while (next < packets && start(next) < (frame + 1) / fps) await addSound(next++);
  }
  if (order === "sound last") pictures.close();
  while (next < packets) await addSound(next++);
  await output.finalize();
}

export async function madeMp4(
  video: Parameters<typeof writeMp4>[0],
  sound?: MadeSound,
  options?: Parameters<typeof writeMp4>[3],
): Promise<Buffer> {
  let file = Buffer.alloc(0);
  await writeMp4(
    video,
    (position, bytes) => {
      const end = position + bytes.length;
      if (end > file.length) file = Buffer.concat([file, Buffer.alloc(end - file.length)]);
      file.set(bytes, position);
    },
    sound,
    options,
  );
  return file;
}
