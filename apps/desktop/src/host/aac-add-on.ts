/**
 * What `@mediabunny/aac-encoder` gets as its "mediabunny" (`AAC_ADD_ON` in build-defines.mjs). A
 * registered encoder takes every sound of the page, also where the computer's own one works, and
 * can't be taken back. So it says yes only to the settings that `chooseAddOn` was given.
 */
import { type AudioCodec, type CustomAudioEncoder, registerEncoder as register } from "mediabunny";

export { CustomAudioEncoder, EncodedPacket, Logging } from "mediabunny";

// its worker: a file beside the page, as the page's policy and the encoder's licence want it
Object.assign(globalThis, {
  [Symbol.for("@mediabunny/aac-encoder:workerUrl")]: "mediabunny-aac-encoder.worker.js",
});

const wanted = new WeakSet<AudioEncoderConfig>();
/** Encodes the sound with exactly this settings object by the add-on. */
export const chooseAddOn = (config: AudioEncoderConfig) => void wanted.add(config);

export function registerEncoder(Encoder: typeof CustomAudioEncoder) {
  abstract class WhereWanted extends Encoder {
    static override supports(codec: AudioCodec, config: AudioEncoderConfig) {
      return wanted.has(config) && Encoder.supports(codec, config);
    }
  }
  register(WhereWanted);
}
