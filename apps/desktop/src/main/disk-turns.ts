/** Which file read may start: Node has four threads for all the app's files, and a disk that doesn't
    answer keeps each thread that asks it. So a project's sounds and assets are read one at a time from
    each disk, whichever project or export asks, and sounds never from more than three disks: two can
    be gone, and there is a thread for a third and one for the rest. A project's load goes first, but
    after each one other read that waits. */
import { dirname } from "node:path";

const MAX_SOUND_READS = 3;

/** The disks with a read under way. */
const busy = new Set<string>();
/** The disks whose last turn was a load's. */
const loaded = new Set<string>();
let sounds = 0;
interface Turn {
  disk: string;
  sound: boolean;
  load: boolean;
  go: () => void;
}
let waiting: Turn[] = [];
/** The disk that each file and folder was last on: it can't be asked which without a turn on it. */
const known = new Map<string, string>();

/** The disk `file` is on, as far as is known, else that of its folder, else `guess`. */
export const diskOf = (file: string, guess: string): string =>
  known.get(file) ?? known.get(dirname(file)) ?? guess;

export function noteDisk(file: string, disk: string): void {
  known.set(file, disk);
  known.set(dirname(file), disk);
}

function start(those: (turn: Turn) => boolean): void {
  waiting = waiting.filter((turn) => {
    const { disk, sound, load, go } = turn;
    if (!those(turn) || busy.has(disk) || (sound && sounds >= MAX_SOUND_READS)) return true;
    busy.add(disk);
    if (load) loaded.add(disk);
    else loaded.delete(disk);
    if (sound) sounds++;
    go();
    return false;
  });
}

/** Starts all that may: after a load another read, else loads first, else first come, first served. */
function startNext(): void {
  start(({ disk, load }) => !load && loaded.has(disk));
  start(() => true);
}

/** Runs `read`, which has one thread at a time, in the turn of that disk. `sound`: it counts as one of
    the sounds. A project's load doesn't, or three disks that are gone would hold up every project. */
export async function inTurn<T>(
  disk: string,
  sound: boolean,
  read: () => Promise<T>,
  load = false,
): Promise<T> {
  await new Promise<void>((go) => {
    const other = load ? waiting.findIndex((turn) => !turn.load) : -1;
    waiting.splice(other < 0 ? waiting.length : other, 0, { disk, sound, load, go });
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

/** Looks at each file of a project's load, in one turn for each disk (`on`). So a load waits for one
    read on a disk, not for one at each file. */
export async function lookInTurn<T>(
  files: Iterable<T>,
  on: (file: T) => string,
  sound: boolean,
  look: (file: T) => Promise<void>,
): Promise<void> {
  const left = [...files];
  for (let [first] = left; first !== undefined; [first] = left) {
    const disk = on(first);
    const lookAtAll = async () => {
      // asked anew after each: a look tells which disk its folder is on
      for (let i = 0; i >= 0; i = left.findIndex((file) => on(file) === disk))
        for (const file of left.splice(i, 1)) await look(file);
    };
    await inTurn(disk, sound, lookAtAll, true);
  }
}
