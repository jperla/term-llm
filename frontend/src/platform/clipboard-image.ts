import { writePendingBlob } from './clipboard-binary';

async function imagePNG(image: HTMLImageElement): Promise<Blob> {
  // Decode the original, not a screenshot of the zoomed/scaled lightbox.
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Image is unavailable');
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image copying unavailable');
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Image encoding failed'));
      }, 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function copyImage(image: HTMLImageElement | null): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
    throw new DOMException(
      'Image copying is not supported. Use Download instead.',
      'NotSupportedError',
    );
  if (!image) throw new Error('Image is unavailable');
  return writePendingBlob('image/png', imagePNG(image));
}
