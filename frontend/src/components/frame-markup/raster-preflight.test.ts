import { describe, expect, it } from 'vitest';
import { checkScreenshotSize, inspectScreenshot } from './screenshot-preflight';

// Small real, browser-decodable rasters. JPEG uses multiple progressive scans.
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAFElEQVR4nGPsVTNiwAaYsIrSSQIAiNkA8Z8AdeYAAAAASUVORK5CYII=';
const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAAGAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAADBf/aAAwDAQACEAMQAAABhAq3/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=';
const webp =
  'UklGRjgAAABXRUJQVlA4ICwAAABwAQCdASoIAAYAAUAmJaACdAFAAAD+9SdeWZwr2X/9CT//gk//4JP3AAAAAA==';
const losslessWebp = 'UklGRiIAAABXRUJQVlA4TBYAAAAvB0ABAAdQkzZWpv8BgCD8b5uI6H8I';
const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

function webpWithChunks(...chunks: Uint8Array[]): ArrayBuffer {
  const header = bytes(webp).subarray(0, 12);
  const result = new Uint8Array(12 + chunks.reduce((length, c) => length + c.length, 0));
  result.set(header);
  new DataView(result.buffer).setUint32(4, result.length - 8, true);
  let offset = 12;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result.buffer;
}

function vp8x(width: number, height: number, flags = 0): Uint8Array<ArrayBuffer> {
  const result = Uint8Array.of(86, 80, 56, 88, 10, 0, 0, 0, flags, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const view = new DataView(result.buffer);
  view.setUint16(12, width - 1, true);
  view.setUint16(15, height - 1, true);
  return result;
}

describe('static screenshot preflight', () => {
  it.each([
    ['image/png', png],
    ['image/jpeg', jpeg],
    ['image/webp', webp],
    ['image/webp', losslessWebp],
  ])('reads %s raster geometry without a decoder', (type, fixture) => {
    expect(inspectScreenshot(bytes(fixture).buffer)).toEqual({ type, width: 8, height: 6 });
  });

  it.each([
    [8193, 3000],
    [6000, 4000],
    [800, 99],
    [100, 801],
  ])('rejects oversized edges, area or narrow dimensions (%s × %s)', (width, height) => {
    const raster = bytes(png).buffer;
    const view = new DataView(raster);
    view.setUint32(16, width);
    view.setUint32(20, height);
    expect(() => inspectScreenshot(raster)).toThrow(/too large or narrow/);
  });

  it('includes exact permitted boundaries', () => {
    expect(() => checkScreenshotSize(8192, 1024)).not.toThrow();
    expect(() => checkScreenshotSize(4096, 4096)).not.toThrow();
  });

  it.each([png, jpeg, webp])(
    'rejects truncation without throwing a DataView bounds error',
    (fixture) => {
      const raster = bytes(fixture);
      for (let i = 0; i < raster.length; i++) {
        expect(() => inspectScreenshot(raster.buffer.slice(0, i))).toThrow(/Invalid screenshot/);
      }
    },
  );

  it('rejects active and unsupported formats as well as damaged PNG chunks', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(() => inspectScreenshot(svg.buffer)).toThrow(/static PNG, JPEG or WebP/);
    const damaged = bytes(png);
    damaged[43] ^= 1;
    expect(() => inspectScreenshot(damaged.buffer)).toThrow(/Invalid screenshot/);
  });

  it('refuses APNG rather than allowing a smaller first frame to hide animation', () => {
    const apng = new Uint8Array(bytes(png).byteLength + 20);
    apng.set(bytes(png).subarray(0, 33));
    // acTL payload: two frames, infinite loops, valid CRC.
    apng.set([0, 0, 0, 8, 97, 99, 84, 76, 0, 0, 0, 2, 0, 0, 0, 0, 243, 141, 147, 112], 33);
    apng.set(bytes(png).subarray(33), 53);
    expect(() => inspectScreenshot(apng.buffer)).toThrow(/Animated/);
  });

  it('inspects both extended WebP canvas and bitstream, refusing animation and multiple frames', () => {
    const frame = bytes(webp).subarray(12);
    expect(inspectScreenshot(webpWithChunks(vp8x(8, 6), frame))).toMatchObject({
      width: 8,
      height: 6,
    });
    expect(() => inspectScreenshot(webpWithChunks(vp8x(9, 6), frame))).toThrow(
      /Invalid screenshot/,
    );
    expect(() => inspectScreenshot(webpWithChunks(vp8x(8, 6, 2), frame))).toThrow(/Animated/);
    expect(() => inspectScreenshot(webpWithChunks(frame, frame))).toThrow(/Invalid screenshot/);
  });

  it('rejects trailing JPEG images instead of accepting just the first scan', () => {
    const original = bytes(jpeg);
    const concat = new Uint8Array(original.length * 2);
    concat.set(original);
    concat.set(original, original.length);
    expect(() => inspectScreenshot(concat.buffer)).toThrow(/Invalid screenshot/);
  });
});
