/**
 * A small ZIP writer. Entries are stored without compression, and it is plain code on purpose (no node:zlib): the browser
 * demo runs this server code where compression isn't available. It writes a stream, so a picture is only in memory while
 * it is sent. No ZIP64, so up to 65,534 files and 4 GB.
 */

export const MAX_ZIP_ENTRIES = 0xfffe;
export const MAX_ZIP_BYTES = 0xfffffffe;

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 as ZIP uses it. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Bytes already in memory, or a file read when its turn comes (`size` is what it was when the export started). */
export type ZipEntry = { name: string } & ({ bytes: Uint8Array } | { size: number; read: () => Promise<Uint8Array> });

const UTF8_NAMES = 0x0800;
const VERSION = 20; // 2.0

/** Header fields are little-endian 16 and 32 bit numbers. */
function header(fields: [size: 2 | 4, value: number][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

/** How large the ZIP will be. */
export function zipLength(entries: ZipEntry[]): number {
  const encoder = new TextEncoder();
  // Local header 30 and directory line 46, each followed by the name; 22 for the end record.
  return entries.reduce((n, e) => n + 30 + 46 + 2 * encoder.encode(e.name).length + ("bytes" in e ? e.bytes.length : e.size), 22);
}

/**
 * The ZIP file as a stream. `modified` is stamped on every entry (ZIP keeps local time, to 2 seconds). A file that can't
 * be read breaks the stream, and the directory at the end is only written after every entry, so a part never passes for
 * the whole.
 */
export function zipStream(entries: ZipEntry[], modified = new Date()): ReadableStream<Uint8Array> {
  const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
  const date = (Math.max(0, modified.getFullYear() - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate();
  const encoder = new TextEncoder();
  const directory: Uint8Array[] = [];
  let next = 0;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const entry = entries[next];
      if (entry) {
        const name = encoder.encode(entry.name);
        const data = "bytes" in entry ? entry.bytes : await entry.read();
        // The same run of fields sits in the local header and in the directory: flags, method (0 = stored), time, date, sizes.
        const common: [2 | 4, number][] = [[2, UTF8_NAMES], [2, 0], [2, time], [2, date], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
        const local = header([[4, 0x04034b50], [2, VERSION], ...common]);
        directory.push(header([[4, 0x02014b50], [2, VERSION], [2, VERSION], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
        for (const part of [local, name, data]) controller.enqueue(part);
        offset += local.length + name.length + data.length;
        next++;
        return;
      }
      const directorySize = directory.reduce((n, p) => n + p.length, 0);
      for (const part of directory) controller.enqueue(part);
      controller.enqueue(header([[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, directorySize], [4, offset], [2, 0]]));
      controller.close();
    },
  });
}
