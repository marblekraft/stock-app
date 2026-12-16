// Shrinks a photo on the phone before it is saved: longest side 2000 px, WebP.
// Re-drawing the picture also drops hidden data such as the location.
export async function shrink(file, max = 2000) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(file);
  }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/webp', 0.82));
  if (!blob) throw new Error('Could not encode photo');
  return { blob, w, h, url: URL.createObjectURL(blob) };
}
