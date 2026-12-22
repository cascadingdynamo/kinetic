import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import type { EvalTask } from "../load-task.js";
import { readProject } from "../project-json.js";
import { smallTexts, writeSmallTexts } from "../small-texts.js";

const TEXTS = { Title: "Moon Mail" };
const FILE = "photos/harbor.png";

/** A PNG of one color. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8); // 8 bits, RGB
  const row = Buffer.concat([Buffer.of(0), Buffer.alloc(width * 3, Buffer.of(40, 90, 160))]);
  const rows = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

interface Clip {
  component?: string;
  from: number;
  duration: number;
  props?: { asset?: unknown };
}
interface Project {
  assets: { id: string; type: string; path: string }[];
  tracks: { clips: Clip[] }[];
}

/** From a file to a clip: the picture has to become an asset before a clip can show it. */
export default {
  project: (dir) => {
    writeSmallTexts(dir, TEXTS);
    mkdirSync(join(dir, "photos"));
    writeFileSync(join(dir, FILE), png(270, 480));
  },
  request: `There is a picture in the project's folder: ${FILE}. Bring it in and show it in front of everything else for the whole video. Change nothing else.`,
  check({ projectDir }) {
    const { assets, tracks, ...rest } = readProject<Project>(projectDir);
    const was = smallTexts(TEXTS) as unknown as Project;
    const faults: string[] = [];
    const added = assets.filter((a) => !was.assets.some((b) => b.id === a.id));
    if (added.length !== 1 || added[0]?.type !== "image")
      faults.push(`one picture should be a new asset: ${JSON.stringify(added)}`);
    const clip = tracks.at(-1)?.clips.at(-1);
    if (clip?.component !== "Image" || clip.props?.asset !== added[0]?.id)
      faults.push(`the last track's last clip should show it: ${JSON.stringify(clip)}`);
    else if (clip.from !== 0 || clip.duration !== 90)
      faults.push(`it lasts ${clip.duration} frames from ${clip.from}, not 90 from 0`);
    const { assets: _, tracks: before, ...others } = was;
    if (!isDeepStrictEqual([tracks.slice(0, -1), rest], [before, others]))
      faults.push("something else was changed");
    return faults;
  },
} satisfies EvalTask;
