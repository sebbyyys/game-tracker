export const ICON_SIZE = 128;
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

/** Checks the picture a person chose and turns it into a centred 128 by 128 PNG. Throws a plain message. */
export async function squareIcon(file: File): Promise<Blob> {
  const type = file.type || (file.name.toLowerCase().endsWith(".svg") ? "image/svg+xml" : "");
  if (!TYPES.includes(type)) throw new Error("Use a PNG, JPEG, WebP or SVG picture.");
  if (file.size > MAX_SOURCE_BYTES) throw new Error("That picture is larger than 2 MB. Use a smaller one.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error("That file couldn't be read as a picture.");
    }
    const vector = type === "image/svg+xml";
    // An SVG with no size of its own is drawn at the output size; its sharpness doesn't depend on the source size.
    const w = img.naturalWidth || (vector ? ICON_SIZE : 0);
    const h = img.naturalHeight || (vector ? ICON_SIZE : 0);
    if (!vector && (w < 32 || h < 32)) throw new Error("The picture is too small. It must be at least 32 by 32 pixels.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ICON_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't resize pictures.");
    ctx.imageSmoothingQuality = "high";
    const side = Math.min(w, h);
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!blob) throw new Error("Couldn't convert that picture.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
