import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { Markdown } from './Markdown';
import {
  copyVideoFile,
  prepareVideoFile,
  shareVideoFile,
  videoFileAction,
} from '../platform/video-file-actions';

vi.mock('../platform/video-file-actions', () => ({
  videoFileAction: vi.fn(),
  copyVideoFile: vi.fn(),
  prepareVideoFile: vi.fn(),
  shareVideoFile: vi.fn(),
}));
const ref = 'a'.repeat(32);
const url = `/ui/media/${ref}.mp4`;
const resolveMedia = () => ({ type: 'video' as const, url, name: 'walk.mp4' });
const value = `![Walk](term-llm-media://${ref})`;
afterEach(() => vi.resetAllMocks());

it('keeps the same copy button and player through finalization, and reports a denied copy honestly', async () => {
  vi.mocked(videoFileAction).mockReturnValue('copy');
  vi.mocked(copyVideoFile)
    .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    .mockResolvedValueOnce();
  const { container, rerender } = render(
    <Markdown value={value} resolveMedia={resolveMedia} streaming />,
  );
  const player = container.querySelector('video')!;
  player.currentTime = 1.75;
  const copy = await screen.findByRole('button', { name: 'Copy video' });
  expect(copyVideoFile).not.toHaveBeenCalled();
  rerender(<Markdown value={value} resolveMedia={resolveMedia} />);
  expect(screen.getByRole('button', { name: 'Copy video' })).toBe(copy);
  fireEvent.click(copy);
  expect(await screen.findByText('Couldn’t copy video. Try Download.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Download video' })).toBeVisible();
  fireEvent.click(copy);
  expect(await screen.findByText('Video copied')).toBeVisible();
  expect(container.querySelector('video')).toBe(player);
  expect(player.currentTime).toBe(1.75);
});

it('aborts a pending file preparation when the video disappears and never shares it automatically', async () => {
  vi.mocked(videoFileAction).mockReturnValue('share');
  let finish!: (file: File) => void;
  vi.mocked(prepareVideoFile).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { unmount } = render(<Markdown value={value} resolveMedia={resolveMedia} />);
  const share = await screen.findByRole('button', { name: 'Share video' });
  share.focus();
  fireEvent.click(share);
  fireEvent.click(share);
  expect(share).toHaveFocus();
  expect(prepareVideoFile).toHaveBeenCalledTimes(1);
  const [source, name, signal] = vi.mocked(prepareVideoFile).mock.calls[0];
  expect(source).toBe(new URL(url, location.href).href);
  expect(name).toBe('walk.mp4');
  unmount();
  await waitFor(() => expect(signal?.aborted).toBe(true));
  finish(new File([], name!));
  expect(shareVideoFile).not.toHaveBeenCalled();
});
