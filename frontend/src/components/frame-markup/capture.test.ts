import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureFrame, captureScreenshot, exportFrame } from './capture';
import { boundedFrameSize, maxPngBytes } from './capture-support';

const tinyPng =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAFElEQVR4nGPsVTNiwAaYsIrSSQIAiNkA8Z8AdeYAAAAASUVORK5CYII=';
const png = (length: number) => new Blob([new Uint8Array(length)], { type: 'image/png' });
const signal = () => new AbortController().signal;
const drawImage = vi.fn();
const getImageData = vi.fn();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    writable: true,
    value: async () => {},
  });
  drawImage.mockReset();
  getImageData.mockReset();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    getImageData,
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function imageSurface(): HTMLImageElement {
  const image = document.createElement('img');
  document.body.append(image);
  vi.spyOn(image, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(image, 'naturalWidth', 'get').mockReturnValue(2400);
  vi.spyOn(image, 'naturalHeight', 'get').mockReturnValue(1600);
  return image;
}

function videoSurface() {
  const video = document.createElement('video');
  document.body.append(video);
  let paused = false;
  const pause = vi.spyOn(video, 'pause').mockImplementation(() => {
    paused = true;
  });
  vi.spyOn(video, 'paused', 'get').mockImplementation(() => paused);
  vi.spyOn(video, 'videoWidth', 'get').mockReturnValue(1400);
  vi.spyOn(video, 'videoHeight', 'get').mockReturnValue(600);
  const seeking = vi.spyOn(video, 'seeking', 'get').mockReturnValue(true);
  const ready = vi.spyOn(video, 'readyState', 'get').mockReturnValue(1);
  video.currentTime = 3.24;
  return { video, pause, seeking, ready };
}

describe('bounded capture', () => {
  it.each([
    [320, 240, 320, 240],
    [6000, 100, 1536, 25],
    [2000, 2000, 1000, 1000],
    [8000, 1, 1536, 1],
    [400, 8000, 76, 1536],
  ])('bounds %s × %s to %s × %s without upscaling', (width, height, outWidth, outHeight) => {
    expect(boundedFrameSize(width, height)).toEqual({ width: outWidth, height: outHeight });
  });

  it.each([0, -1, 1.5, Infinity, NaN])('rejects invalid dimensions (%s)', (width) => {
    expect(() => boundedFrameSize(width, 200)).toThrow(/dimensions/);
  });

  it('uses decoded image pixels, ignores CSS size, and returns a safe source filename', async () => {
    const image = imageSurface();
    const decode = vi.spyOn(image, 'decode').mockResolvedValue(undefined);
    image.style.width = '30px';
    const { canvas, name } = await captureFrame(image, 'C:\\media\\North Head.webp', signal());
    expect(decode).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height, name]).toEqual([1224, 816, 'North-Head-marked.png']);
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0, 1224, 816);
  });

  it('reads a pixel to reject an origin-unclean canvas and releases it', async () => {
    const image = imageSurface();
    vi.spyOn(image, 'decode').mockResolvedValue(undefined);
    const create = vi.spyOn(document, 'createElement');
    getImageData.mockImplementation(() => {
      throw new DOMException('Tainted', 'SecurityError');
    });
    await expect(captureFrame(image, 'image', signal())).rejects.toThrow(/read the pixels/);
    const canvas = create.mock.results[0].value as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('rejects a source that changes during decode', async () => {
    const image = imageSurface();
    const decode = deferred<void>();
    vi.spyOn(image, 'decode').mockReturnValue(decode.promise);
    const capture = captureFrame(image, 'image', signal());
    image.srcset = '/other.svg';
    decode.resolve();
    await expect(capture).rejects.toThrow(/changed/);
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('pauses the actual player immediately, waits for its seek, and labels the frozen playhead', async () => {
    const { video, pause, seeking, ready } = videoSurface();
    video.preload = 'metadata';
    ready.mockReturnValue(2);
    vi.spyOn(video, 'duration', 'get').mockReturnValue(8);
    const capture = captureFrame(video, '/private/clips/north-head.mp4?token=hidden', signal());
    expect(pause).toHaveBeenCalledOnce();
    expect(video.preload).toBe('metadata');
    expect(drawImage).not.toHaveBeenCalled();
    video.dispatchEvent(new Event('loadeddata'));
    expect(drawImage).not.toHaveBeenCalled();
    seeking.mockReturnValue(false);
    video.dispatchEvent(new Event('seeked'));
    const frame = await capture;
    expect(frame.name).toBe('north-head_00m03s240-marked.png');
    expect(frame.frameCaption).toBe('Video frame at 00:03.240 of 00:08.000 — north-head.mp4');
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(video, 0, 0, 1400, 600);
    expect(video.paused).toBe(true);
  });

  it('decodes an unplayed metadata-only video without restarting or moving it', async () => {
    const { video, seeking, ready } = videoSurface();
    seeking.mockReturnValue(false);
    video.currentTime = 0;
    video.preload = 'metadata';
    const other = videoSurface().video;
    other.preload = 'metadata';
    const load = vi.spyOn(video, 'load');
    const play = vi.spyOn(video, 'play');
    const seek = vi.spyOn(video, 'currentTime', 'set');
    const capture = captureFrame(video, 'clip.mp4', signal());
    // Model a browser that delivers no frame data at all under metadata preload.
    expect(video.preload).toBe('auto');
    expect(other.preload).toBe('metadata');
    ready.mockReturnValue(2);
    video.dispatchEvent(new Event('loadeddata'));
    await expect(capture).resolves.toMatchObject({ name: 'clip_00m00s000-marked.png' });
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(video, 0, 0, 1400, 600);
    expect(video.preload).toBe('metadata');
    expect(video.paused).toBe(true);
    expect(load).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
  });

  it.each(['error', 'cancel', 'timeout'])('cleans up preload promotion on %s', async (outcome) => {
    vi.useFakeTimers();
    const { video, seeking } = videoSurface();
    seeking.mockReturnValue(false);
    if (outcome !== 'cancel') video.preload = 'metadata';
    const original = video.getAttribute('preload');
    const controller = new AbortController();
    const capture = captureFrame(video, 'clip.mp4', controller.signal);
    expect(video.getAttribute('preload')).toBe('auto');
    if (outcome === 'cancel') {
      controller.abort();
      await expect(capture).rejects.toMatchObject({ name: 'AbortError' });
    } else if (outcome === 'error') {
      video.dispatchEvent(new Event('error'));
      await expect(capture).rejects.toThrow(/screenshot/i);
    } else {
      vi.advanceTimersByTime(4000);
      await expect(capture).rejects.toThrow(/play.*pause.*screenshot/i);
    }
    expect(video.getAttribute('preload')).toBe(original);
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(3.24);
    expect(vi.getTimerCount()).toBe(0);
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('labels long playheads without inventing a duration for streams', async () => {
    const { video, seeking, ready } = videoSurface();
    seeking.mockReturnValue(false);
    ready.mockReturnValue(2);
    video.currentTime = 3661.5;
    vi.spyOn(video, 'duration', 'get').mockReturnValue(Infinity);
    const frame = await captureFrame(video, 'Concert', signal());
    expect(frame.frameCaption).toBe('Video frame at 1:01:01.500 — Concert');
  });

  it('rejects a superseded seek and removes wait listeners', async () => {
    const { video } = videoSurface();
    const currentTime = vi.spyOn(video, 'currentTime', 'get');
    const capture = captureFrame(video, 'north-head.mp4', signal());
    video.currentTime = 9;
    video.dispatchEvent(new Event('seeking'));
    await expect(capture).rejects.toThrow(/playhead changed/);
    currentTime.mockClear();
    video.dispatchEvent(new Event('seeked'));
    expect(currentTime).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('cancels an outstanding decode without waiting for or drawing its stale result', async () => {
    const image = imageSurface();
    const decode = deferred<void>();
    vi.spyOn(image, 'decode').mockReturnValue(decode.promise);
    const controller = new AbortController();
    const capture = captureFrame(image, 'image', controller.signal);
    controller.abort();
    await expect(capture).rejects.toMatchObject({ name: 'AbortError' });
    decode.resolve();
    await decode.promise;
    expect(drawImage).not.toHaveBeenCalled();
  });
});

describe('screenshot import', () => {
  it('rejects an oversized file without reading or decoding it', async () => {
    const file = new File([''], 'wide.png');
    vi.spyOn(file, 'size', 'get').mockReturnValue((8 << 20) + 1);
    const read = vi.spyOn(file, 'arrayBuffer');
    await expect(captureScreenshot(file, signal())).rejects.toThrow(/8 MiB/);
    expect(read).not.toHaveBeenCalled();
  });

  it('uses the sniffed type and revokes the blob URL even when decoded geometry disagrees', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:capture-test');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
    const width = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(10);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(6);
    const file = new File(
      [Uint8Array.from(atob(tinyPng), (char) => char.charCodeAt(0))],
      'capture.svg',
      { type: 'image/svg+xml' },
    );
    await expect(captureScreenshot(file, signal())).rejects.toThrow(/do not match/);
    expect(drawImage).not.toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:capture-test');
    expect(createObjectURL.mock.calls[0]).toEqual([expect.objectContaining({ type: 'image/png' })]);

    width.mockReturnValue(8);
    await expect(captureScreenshot(file, signal())).resolves.toMatchObject({
      name: 'capture-marked.png',
    });
  });
});

describe('PNG export', () => {
  function canvas() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1000;
    return canvas;
  }

  it('enforces the absolute budget, retries from the marked original, and releases scratch pixels', async () => {
    const source = canvas();
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((callback) => callback(png(maxPngBytes + 1)));
    encode.mockImplementationOnce((cb) => cb(png(maxPngBytes + 1)));
    encode.mockImplementationOnce((cb) => cb(png(maxPngBytes + 1)));
    encode.mockImplementationOnce((cb) => cb(png(950)));
    const result = await exportFrame(source, 'frame-marked.png', maxPngBytes * 2, signal());
    expect(result).toMatchObject({ name: 'frame-marked.png', size: 950, type: 'image/png' });
    expect(encode).toHaveBeenCalledTimes(3);
    expect(encode.mock.calls.every(([, type]) => type === 'image/png')).toBe(true);
    expect(drawImage.mock.calls).toEqual([
      [source, 0, 0, 800, 800],
      [source, 0, 0, 640, 640],
    ]);
    expect(encode.mock.contexts.slice(1)).toEqual([
      expect.objectContaining({ width: 0, height: 0 }),
      expect.objectContaining({ width: 0, height: 0 }),
    ]);
    expect([source.width, source.height]).toEqual([1000, 1000]);
  });

  it('enforces a stricter destination limit and never returns an oversized encode', async () => {
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) => cb(png(101)));
    await expect(exportFrame(canvas(), 'frame', 100, signal())).rejects.toThrow(/size limit/);
    expect(encode).toHaveBeenCalledTimes(4);
  });

  it('does not encode an invalid canvas or use an empty encoding', async () => {
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) => cb(null));
    const source = canvas();
    source.width = 1537;
    await expect(exportFrame(source, 'frame', maxPngBytes, signal())).rejects.toThrow(
      /pixel limits/,
    );
    expect(encode).not.toHaveBeenCalled();
    await expect(exportFrame(canvas(), 'frame', maxPngBytes, signal())).rejects.toThrow(
      /encoding failed/,
    );
  });

  it('drops a late encode callback on cancellation and releases only the scratch canvas', async () => {
    const source = canvas();
    const controller = new AbortController();
    const next = deferred<BlobCallback>();
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob');
    encode
      .mockImplementationOnce((cb) => cb(png(101)))
      .mockImplementationOnce((cb) => next.resolve(cb));
    const result = exportFrame(source, 'frame', 100, controller.signal);
    const late = await next.promise;
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    late(png(90));
    expect(encode.mock.contexts[1]).toMatchObject({ width: 0, height: 0 });
    expect(source.width).toBe(1000);
  });
});
