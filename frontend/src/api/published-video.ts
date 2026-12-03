import { trustedPublishedMediaURL } from '../domain/published-media';

const limit = 256 * 1024 * 1024;

export function publishedVideoType(url: string) {
  if (!trustedPublishedMediaURL(url)) return null;
  if (/\.mp4$/i.test(url)) return 'video/mp4';
  if (/\.webm$/i.test(url)) return 'video/webm';
  return null;
}

export async function loadPublishedVideo(url: string, signal?: AbortSignal): Promise<Blob> {
  const type = publishedVideoType(url);
  if (!type) throw new Error('Not a published video.');
  signal?.throwIfAborted();
  const href = new URL(url, location.href).href;
  const response = await fetch(href, {
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    signal,
  });
  if (!response.body) throw new Error('Video data unavailable. Use Download instead.');
  const reader = response.body.getReader();
  try {
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== href) ||
      response.headers.has('Content-Range') ||
      response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== type
    )
      throw new Error('Unexpected video response.');
    const tooLarge = () => new Error('Video exceeds the 256 MiB limit. Use Download instead.');
    if (Number(response.headers.get('Content-Length')) > limit) throw tooLarge();
    let size = 0;
    const chunks: BlobPart[] = [];
    const header = new Uint8Array(8);
    while (true) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (size + value.byteLength > limit) throw tooLarge();
      if (size < header.length) header.set(value.subarray(0, header.length - size), size);
      size += value.byteLength;
      chunks.push(value);
    }
    // Publication validates the full container server-side. Sanity-check its signature
    // here too so a stale/mislabeled response isn't copied as the advertised type.
    const valid =
      type === 'video/mp4'
        ? size >= 16 && String.fromCharCode(...header.subarray(4)) === 'ftyp'
        : size > 4 && new DataView(header.buffer).getUint32(0) === 0x1a45dfa3;
    if (!valid) throw new Error('Unexpected video container.');
    return new Blob(chunks, { type });
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
