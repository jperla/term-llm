/** Call during user activation; Safari must see write() before any data await. */
export function writePendingBlob(type: string, data: Promise<Blob>): Promise<void> {
  // A denied write or throwing constructor may never consume the data.
  void data.catch(() => {});
  return navigator.clipboard.write([new ClipboardItem({ [type]: data })]);
}
