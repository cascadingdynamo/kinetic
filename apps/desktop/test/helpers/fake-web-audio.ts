/**
 * As much of Web Audio as `blocksTo` uses, by the standard's rules: a source started late begins
 * with its first sample, the last `stop` of a source counts, and one that has ended stays ended.
 * What was rendered can't change any more; `line()` is that and what is still to come.
 */
import { SOUND_RATE } from "@kinetic/engine";

type Sides = [left: Float32Array, right: Float32Array];

class FakeSource {
  buffer: { sides: Sides } | null = null;
  onended: (() => void) | null = null;
  start_ = Number.POSITIVE_INFINITY;
  stop_ = Number.POSITIVE_INFINITY;
  ended = false;
  constructor(private readonly context: FakeWebAudio) {}
  connect(): void {}
  disconnect(): void {}
  start(when: number): void {
    this.start_ = Math.max(this.context.rendered, Math.round(when * SOUND_RATE));
  }
  stop(when: number): void {
    if (!this.ended) this.stop_ = Math.max(this.context.rendered, Math.ceil(when * SOUND_RATE));
  }
  /** Where it is over, as things stand. */
  end(): number {
    return Math.min(this.stop_, this.start_ + (this.buffer?.sides[0].length ?? 0));
  }
}

export class FakeWebAudio {
  readonly destination = {};
  /** Samples rendered so far. */
  rendered = 0;
  private readonly done: Sides;
  private sources: FakeSource[] = [];
  constructor(private readonly length: number) {
    this.done = [new Float32Array(length), new Float32Array(length)];
  }
  createGain() {
    return { connect() {} };
  }
  createBuffer(_channels: number, length: number) {
    const sides: Sides = [new Float32Array(length), new Float32Array(length)];
    return { sides, copyToChannel: (from: Float32Array, c: 0 | 1) => sides[c].set(from) };
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource(this);
    this.sources.push(source);
    return source;
  }
  /** Renders up to sample `to`. */
  advance(to: number): void {
    if (to <= this.rendered) return;
    this.render(this.done, to);
    this.rendered = to;
    for (const s of this.sources) {
      s.ended = s.end() <= to;
      if (s.ended) s.onended?.();
    }
    this.sources = this.sources.filter((s) => !s.ended);
  }
  /** What is heard in all, if nothing more happens. */
  line(): Sides {
    const all: Sides = [this.done[0].slice(), this.done[1].slice()];
    this.render(all, this.length);
    return all;
  }
  private render(into: Sides, to: number): void {
    for (const s of this.sources)
      for (const c of [0, 1] as const) {
        const [line, own] = [into[c], s.buffer?.sides[c]];
        if (!own) continue;
        const end = Math.min(to, s.end(), this.length);
        for (let i = Math.max(this.rendered, s.start_); i < end; i++)
          (line[i] as number) += own[i - s.start_] as number;
      }
  }
}
