import { loadPublishedVideo, publishedVideoType } from '../api/published-video';
import { writePendingBlob } from './clipboard-binary';

function canCopy(type: string) {
  try {
    return (
      !!navigator.clipboard?.write &&
      typeof ClipboardItem !== 'undefined' &&
      ClipboardItem.supports?.(type)
    );
  } catch {
    return false;
  }
}

function canShare(file: File) {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

/** Check the format locally; do not fetch or share the clip just to render an icon. */
export function videoFileAction(url: string, name = ''): 'copy' | 'share' | null {
  const type = publishedVideoType(url);
  if (!type) return null;
  if (canCopy(type)) return 'copy';
  if (
    typeof File === 'undefined' ||
    typeof navigator.canShare !== 'function' ||
    typeof navigator.share !== 'function'
  )
    return null;
  // Some browsers reject empty files. Use only a byte, the actual name and MIME
  // for the capability check; only the full original ever reaches share().
  return canShare(new File([new Uint8Array(1)], filename(name, type), { type })) ? 'share' : null;
}

function sharingUnavailable() {
  return new DOMException('Cannot share this video.', 'NotSupportedError');
}

/** Must be invoked directly in a click handler, not after a fetch or dynamic import. */
export async function copyVideoFile(url: string, signal?: AbortSignal): Promise<void> {
  const type = publishedVideoType(url);
  if (!type || !canCopy(type)) throw new Error('Video copying unavailable. Use Download instead.');
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await writePendingBlob(type, loadPublishedVideo(url, controller.signal));
  } finally {
    // A rejected write need not consume the item. Stop any remaining download.
    abort();
    signal?.removeEventListener('abort', abort);
  }
}

function filename(name: string, type: string) {
  const stem = name
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(mp4|webm)$/i, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '_')
    .slice(0, 80)
    .trim();
  return `${stem && !/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? stem : 'video'}.${type.slice(6)}`;
}

/** First click: prepare the original file. Never opens a share sheet automatically. */
export async function prepareVideoFile(
  url: string,
  name = '',
  signal?: AbortSignal,
): Promise<File> {
  const type = publishedVideoType(url);
  if (!type) throw new Error('Not a published video.');
  // No native file API: explain the fallback without downloading any bytes.
  if (
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function' ||
    typeof File === 'undefined'
  )
    throw sharingUnavailable();
  const data = await loadPublishedVideo(url, signal);
  const file = new File([data], filename(name, type), { type });
  if (!canShare(file)) throw sharingUnavailable();
  return file;
}

/** Second click: recheck the actual file and enter native share without yielding activation. */
export async function shareVideoFile(file: File): Promise<void> {
  if (!canShare(file)) throw sharingUnavailable();
  return navigator.share({ files: [file] });
}
