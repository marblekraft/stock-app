import sharp from 'sharp';

export async function processPhoto(buffer) {
  const original = await sharp(buffer, { failOn: 'error' })
    .rotate()
    .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
  const metadata = await sharp(original).metadata();
  const preview = await sharp(original)
    .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer();
  return {
    original,
    preview,
    w: metadata.width || 3,
    h: metadata.height || 4,
  };
}
