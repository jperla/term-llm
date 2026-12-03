import { type FrameSize } from './capture-support';

type SizeCheck = (width: number, height: number) => void;
type RasterType = 'image/png' | 'image/jpeg' | 'image/webp';
export type RasterHeader = FrameSize & { type: RasterType };
export const maxSections = 4096;

export function malformed(): never {
  throw new Error('Invalid screenshot. Choose a static PNG, JPEG or WebP.');
}

export function animated(): never {
  throw new Error('Animated screenshots are not supported. Choose a static viewport crop.');
}

export function tag(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

export function hasPngSignature(view: DataView): boolean {
  return (
    view.byteLength >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a
  );
}

const pngDepths: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = -1;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return ~crc >>> 0;
}

// Inspect container structure and declared raster dimensions without inflating
// compressed pixels. The browser's decoder still has to accept the raster.
export function inspectPng(buffer: ArrayBuffer, checkSize: SizeCheck): RasterHeader {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 45 ||
    !hasPngSignature(view) ||
    view.getUint32(8) !== 13 ||
    tag(bytes, 12) !== 'IHDR'
  )
    malformed();
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  checkSize(width, height);
  const depth = bytes[24];
  const colour = bytes[25];
  if (!pngDepths[colour]?.includes(depth) || bytes[26] || bytes[27] || bytes[28] > 1) malformed();
  if (view.getUint32(29) !== crc32(bytes, 12, 29)) malformed();

  let palette = false;
  let data = false;
  let closedData = false;
  for (let p = 33, sections = 0; p + 12 <= bytes.length;) {
    if (++sections > maxSections) malformed();
    const length = view.getUint32(p);
    const kind = tag(bytes, p + 4);
    const crcAt = p + 8 + length;
    const end = crcAt + 4;
    if (end > bytes.length || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(kind)) malformed();
    if (view.getUint32(crcAt) !== crc32(bytes, p + 4, crcAt)) malformed();
    if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') animated();
    if (kind === 'IDAT') {
      if (closedData || (colour === 3 && !palette)) malformed();
      data ||= length > 0;
    } else if (kind === 'IEND') {
      if (!data || length || end !== bytes.length) malformed();
      return { type: 'image/png', width, height };
    } else {
      closedData ||= data;
      if (kind === 'PLTE') {
        if (
          palette ||
          data ||
          colour === 0 ||
          colour === 4 ||
          !length ||
          length % 3 ||
          length / 3 > (colour === 3 ? 2 ** depth : 256)
        )
          malformed();
        palette = true;
      } else if (kind[0] === kind[0].toUpperCase()) malformed(); // Unknown critical chunk, including a second IHDR.
    }
    p = end;
  }
  return malformed();
}
