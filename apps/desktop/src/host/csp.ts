/**
 * Content Security Policy of the render host page and its worker (sent as a response header by
 * the custom scheme and repeated in host.html's meta tag). No remote scripts, no network at all.
 */
export const RENDER_HOST_CSP =
  "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; " +
  "img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'none'";
