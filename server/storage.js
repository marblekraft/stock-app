const CACHE_SECONDS = '31536000';

function config() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'product-images';
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for image storage');
  }
  return { url, key, bucket };
}

function objectPath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function headers(key, contentType) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': contentType,
  };
}

async function errorDetail(response) {
  if (response.headers.get('content-type')?.includes('json')) return response.text();
  return response.statusText || 'Non-JSON error response';
}

export function storageOrigin() {
  const value = process.env.SUPABASE_URL;
  return value ? new URL(value).origin : null;
}

export function publicObjectUrl(path) {
  const { url, bucket } = config();
  return `${url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath(path)}`;
}

export function publicObjectPath(value) {
  const { url, bucket } = config();
  const base = new URL(url);
  const image = new URL(value);
  const prefix = `/storage/v1/object/public/${encodeURIComponent(bucket)}/`;
  if (image.origin !== base.origin || !image.pathname.startsWith(prefix)) return null;
  return image.pathname.slice(prefix.length).split('/').map(decodeURIComponent).join('/');
}

export async function uploadPublicImage(path, data) {
  const { url, key, bucket } = config();
  const response = await fetch(
    `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath(path)}`,
    {
      method: 'POST',
      headers: {
        ...headers(key, 'image/webp'),
        'Cache-Control': `max-age=${CACHE_SECONDS}`,
        'x-upsert': 'true',
      },
      body: data,
    }
  );
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`Supabase Storage upload failed (${response.status}): ${detail}`);
  }
  return publicObjectUrl(path);
}

export async function deletePublicImages(paths) {
  if (!paths.length) return;
  const { url, key, bucket } = config();
  const response = await fetch(
    `${url}/storage/v1/object/${encodeURIComponent(bucket)}`,
    {
      method: 'DELETE',
      headers: {
        ...headers(key, 'application/json'),
      },
      body: JSON.stringify({ prefixes: paths }),
    }
  );
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`Supabase Storage delete failed (${response.status}): ${detail}`);
  }
}
