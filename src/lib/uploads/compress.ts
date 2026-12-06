export const MAX_EDGE = 1600;
const QUALITY = 0.8;

export function planResize(w: number, h: number, max = MAX_EDGE): { w: number; h: number; scale: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * scale), h: Math.round(h * scale), scale };
}

/** Formats every mobile browser can decode onto a canvas. HEIC is not one of them. */
export function shouldCompress(type: string): boolean {
  return type === "image/jpeg" || type === "image/png" || type === "image/webp";
}

/**
 * Shrinks a phone photo to ≤1600 px JPEG before upload (saves mobile data; still
 * sharp enough for handwriting OCR). Returns the original file whenever the browser
 * can't decode it or the result isn't smaller. Browser-only.
 */
export async function compressImage(file: File): Promise<File> {
  if (!shouldCompress(file.type) || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  const { w, h } = planResize(bitmap.width, bitmap.height);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: QUALITY });
  if (blob.size >= file.size) return file;
  const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
}
