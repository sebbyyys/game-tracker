/** Compression is never used: the bridge sends no accept-encoding, and there are no backup files or restores. */
const off = (): never => {
  throw new Error("Compression isn't available in the demo.");
};
export const constants = { BROTLI_PARAM_QUALITY: 1, BROTLI_PARAM_SIZE_HINT: 5 };
export const brotliCompress = off;
export const gzip = off;
export const gzipSync = off;
export const gunzipSync = off;
export const brotliCompressSync = off;
export const inflateRawSync = off;
