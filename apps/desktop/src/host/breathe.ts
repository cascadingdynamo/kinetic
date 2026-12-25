/** Lets the page live during long work: main must hear its heartbeat, and it must hear a cancel.
    Await the answer often: every 100 ms it waits a turn of the page, and then it is true. */
export function breather(signal: AbortSignal): () => Promise<boolean> {
  let rested = performance.now();
  return async () => {
    if (performance.now() - rested < 100) return false;
    await new Promise((done) => setTimeout(done));
    signal.throwIfAborted();
    rested = performance.now();
    return true;
  };
}
