export async function copyText(
  text: string,
  doc: Document = document,
  nav: Navigator = navigator,
): Promise<void> {
  if (nav.clipboard?.writeText) return nav.clipboard.writeText(text);
  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0';
  const previous = doc.activeElement as HTMLElement | null;
  doc.body.append(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  try {
    if (!doc.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {
    textarea.value = '';
    textarea.remove();
    previous?.focus({ preventScroll: true });
  }
}

/** Admit an async text copy during the click, before its data is available. */
export async function copyPendingText(
  text: Promise<string>,
  doc: Document = document,
  nav: Navigator = navigator,
): Promise<void> {
  const validated = text.then((value) => {
    // An unavailable/image/truncated diff must never replace the clipboard with
    // an empty string (or a URL/error placeholder).
    if (!value) throw new Error('No text is available to copy.');
    return value;
  });
  if (!nav.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return copyText(await validated, doc, nav);
  }
  const blob = validated.then((value) => new Blob([value], { type: 'text/plain' }));
  // A denied write or throwing constructor need not consume the data promise.
  let dataFailed = false;
  let dataError: unknown;
  void blob.catch((error: unknown) => {
    dataFailed = true;
    dataError = error;
  });
  try {
    // No await before write: WebKit needs the original click's user gesture.
    return await nav.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
  } catch (error) {
    // WebKit maps rejected item data to a generic permission error. Preserve a
    // known data failure, but never wait for data after an actual denied write.
    if (dataFailed && error instanceof DOMException && error.name === 'NotAllowedError')
      throw dataError;
    throw error;
  }
}
