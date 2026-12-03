import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { copyImage } from '../platform/clipboard-image';
import { Icon } from './Icon';

export function CopyImage({ image }: { image: RefObject<HTMLImageElement | null> }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const active = useRef(true);
  const copying = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      active.current = false;
      clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    if (copying.current) return;
    copying.current = true;
    clearTimeout(timer.current);
    setState('copying');
    try {
      await copyImage(image.current);
      if (!active.current) return;
      setState('copied');
      timer.current = window.setTimeout(() => setState('idle'), 3000);
    } catch {
      if (active.current) setState('error');
    } finally {
      copying.current = false;
    }
  };
  const copied = state === 'copied';
  const pending = state === 'copying';
  return (
    <>
      <button
        class={`lightbox-btn ${copied ? 'copied' : ''}`}
        type="button"
        aria-label="Copy image"
        aria-disabled={pending || undefined}
        title="Copy image"
        onClick={() => void copy()}
      >
        {!pending && <Icon name={copied ? 'check' : 'copy'} />}
      </button>
      <div
        class={`lightbox-copy-feedback ${copied ? 'copied' : ''}`}
        role="status"
        aria-atomic="true"
      >
        {pending ? 'Copying image…' : copied ? 'Image copied' : null}
      </div>
      <div class="lightbox-copy-feedback lightbox-copy-error" role="alert">
        {state === 'error' ? 'Couldn’t copy image. Try again or use Download.' : null}
      </div>
    </>
  );
}
