/** Which file read may start: Node has four threads for all the app's files, and a disk that doesn't
    answer keeps each thread that asks it. So a project's sounds and assets are read one at a time from
    each disk, whichever project or export asks, and sounds never from more than three disks: two can
    be gone, and there is a thread for a third and one for the rest. */
import { dirname } from "node:path";

const MAX_SOUND_READS = 3;

/** The disks with a read under way. */
const busy = new Set<string>();
let sounds = 0;
let waiting: { disk: string; sound: boolean; go: () => void }[] = [];
/** The disk that each file and folder was last on: it can't be asked which without a turn on it. */
const known = new Map<string, string>();

/** The disk `file` is on, as far as is known, else that of its folder, else `guess`. */
export const diskOf = (file: string, guess: string): string =>
  known.get(file) ?? known.get(dirname(file)) ?? guess;

export function noteDisk(file: string, disk: string): void {
  known.set(file, disk);
  known.set(dirname(file), disk);
}

/** Starts all that may, first come, first served. */
function startNext(): void {
  waiting = waiting.filter(({ disk, sound, go }) => {
    if (busy.has(disk) || (sound && sounds >= MAX_SOUND_READS)) return true;
    busy.add(disk);
    if (sound) sounds++;
    go();
    return false;
  });
}

/** Runs `read`, which has one thread at a time, in the turn of that disk. `sound`: it counts as one of
    the sounds. A project's load doesn't, or three disks that are gone would hold up every project. */
export async function inTurn<T>(disk: string, sound: boolean, read: () => Promise<T>): Promise<T> {
  await new Promise<void>((go) => {
    waiting.push({ disk, sound, go });
    startNext();
  });
  try {
    return await read();
  } finally {
    busy.delete(disk);
    if (sound) sounds--;
    startNext();
  }
}
