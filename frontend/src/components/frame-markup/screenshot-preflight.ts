// Manual screenshot admission is needed only after the user picks a file.
import { type FrameSize, validSize } from './capture-support';
import {
  animated,
  hasPngSignature,
  inspectPng,
  malformed,
  maxSections,
  tag,
  type RasterHeader,
} from './raster-preflight';

export const maxScreenshotBytes = 8 << 20;

export function checkScreenshotSize(width: number, height: number): void {
  if (!validSize(width, height)) malformed();
  if (
    Math.max(width, height) > 8192 ||
    width * height > 16_777_216 ||
    width > 8 * height ||
    height > 8 * width
  )
    throw new Error('Screenshot is too large or narrow. Choose a viewport crop.');
}

// Skip a scan's entropy-coded bytes without treating stuffed FFs or restart
// markers as new segments. Progressive images can have several scans.
function jpegScanEnd(bytes: Uint8Array, start: number): number {
  for (let p = start; p + 1 < bytes.length;) {
    if (bytes[p++] !== 255) continue;
    const markerStart = p - 1;
    while (bytes[p] === 255) p++;
    const marker = bytes[p++];
    if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) {
      if (markerStart === start) malformed(); // Empty scan.
      return markerStart;
    }
  }
  return malformed();
}

function inspectJpeg(bytes: Uint8Array, view: DataView): RasterHeader {
  let frame: FrameSize | undefined;
  let scanned = false;
  for (let p = 2, sections = 0; p + 2 <= bytes.length;) {
    if (++sections > maxSections || bytes[p++] !== 255) malformed();
    while (bytes[p] === 255) p++;
    const marker = bytes[p++];
    if (marker === 0xd9) {
      // No appended image (MPO), padding, or unchecked second frame.
      if (!frame || !scanned || p !== bytes.length) malformed();
      return { type: 'image/jpeg', ...frame };
    }
    if (p + 2 > bytes.length) malformed();
    const length = view.getUint16(p);
    const end = p + length;
    if (length < 2 || end > bytes.length) malformed();
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || length < 11 || bytes[p + 2] !== 8 || length !== 8 + 3 * bytes[p + 7])
        malformed();
      const width = view.getUint16(p + 5);
      const height = view.getUint16(p + 3);
      checkScreenshotSize(width, height);
      frame = { width, height };
    } else if (marker === 0xda) {
      if (!frame || length < 8 || length !== 6 + 2 * bytes[p + 2]) malformed();
      scanned = true;
      p = jpegScanEnd(bytes, end);
      continue;
    } else if (marker >= 0xe0 && marker <= 0xef) {
      if (marker === 0xe2 && length >= 6 && tag(bytes, p + 2) === 'MPF\0') animated();
    } else if (marker !== 0xc4 && marker !== 0xdb && marker !== 0xdd && marker !== 0xfe) {
      // Reject DNL, other SOFs, and extensions that could alter the raster.
      malformed();
    }
    p = end;
  }
  return malformed();
}

function uint24(bytes: Uint8Array, p: number): number {
  return bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
}

function inspectWebP(bytes: Uint8Array, view: DataView): RasterHeader {
  if (view.getUint32(4, true) !== bytes.length - 8) malformed();
  let canvas: FrameSize | undefined;
  let frame: FrameSize | undefined;
  for (let p = 12, sections = 0; p < bytes.length;) {
    if (++sections > maxSections || p + 8 > bytes.length) malformed();
    const kind = tag(bytes, p);
    const length = view.getUint32(p + 4, true);
    const start = p + 8;
    const end = start + length;
    p = end + (length % 2);
    if (p > bytes.length || (length % 2 && bytes[end])) malformed();
    if (kind === 'ANIM' || kind === 'ANMF') animated();
    if (kind === 'VP8X') {
      if (start !== 20 || length !== 10 || bytes[start] & 0xc1 || uint24(bytes, start + 1))
        malformed();
      if (bytes[start] & 2) animated();
      const width = 1 + uint24(bytes, start + 4);
      const height = 1 + uint24(bytes, start + 7);
      checkScreenshotSize(width, height);
      canvas = { width, height };
      continue;
    }
    let width: number;
    let height: number;
    if (kind === 'VP8 ') {
      if (length <= 10 || bytes[start] & 1 || uint24(bytes, start + 3) !== 0x2a019d) malformed();
      width = view.getUint16(start + 6, true) & 0x3fff;
      height = view.getUint16(start + 8, true) & 0x3fff;
    } else if (kind === 'VP8L') {
      if (length <= 5 || bytes[start] !== 47 || bytes[start + 4] >> 5) malformed();
      const bits = view.getUint32(start + 1, true);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    } else continue;
    checkScreenshotSize(width, height);
    if (frame || (canvas && (canvas.width !== width || canvas.height !== height))) malformed();
    frame = { width, height };
  }
  if (!frame) malformed();
  return { type: 'image/webp', ...frame };
}

export function inspectScreenshot(buffer: ArrayBuffer): RasterHeader {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length > maxScreenshotBytes) throw new Error('Choose a screenshot of at most 8 MiB.');
  if (hasPngSignature(view)) return inspectPng(buffer, checkScreenshotSize);
  if (bytes[0] === 255 && bytes[1] === 216) return inspectJpeg(bytes, view);
  if (bytes.length >= 20 && tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WEBP')
    return inspectWebP(bytes, view);
  return malformed();
}
