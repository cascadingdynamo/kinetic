/** The worker that opens and decodes one sound file. It has no code of a project's: only ours. */
import { type SoundPort, serveSound } from "./sound-decoder.js";

serveSound(self as unknown as SoundPort);
