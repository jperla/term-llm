import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  copyVideoFile,
  prepareVideoFile,
  shareVideoFile,
  videoFileAction,
} from './video-file-actions';

const base = `/chat/media/${'ab'.repeat(16)}`;
const mp4 = `${base}.mp4`;
const webm = `${base}.webm`;
const mp4Bytes = Uint8Array.of(0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0);
const webmBytes = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 119, 101, 98, 109);
class Item {
  static supports = vi.fn<(type: string) => boolean>();
  constructor(readonly data: Record<string, Promise<Blob>>) {}
}
const write = vi.fn(async (items: Item[]) => {
  await Promise.all(Object.values(items[0].data));
});
const share = vi.fn(async (_: ShareData) => {});
const canShare = vi.fn<(_: ShareData) => boolean>();
const fetchVideo = vi.fn<typeof fetch>();
function response(bytes = mp4Bytes, type = 'video/mp4', status = 200) {
  return new Response(bytes, { status, headers: { 'content-type': type } });
}

beforeEach(() => {
  vi.clearAllMocks();
  Item.supports.mockReturnValue(true);
  canShare.mockReturnValue(true);
  vi.stubGlobal('navigator', { clipboard: { write }, share, canShare });
  vi.stubGlobal('ClipboardItem', Item);
  vi.stubGlobal('fetch', fetchVideo);
});
afterEach(() => vi.unstubAllGlobals());

it('probes exact binary support without network or clipboard/share side effects', () => {
  Item.supports.mockImplementation((type) => type === 'video/mp4');
  expect(videoFileAction(mp4)).toBe('copy');
  expect(canShare).not.toHaveBeenCalled();
  expect(videoFileAction(webm, 'walk.webm')).toBe('share');
  expect(canShare.mock.lastCall?.[0].files?.[0]).toMatchObject({
    name: 'walk.webm',
    type: 'video/webm',
    size: 1,
  });
  vi.stubGlobal('ClipboardItem', class {});
  canShare.mockReturnValue(false);
  expect(videoFileAction(mp4)).toBeNull();
  expect(fetchVideo).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
});

it.each([`https://invalid.example${mp4}`, '/other.mp4', `${mp4}?download=x`, `${base}.png`])(
  'rejects non-published video %s before fetching',
  async (url) => {
    expect(videoFileAction(url)).toBeNull();
    await expect(copyVideoFile(url)).rejects.toThrow();
    await expect(prepareVideoFile(url)).rejects.toThrow();
    expect(fetchVideo).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  },
);

it.each([
  [mp4, 'video/mp4', mp4Bytes],
  [webm, 'video/webm', webmBytes],
] as const)(
  'writes during activation, with only the original bytes: %s',
  async (url, type, bytes) => {
    let reply!: (r: Response) => void;
    fetchVideo.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    const copying = copyVideoFile(url);
    expect(write).toHaveBeenCalledOnce();
    expect(fetchVideo).toHaveBeenCalledWith(
      new URL(url, location.href).href,
      expect.objectContaining({
        mode: 'same-origin',
        credentials: 'same-origin',
        redirect: 'error',
      }),
    );
    reply(response(bytes, type + '; codecs=test'));
    await copying;
    const data = write.mock.calls[0][0][0].data;
    expect(Object.keys(data)).toEqual([type]);
    const blob = await data[type];
    expect(blob.type).toBe(type);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  },
);

it('prepares a safely named file and only shares it during the second click', async () => {
  canShare.mockImplementation(({ files }) => Boolean(files?.[0].size));
  fetchVideo.mockResolvedValueOnce(response(webmBytes, 'video/webm'));
  const file = await prepareVideoFile(webm, '../folder\\demo\u202e.html');
  expect(file.name).toBe('demo__html.webm');
  expect(file.type).toBe('video/webm');
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(webmBytes);
  expect(share).not.toHaveBeenCalled();
  expect(canShare).toHaveBeenLastCalledWith({ files: [file] });
  const sharing = shareVideoFile(file);
  expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file] });
  await sharing;
  canShare.mockReturnValue(false);
  await expect(shareVideoFile(file)).rejects.toThrow();
  expect(share).toHaveBeenCalledTimes(1);
});

it('rejects preparation if the real file fails canShare', async () => {
  canShare.mockImplementation(({ files }) => files?.[0].size === 0);
  fetchVideo.mockResolvedValueOnce(response());
  await expect(prepareVideoFile(mp4)).rejects.toThrow('Cannot share');
  expect(share).not.toHaveBeenCalled();
});

it('hides Share without fetching if the browser lacks file sharing', async () => {
  vi.stubGlobal('navigator', {});
  expect(videoFileAction(mp4)).toBeNull();
  await expect(prepareVideoFile(mp4)).rejects.toMatchObject({ name: 'NotSupportedError' });
  expect(fetchVideo).not.toHaveBeenCalled();
});

it.each(['mime', 'container', 'partial', 'redirect', 'length', 'empty'])(
  'rejects a %s mismatch without opening share',
  async (failure) => {
    const r = response(
      failure === 'container' ? webmBytes : failure === 'empty' ? new Uint8Array() : mp4Bytes,
      failure === 'mime' ? 'video/webm' : 'video/mp4',
      failure === 'partial' ? 206 : 200,
    );
    if (failure === 'redirect') Object.defineProperty(r, 'redirected', { value: true });
    if (failure === 'length') r.headers.set('content-length', String(256 * 1024 * 1024 + 1));
    fetchVideo.mockResolvedValueOnce(r);
    await expect(prepareVideoFile(mp4)).rejects.toThrow();
    expect(share).not.toHaveBeenCalled();
  },
);

it('cancels an oversized stream without Content-Length instead of buffering it to completion', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  const body = new ReadableStream({
    pull(c) {
      c.enqueue(chunk);
    },
    cancel,
  });
  fetchVideo.mockResolvedValueOnce(
    new Response(body, { headers: { 'content-type': 'video/mp4' } }),
  );
  await expect(prepareVideoFile(mp4)).rejects.toThrow('256 MiB');
  expect(cancel).toHaveBeenCalledOnce();
});

it.each(['denied', 'caller', 'constructor'])(
  'aborts a pending copy download on %s',
  async (reason) => {
    const controller = new AbortController();
    let signal!: AbortSignal;
    fetchVideo.mockImplementationOnce(
      (_, init) =>
        new Promise((_, reject) => {
          signal = init!.signal!;
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    if (reason === 'denied') write.mockRejectedValueOnce(new Error('denied'));
    if (reason === 'constructor')
      vi.stubGlobal(
        'ClipboardItem',
        class {
          static supports = Item.supports;
          constructor() {
            throw new Error('constructor failed');
          }
        },
      );
    const copying = copyVideoFile(mp4, controller.signal);
    if (reason === 'caller') controller.abort();
    await expect(copying).rejects.toThrow();
    expect(signal.aborted).toBe(true);
    expect(share).not.toHaveBeenCalled();
  },
);
