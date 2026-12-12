/** Yield to input and painting between undo plan slices. The N3 test wraps this boundary to
    time the work on both sides independently of how long the timer takes to run (#314). */
export const nextTurn = () => new Promise<void>((done) => setTimeout(done, 0));
