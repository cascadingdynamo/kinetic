/**
 * The time playback goes by, as pure rules: tests drive them without a sound card. While there is
 * sound, what is heard leads and the picture follows; otherwise the computer's clock does. All
 * times are ms.
 */

/** The longest that Play waits for its sounds and the output before the picture goes on. */
export const HOLD_MS = 250;
/** Heard time that stands still for this long: the output is lost. */
export const LOST_MS = 250;

/** The place in the output that was heard at `when` (performance.now()). */
export interface Heard {
  at: number;
  when: number;
}

/** What is heard now, from an output that tells it in steps; null while it stands still. */
export class HeardTime {
  private last: Heard | undefined;
  private moved = Number.NEGATIVE_INFINITY;

  /** The output starts anew: nothing is heard until it moves. */
  reset(standing?: Heard | null): void {
    this.last = standing ?? undefined;
    this.moved = Number.NEGATIVE_INFINITY;
  }

  read(now: number, heard: Heard | null): number | null {
    if (!heard) return null;
    if (heard.at !== this.last?.at) {
      // the first place it tells says nothing yet about whether it moves
      if (this.last !== undefined) this.moved = now;
      this.last = heard;
    }
    if (now - this.moved >= LOST_MS) return null;
    return heard.at + Math.min(Math.max(0, now - (this.last?.when ?? now)), LOST_MS);
  }
}

/** Time since playback was anchored. It never goes back, whoever leads. */
export class PlayClock {
  private reached = 0;
  private leads: "nobody" | "computer" | "sound" = "computer";
  /** Where the clock that leads stood at time 0; while nobody leads, when the waiting began. */
  private zero = 0;
  private hold = HOLD_MS;

  /** A new anchor. `wait`: time stands still until the sound leads, for at most `hold`. */
  start(now: number, wait: boolean, hold = HOLD_MS): void {
    this.hold = hold;
    this.reached = 0;
    this.zero = now;
    this.leads = wait ? "nobody" : "computer";
  }

  get waits(): boolean {
    return this.leads === "nobody";
  }

  get followsSound(): boolean {
    return this.leads === "sound";
  }

  /** The sound leads: `zero` is the place in the output that belongs to time 0. */
  followSound(zero: number): void {
    this.leads = "sound";
    this.zero = zero;
  }

  /** The computer's clock leads, on from the time reached. */
  followComputer(now: number): void {
    if (this.leads === "computer") return;
    this.leads = "computer";
    this.zero = now - this.reached;
  }

  read(now: number, heard: number | null): number {
    if (this.leads === "nobody" && now - this.zero >= this.hold) this.followComputer(now);
    if (this.leads === "sound" && heard === null) this.followComputer(now);
    if (this.leads === "computer") this.reached = Math.max(this.reached, now - this.zero);
    if (this.leads === "sound" && heard !== null)
      this.reached = Math.max(this.reached, heard - this.zero);
    return this.reached;
  }
}
