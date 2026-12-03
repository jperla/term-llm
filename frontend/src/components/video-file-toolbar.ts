import {
  copyVideoFile,
  prepareVideoFile,
  shareVideoFile,
  videoFileAction,
} from '../platform/video-file-actions';
import { iconElement } from './Icon';

// Markdown publishes inert HTML, then adopts live video cards between renders.
// Own the action on the card so clicks never await an import, and removing a
// card releases its prepared File/fetch independently of the chat composer.
class VideoFileToolbar extends HTMLElement {
  private dispose?: () => void;

  connectedCallback() {
    if (this.dispose) return;
    const video = this.previousElementSibling;
    const download = this.querySelector<HTMLAnchorElement>('a[download]');
    if (
      !(video instanceof HTMLVideoElement) ||
      !download ||
      !this.parentElement?.hasAttribute('data-frame-markup-reference')
    )
      return;
    const url = video.src;
    const name = new URL(download.href).searchParams.get('download') || '';
    const mode = videoFileAction(url, name);
    if (!mode) return;
    const button = document.createElement('button');
    const status = document.createElement('span');
    const label = mode === 'copy' ? 'Copy video' : 'Share video';
    button.type = 'button';
    button.className = 'icon-btn';
    button.title = button.ariaLabel = label;
    button.append(iconElement(mode));
    status.className = 'video-file-feedback';
    status.setAttribute('role', 'status');
    this.prepend(status);
    download.before(button);

    const controller = new AbortController();
    let busy = false;
    let file: File | undefined;
    let timer: number | undefined;
    function reset() {
      file = undefined;
      status.textContent = '';
    }
    button.onclick = async () => {
      if (busy) return;
      busy = true;
      button.setAttribute('aria-disabled', 'true');
      clearTimeout(timer);
      let clearFeedback = true;
      try {
        if (mode === 'copy') {
          status.textContent = 'Copying…';
          await copyVideoFile(url, controller.signal);
          status.textContent = 'Video copied';
        } else if (file) {
          const sending = file;
          reset();
          await shareVideoFile(sending);
        } else {
          status.textContent = 'Preparing video…';
          const prepared = await prepareVideoFile(url, name, controller.signal);
          if (controller.signal.aborted) return;
          file = prepared;
          status.textContent = 'Ready. Tap Share video again.';
        }
      } catch (error) {
        reset();
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (
          mode === 'share' &&
          error instanceof DOMException &&
          error.name === 'NotSupportedError'
        ) {
          if (document.activeElement === button) download.focus({ preventScroll: true });
          button.remove();
          status.textContent = 'Use Download for this video.';
        } else {
          clearFeedback = false;
          status.textContent = `Couldn’t ${mode} video. Try Download.`;
        }
      } finally {
        busy = false;
        button.removeAttribute('aria-disabled');
        if (!controller.signal.aborted && clearFeedback)
          timer = window.setTimeout(reset, file ? 60_000 : 5000);
      }
    };
    this.dispose = () => {
      controller.abort();
      clearTimeout(timer);
      reset();
      button.remove();
      status.remove();
    };
  }

  disconnectedCallback() {
    // insertBefore-based moves in older Safari temporarily disconnect live cards.
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.dispose?.();
      this.dispose = undefined;
    });
  }
}

customElements.define('video-file-toolbar', VideoFileToolbar);
