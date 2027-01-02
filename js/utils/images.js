/**
 * Photos chosen from the user's device are resized in the browser and kept
 * as compact JPEG data URLs with the demonstration data. Nothing is uploaded.
 * In the Supabase phase this becomes an upload to a private Storage bucket.
 */

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

export class ImageError extends Error {}

/** Throws unless this is a photo the app can use. */
export function checkImageFile(file) {
  if (!file) throw new ImageError('No file selected.');
  if (!ACCEPTED.includes(file.type)) throw new ImageError('Choose a JPEG, PNG or WebP photo.');
  if (file.size > MAX_INPUT_BYTES) throw new ImageError('That photo is larger than 15 MB. Choose a smaller one.');
}

/** Read, downscale and re-encode an image file. Resolves to a data URL. */
export async function imageFileToDataUrl(file, { maxWidth = 1200, maxHeight = 900, quality = 0.72 } = {}) {
  checkImageFile(file);

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageError('This file could not be read as an image.');
  }
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // flatten transparent PNGs
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}
