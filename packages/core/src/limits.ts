/** The largest file Restore takes (an export ZIP with its pictures can be large). Other uploads stop at 25 MB. */
export const MAX_RESTORE_BYTES = 300 * 1024 * 1024;
export const RESTORE_TOO_LARGE =
  "That file is larger than 300 MB. Unzip it, copy its pictures into data/art on the server, then restore the .json inside (see docs/deploy.md).";
