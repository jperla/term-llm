import { awaitCapture, boundedFrameSize, drawFrame, validSize } from './capture-support';
import { type RasterHeader } from './raster-preflight';

/** Only called with local bytes that have passed container and raster preflight. */
export async function drawLocalRaster(
  blob: Blob,
  header: RasterHeader,
  doc: Document,
  signal: AbortSignal,
  checkCurrent?: (width: number, height: number) => void,
): Promise<HTMLCanvasElement> {
  signal.throwIfAborted();
  const image = doc.createElement('img');
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await awaitCapture(image.decode(), signal, 'Could not decode the screenshot in time.');
    signal.throwIfAborted();
    const { naturalWidth: w, naturalHeight: h } = image;
    // The browser may apply EXIF orientation. A quarter turn only swaps the
    // two preflighted axes; reject any other discrepancy before drawing.
    const dimensionsMatch = w === header.width && h === header.height;
    const transposed = w === header.height && h === header.width;
    if (!validSize(w, h) || (!dimensionsMatch && !transposed))
      throw new Error('Decoded screenshot dimensions do not match its header.');
    checkCurrent?.(w, h);
    return drawFrame(image, boundedFrameSize(w, h), doc);
  } finally {
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
