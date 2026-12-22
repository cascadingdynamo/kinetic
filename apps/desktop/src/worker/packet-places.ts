/**
 * Where the sound of each packet of a file belongs, to the sample. A file gives a packet's time in
 * steps of its own, often milliseconds, so the times say 21, 43, 64 where the packets follow each
 * other without a pause. Others were noted as the sound came in, some milliseconds early or late, or
 * by a clock that runs a little faster. Taken as they are, samples would be lost or heard twice.
 */
import type { EncodedPacket, EncodedPacketSink } from "mediabunny";

/** How much more or less than a packet may lie between two times, beyond the file's own steps:
    times copied from milliseconds, each up to 2 ms early or late. */
const SLOPPY_SECONDS = 0.005;

/**
 * The packets are gone through from the first one on, so the answer is the same for whoever asks.
 * One follows the last without a jump unless their times say that there is a pause, or an overlap,
 * of more than sloppy times explain. `step`: the file's own, in seconds. `late`: the samples by
 * which what comes out of the decoder is later than the times say.
 *
 * Without a pause, times that run away from the sound (each packet of 21.3 ms "lasts 21") don't
 * move it: no click is worth being on time. The next pause takes up what it can of the difference.
 */
export function packetPlaces(
  sink: EncodedPacketSink,
  rate: number,
  length: number,
  step: number,
  late: number,
) {
  const slack = Math.min((step + SLOPPY_SECONDS) * rate + 1, length / 2 - 1);
  /** Packets from which on times and places run alike, to less than half a packet: `times` in
      seconds, `starts` in samples. */
  const times: number[] = [];
  const starts: number[] = [];
  /** How many packets come before each of those. */
  const counts: number[] = [];
  let count = 0;
  let last: EncodedPacket | null = null;
  /** The place of `last`. */
  let place = -Infinity;
  let atEnd = false;
  let walking = Promise.resolve();

  /** The row that the packet at `time` is in, and how many packets into it. */
  const find = (time: number): [row: number, packets: number] => {
    const row = Math.max(
      0,
      times.findLastIndex((t) => t <= time),
    );
    return [row, Math.round(((time - (times[row] ?? 0)) * rate) / length)];
  };
  const of = (time: number): number => {
    const [row, packets] = find(time);
    return (starts[row] ?? 0) + packets * length;
  };
  async function walk(until: number): Promise<void> {
    while (!atEnd && place < until) {
      const next: EncodedPacket | null = last
        ? await sink.getNextPacket(last, { metadataOnly: true })
        : await sink.getFirstPacket({ metadataOnly: true });
      atEnd = next === null;
      if (!next) return;
      const said = Math.round(next.timestamp * rate - late);
      const end = place + length;
      if (last) {
        const pause = Math.round((next.timestamp - last.timestamp) * rate) - length;
        // what was late stays so, rather than lose sound
        place = Math.abs(pause) <= slack ? end : Math.max(said, end + Math.min(pause, 0));
      } else place = said;
      last = next;
      count++;
      // after a pause a new row begins, so that packets can be counted
      if (place === end && of(next.timestamp) === place) continue;
      times.push(next.timestamp);
      starts.push(place);
      counts.push(count - 1);
    }
  }
  return {
    /** To be awaited before the others are asked for places up to `until`. */
    upTo(until: number): Promise<void> {
      const done = walking.then(() => walk(until));
      // an error is for who asked: what comes before it stays known
      walking = done.catch(() => {});
      return done;
    },
    /** Whether a packet begins at `until` or later. To be asked after `upTo(until)`. */
    reaches: (until: number) => place >= until,
    /** The place of the first sample of the packet at `time`. */
    of,
    /** A time (seconds) at which the packet that sounds at `place` has begun, or the one before it. */
    before(place: number): number {
      const row = Math.max(
        0,
        starts.findLastIndex((start) => start <= place),
      );
      const time = (times[row] ?? 0) + (place - (starts[row] ?? 0)) / rate;
      return Math.min(time, times[row + 1] ?? Infinity) - length / 2 / rate;
    },
    /** A time at which the packet `packets` before the one at `time` has begun, or the one before
        that. A pause between them doesn't count. */
    back(time: number, packets: number): number {
      const [from, into] = find(time);
      const n = (counts[from] ?? 0) + into - packets;
      const row = Math.max(
        0,
        counts.findLastIndex((c) => c <= n),
      );
      return (times[row] ?? 0) + ((n - (counts[row] ?? 0)) * length) / rate;
    },
  };
}
