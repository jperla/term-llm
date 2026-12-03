import { render } from 'preact';

/** A local decision at the requested media, not another modal over the editor. */
export function switchPrompt(
  trigger: HTMLButtonElement,
  discard: (() => void) | null,
  keep: (explicit: boolean) => void,
) {
  const host = document.createElement('div');
  host.className = 'frame-markup-switch';
  const message = discard
    ? 'Discard edits to the other frame?'
    : 'Adding the other frame to the draft…';
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', message);
  // Keep both preview toolbars and the compact inline video controls intact.
  const toolbar = trigger.closest('.lightbox-actions, .html-preview-header, .inline-video-actions');
  const viewer = trigger.closest<HTMLElement>('dialog, .lightbox');
  if (viewer?.classList.contains('lightbox')) toolbar?.append(host);
  else (toolbar ?? trigger).after(host);
  const blocked: Element[] = [];
  const block = (element: Element) => {
    if (element.hasAttribute('inert')) return;
    element.setAttribute('inert', '');
    blocked.push(element);
  };
  if (viewer && toolbar?.parentElement === viewer) {
    for (const element of viewer.children)
      if (element !== host && element !== toolbar) block(element);
    for (const element of toolbar.children)
      if (element !== host && !element.contains(trigger) && !element.matches('.close-button'))
        block(element);
  }
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const decline = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    keep(false);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') decline(event);
  };
  if (viewer) viewer.addEventListener('keydown', escape, { ...options, capture: true });
  else {
    host.addEventListener('keydown', escape, options);
    trigger.addEventListener('keydown', escape, options);
  }
  viewer?.addEventListener('cancel', decline, options);
  render(
    <>
      <strong>{message}</strong>
      {discard && (
        <button type="button" class="btn" onClick={discard}>
          Discard and switch
        </button>
      )}
      <button type="button" class="btn" onClick={() => keep(true)}>
        Keep editing
      </button>
    </>,
    host,
  );
  const focus = () =>
    host.querySelector<HTMLButtonElement>('button:last-child')?.focus({ preventScroll: true });
  focus();
  return {
    host,
    focus,
    remove() {
      listeners.abort();
      for (const element of blocked) element.removeAttribute('inert');
      render(null, host);
      host.remove();
    },
  };
}
