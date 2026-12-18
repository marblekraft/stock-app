// Shrinks a photo on the phone before it is saved: longest side 2000 px, WebP.
// Re-drawing the picture also drops hidden data such as the location.
const isHeic = (file) => /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);

async function decodeHeic(file) {
  try {
    const { default: convert } = await import('heic-convert/browser');
    const buffer = new Uint8Array(await file.arrayBuffer());
    const converted = await convert({ buffer, format: 'JPEG', quality: 0.92 });
    return new Blob([converted], { type: 'image/jpeg' });
  } catch (error) {
    const reason = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message
      : String(error);
    throw new Error(`Could not convert HEIC photo. Save it as JPEG and try again. ${reason}`);
  }
}

export async function shrink(file, max = 2000) {
  const heic = isHeic(file);
  const source = heic ? await decodeHeic(file) : file;
  let bmp;
  try {
    bmp = await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(source);
  }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const context = c.getContext('2d');
  if (!context) {
    bmp.close?.();
    throw new Error('Could not prepare the photo for upload.');
  }
  context.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/webp', 0.82));
  if (!blob) throw new Error('Could not encode photo');
  return { blob, w, h, url: URL.createObjectURL(blob) };
}
