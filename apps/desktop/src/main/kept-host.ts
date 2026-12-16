/** One render host for everyone who asks: also while it starts, and a new one once it gave up. */
interface Host {
  readonly gaveUp: boolean;
  close(): Promise<void>;
}

export class KeptHost<T extends Host> {
  private starting: Promise<T> | undefined;
  /** The one that runs; none until the first has started. */
  host: T | undefined;

  constructor(private readonly start: () => Promise<T>) {}

  get(): Promise<T> {
    if (this.host?.gaveUp) {
      void this.close();
      this.starting = undefined;
    }
    this.starting ??= this.start().then(
      (host) => (this.host = host),
      (e: unknown) => {
        this.starting = undefined;
        throw e;
      },
    );
    return this.starting;
  }

  /** Closes the one that started. One still starting ends with the process. */
  async close(): Promise<void> {
    const { host } = this;
    this.host = undefined;
    await host?.close();
  }
}
