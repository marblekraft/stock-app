// Shrinks a photo on the phone before it is saved: longest side 2000 px, WebP.
// Re-drawing the picture also drops hidden data such as the location.
const isHeic = (file) => /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);

async function decodeHeic(file) {
  try {
    const { default: heic2any } = await import('heic2any');
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    return Array.isArray(converted) ? converted[0] : converted;
  } catch (error) {
    const reason = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message
      : String(error);
    if (error?.code === 1 && reason.includes('already browser readable')) return file;
    throw new Error(`Could not convert HEIC photo. Save it as JPEG and try again. ${reason}`);
  }
}

export async function shrink(file, max = 2000, allowServerConversion = false) {
  const heic = isHeic(file);
  try {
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
    if (!context) throw new Error('Could not prepare the photo for upload.');
    context.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/webp', 0.82));
    if (!blob) throw new Error('Could not encode photo');
    return { blob, w, h, url: URL.createObjectURL(blob) };
  } catch (error) {
    if (heic && allowServerConversion) {
      return { blob: file, w: 0, h: 0, url: '', fileName: file.name, needsServerConversion: true };
    }
    throw error;
  }
}
