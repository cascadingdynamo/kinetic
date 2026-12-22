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
/** Steps done on each disk, and on all: a read, a look at a file, the end of a turn. */
const steps = new Map<string, number>();
let allSteps = 0;
/** What `unlessSilent` waited for when it last gave a disk up. */
const silent = new Map<string, string>();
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

/** The disk has given something, also in the middle of a turn. */
export function gave(disk: string): void {
  steps.set(disk, (steps.get(disk) ?? 0) + 1);
  allSteps++;
}

/** Parts of the limit after which it is looked whether the disk gave something. Counting them, and
    not the time, leaves out a computer that slept: that is one late part, not many. */
const PARTS = 30;

/** The answer of `work`, which takes a turn on `disk`, or null once what it waits for has given
    nothing for `ms`: that disk, whoever has the turn on it, else those that take all of the sounds'
    turns. A disk given up is given up at once from then on, until it gives something. `work` can't
    be stopped: it keeps its turn. */
export async function unlessSilent<T>(
  disk: string,
  ms: number,
  work: () => Promise<T>,
): Promise<T | null> {
  const heard = () => (busy.has(disk) ? `disk ${steps.get(disk) ?? 0}` : `all ${allSteps}`);
  if (silent.get(disk) === heard()) return null;
  const working = work();
  const over = Promise.withResolvers<null>();
  let last = heard();
  let quiet = 0;
  const clock = setInterval(() => {
    const now = heard();
    quiet = now === last ? quiet + 1 : 0;
    last = now;
    if (quiet < PARTS) return;
    silent.set(disk, now);
    over.resolve(null);
  }, ms / PARTS);
  try {
    return await Promise.race([working, over.promise]);
  } finally {
    clearInterval(clock);
  }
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
    gave(disk);
    busy.delete(disk);
    if (sound) sounds--;
    startNext();
  }
}

/** Looks at each file of a project's load, in one turn for each disk (`on`). So a load waits for one
    read on a disk, not for one at each file. `limit`: the milliseconds after which a disk that gives
    nothing is given up (`unlessSilent`): its files are then not looked at. Left out: no end. */
export async function lookInTurn<T>(
  files: Iterable<T>,
  on: (file: T) => string,
  sound: boolean,
  look: (file: T) => Promise<void>,
  limit?: number,
): Promise<void> {
  let left = [...files];
  for (let [first] = left; first !== undefined; [first] = left) {
    const disk = on(first);
    let over = false;
    // asked anew after each: a look tells which disk its folder is on
    const next = () => (over ? undefined : left.find((file) => on(file) === disk));
    const lookAtAll = async () => {
      for (let file = next(); file !== undefined; file = next()) {
        const looked = file;
        await look(looked);
        left = left.filter((other) => other !== looked);
        gave(disk);
      }
      return true;
    };
    const turn = () => inTurn(disk, sound, lookAtAll, true);
    if (await (limit === undefined ? turn() : unlessSilent(disk, limit, turn))) continue;
    over = true;
    left = left.filter((file) => on(file) !== disk);
  }
}
