import { MP3, MP4, WAVE } from "mediabunny";

/** The one list of sounds Kinetic can read: the name people know each by, and its reader. */
export const READABLE_SOUNDS = [
  { name: "WAV", format: WAVE },
  { name: "MP3", format: MP3 },
  // also what an MP4 video is; import tells the two apart by their tracks
  { name: "M4A", format: MP4 },
] as const;
