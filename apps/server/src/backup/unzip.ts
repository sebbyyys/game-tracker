/**
 * A small ZIP reader for restoring an export, also one that was unpacked and zipped again with a normal tool: the central
 * directory, stored and deflated entries, each CRC-checked and size-capped while it is unpacked. No ZIP64, no encryption.
 * Entry names are only ever compared with expected ones, never turned into paths.
 */
import { inflateRawSync } from "node:zlib";
import { ValidationError } from "../services/errors.ts";
import { crc32 } from "./zip.ts";

/** Everything unpacked from one ZIP, at most. */
export const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
export const MAX_BACKUP_JSON_BYTES = 256 * 1024 * 1024;

export interface Zip {
  has(name: string): boolean;
  names(): string[];
  /** The entry's bytes, or null when it is larger than `max`. Throws when the ZIP is damaged. */
  read(name: string, max: number): Uint8Array | null;
}

interface Entry {
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
}

export const looksLikeZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 0x03 && b[3] === 0x04) || (b[2] === 0x05 && b[3] === 0x06));

export function openZip(bytes: Uint8Array, label: string): Zip {
  const no = (why: string) => new ValidationError(`${why} Nothing was changed.`);
  const damaged = () => no(`"${label}" is damaged and can't be restored.`);
  const zip64 = () => no(`"${label}" is a ZIP64 file, which can't be restored. Unzip it, then zip it again the normal way.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);

  // The end record: the last 22 bytes, or further back when the ZIP has a comment.
  let end = -1;
  for (let at = bytes.length - 22; at >= 0 && at >= bytes.length - 22 - 0xffff; at--) {
    if (u32(at) === 0x06054b50 && u16(at + 20) === bytes.length - at - 22) {
      end = at;
      break;
    }
  }
  if (end < 0) throw damaged();
  const total = u16(end + 10);
  const directorySize = u32(end + 12);
  const directory = u32(end + 16);
  // Without ZIP64 the count can't pass 65,534, so the number of entries is capped too.
  if (total === 0xffff || directorySize === 0xffffffff || directory === 0xffffffff || (end >= 20 && u32(end - 20) === 0x07064b50)) throw zip64();
  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== total || directory + directorySize !== end) throw damaged();

  const entries = new Map<string, Entry>();
  const decoder = new TextDecoder();
  let at = directory;
  for (let i = 0; i < total; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw damaged();
    // Bit 0 and bit 6 are encryption, and so is method 99.
    if (u16(at + 8) & 0x41 || u16(at + 10) === 99) throw no(`"${label}" is password protected. Zip it again without a password.`);
    const entry: Entry = { method: u16(at + 10), crc: u32(at + 16), packed: u32(at + 20), size: u32(at + 24), offset: u32(at + 42) };
    if (entry.packed === 0xffffffff || entry.size === 0xffffffff || entry.offset === 0xffffffff) throw zip64();
    const nameEnd = at + 46 + u16(at + 28);
    const next = nameEnd + u16(at + 30) + u16(at + 32);
    if (next > end) throw damaged();
    // Some Windows tools write "\" between folders.
    const name = decoder.decode(bytes.subarray(at + 46, nameEnd)).replaceAll("\\", "/");
    if (!entries.has(name)) entries.set(name, entry);
    at = next;
  }
  if (at !== end) throw damaged();

  let unpacked = 0;
  const counted = new Set<Entry>();
  return {
    has: (name) => entries.has(name),
    names: () => [...entries.keys()],
    read(name, max) {
      const e = entries.get(name);
      if (!e || e.size > max) return null;
      if (e.method !== 0 && e.method !== 8) throw no(`"${label}" uses a kind of compression this app can't read. Zip it again the normal way.`);
      if (!counted.has(e)) {
        counted.add(e);
        unpacked += e.size;
        if (unpacked > MAX_UNPACKED_BYTES) throw no(`"${label}" unpacks to more than 512 MB.`);
      }
      if (e.offset + 30 > directory || u32(e.offset) !== 0x04034b50) throw damaged();
      const start = e.offset + 30 + u16(e.offset + 26) + u16(e.offset + 28);
      if (start + e.packed > directory) throw damaged();
      let data: Uint8Array = bytes.subarray(start, start + e.packed);
      if (e.method === 8) {
        try {
          // Stops as soon as the output passes the size the directory gives, so a bomb never unpacks.
          const out = inflateRawSync(data, { maxOutputLength: Math.max(1, e.size) });
          data = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
        } catch {
          throw damaged();
        }
      }
      if (data.length !== e.size || crc32(data) !== e.crc) throw damaged();
      return data;
    },
  };
}

/**
 * The backup inside a ZIP: the one file named game-tracker-backup-….json, at the top or in one folder. `prefix` is that
 * folder ("" for none), where the pictures folder is too.
 */
export function readBackupZip(bytes: Uint8Array, label: string): { zip: Zip; prefix: string; json: unknown } {
  const zip = openZip(bytes, label);
  const no = (why: string) => new ValidationError(`${why} Nothing was changed.`);
  const found = zip.names().filter((n) => /^(?:[^/]+\/)?game-tracker-backup-[^/]*\.json$/.test(n) && !n.startsWith("__MACOSX/"));
  if (found.length === 0) throw no(`"${label}" has no backup in it (a file named game-tracker-backup-<date>.json).`);
  if (found.length > 1) throw no(`"${label}" has more than one backup in it. Keep only one and zip it again.`);
  const name = found[0]!;
  const data = zip.read(name, MAX_BACKUP_JSON_BYTES);
  if (!data) throw no(`The backup inside "${label}" is larger than 256 MB.`);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw no(`The backup inside "${label}" isn't a valid JSON file.`);
  }
  return { zip, prefix: name.slice(0, name.lastIndexOf("/") + 1), json };
}
