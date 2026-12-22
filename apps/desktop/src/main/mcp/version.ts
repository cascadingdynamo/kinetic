declare const __APP_VERSION__: string | undefined;

/** The version of this Kinetic, as an agent is told it: in the handshake and by `find`. */
export const VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev";
