/**
 * Width and height of a picture, read from its header bytes only (no decoding). JPEG (with its EXIF rotation, as the
 * browser shows it), PNG, GIF, WebP and AVIF. Null when they can't be read.
 */
export interface ImageSize {
  width: number;
  height: number;
}

export function imageSize(b: Uint8Array): ImageSize | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  try {
    if (b[0] === 0x89 && text(1, 3) === "PNG" && text(12, 4) === "IHDR") return size(v.getUint32(16), v.getUint32(20));
    if (text(0, 4) === "GIF8") return size(v.getUint16(6, true), v.getUint16(8, true));
    if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b, v, size);
    if (text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
      const chunk = text(12, 4);
      if (chunk === "VP8X") return size(1 + u24(v, 24), 1 + u24(v, 27));
      if (chunk === "VP8L") {
        const bits = v.getUint32(21, true);
        return size(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
      }
      if (chunk === "VP8 ") return size(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
      return null;
    }
    if (text(4, 4) === "ftyp") {
      // AVIF: the largest "ispe" (image spatial extents) box; smaller ones are thumbnails or tiles.
      let best: ImageSize | null = null;
      for (let i = 8; i + 16 <= b.length; i++) {
        if (b[i] !== 0x69 || text(i, 4) !== "ispe") continue;
        const found = size(v.getUint32(i + 8), v.getUint32(i + 12));
        if (found && (!best || found.width * found.height > best.width * best.height)) best = found;
      }
      return best;
    }
  } catch {
    /* cut off or damaged: unknown */
  }
  return null;
}

const u24 = (v: DataView, at: number) => v.getUint16(at, true) + v.getUint8(at + 2) * 0x10000;

/** Walk the segments to the frame header; EXIF orientations 5 to 8 show the picture turned a quarter. */
function jpeg(b: Uint8Array, v: DataView, size: (w: number, h: number) => ImageSize | null): ImageSize | null {
  let turned = false;
  for (let at = 2; at + 4 <= b.length; ) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = v.getUint16(at + 2);
    if (marker === 0xe1 && String.fromCharCode(...b.subarray(at + 4, at + 8)) === "Exif") turned = exifTurned(v, at + 10);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = v.getUint16(at + 5);
      const width = v.getUint16(at + 7);
      return turned ? size(height, width) : size(width, height);
    }
    at += 2 + length;
  }
  return null;
}

function exifTurned(v: DataView, tiff: number): boolean {
  try {
    const little = v.getUint16(tiff) === 0x4949;
    const ifd = tiff + v.getUint32(tiff + 4, little);
    for (let i = 0, n = v.getUint16(ifd, little); i < n; i++) {
      const entry = ifd + 2 + i * 12;
      if (v.getUint16(entry, little) === 0x0112) return v.getUint16(entry + 8, little) >= 5;
    }
  } catch {
    /* damaged EXIF: as stored */
  }
  return false;
}
