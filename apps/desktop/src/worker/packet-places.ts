/**
 * Where the sound of each packet of a file belongs, to the sample. A file gives a packet's time in
 * steps of its own, often milliseconds, so the times say 21, 43, 64 where the packets follow each
 * other without a pause. Taken as they are, samples would be lost or heard twice.
 */
import type { EncodedPacket, EncodedPacketSink } from "mediabunny";

/** Other containers count in milliseconds, and a file made from one keeps their steps. */
const COARSE = 0.001;

/**
 * The packets are gone through from the first one on, so the answer is the same for whoever asks.
 * As long as their times fit whole packets of `length` samples, they follow each other or leave out
 * whole packets. One that is off by more than the rounding can explain starts a new row: there is a
 * pause, or an overlap. `step`: the file's own, in seconds.
 */
export function packetPlaces(sink: EncodedPacketSink, rate: number, length: number, step: number) {
  const slack = Math.min(Math.max(step, COARSE) * rate + 1, length / 2 - 1);
  /** The time of the first packet of each row. */
  const rows: number[] = [];
  let last: EncodedPacket | null = null;
  let atEnd = false;
  let walking = Promise.resolve();

  const inRow = (row: number, time: number) => {
    const start = Math.round(row * rate);
    return start + Math.round((time * rate - start) / length) * length;
  };
  async function walk(until: number): Promise<void> {
    while (!atEnd && (last === null || last.timestamp <= until)) {
      const next: EncodedPacket | null = last
        ? await sink.getNextPacket(last, { metadataOnly: true })
        : await sink.getFirstPacket({ metadataOnly: true });
      atEnd = next === null;
      if (!next) return;
      last = next;
      const row = rows.at(-1);
      if (row === undefined || Math.abs(next.timestamp * rate - inRow(row, next.timestamp)) > slack)
        rows.push(next.timestamp);
    }
  }
  return {
    /** How far from its place a packet's time may be, in seconds. */
    slack: slack / rate,
    /** To be awaited before `of` is asked for times up to `until` (seconds). */
    upTo(until: number): Promise<void> {
      const done = walking.then(() => walk(until));
      // an error is for who asked: what comes before it stays known
      walking = done.catch(() => {});
      return done;
    },
    /** The place of the first sample of the packet at `time`. */
    of: (time: number): number => inRow(rows.findLast((row) => row <= time) ?? time, time),
  };
}
