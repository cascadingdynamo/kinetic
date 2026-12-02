/**
 * The G command's way to the Preview's frame number: the transport listens while it is on
 * screen and opens its editor in place. With no Preview on screen the request does nothing (a
 * hidden Preview is revealed once drag-and-dock lands, #29).
 */
let listener: (() => void) | null = null;

/** The transport registers here while mounted; returns a function that stops listening. */
export function onFrameEditRequest(l: () => void): () => void {
  listener = l;
  return () => {
    if (listener === l) listener = null;
  };
}

/** Opens the frame editor; false when no Preview is on screen to open it in. */
export function requestFrameEdit(): boolean {
  if (!listener) return false;
  listener();
  return true;
}
