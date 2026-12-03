import { attachmentIconName } from '../domain/attachment-icons';
import type { RefObject } from 'preact';
import { useStore } from '../app/context';
import { formatAttachmentSize } from '../domain/attachments';
import type { Attachment } from '../domain/types';
import { Icon } from './Icon';
import '../styles/features/draft-attachments.css';

// Only a prepared image has a thumbnail; everything else reads through its icon.
function attachmentThumbnail(attachment: Attachment): string {
  return attachment.id &&
    attachment.previewURL &&
    attachment.type.startsWith('image/') &&
    attachment.status !== 'preparing' &&
    attachment.status !== 'error'
    ? attachment.previewURL
    : '';
}

export function DraftAttachments({ prompt }: { prompt: RefObject<HTMLTextAreaElement | null> }) {
  const store = useStore();
  const openAttachmentPreview = (attachmentId: string, previewURL: string) => {
    const images = store.attachments
      .peek()
      .map((attachment) => ({ attachment, thumb: attachmentThumbnail(attachment) }))
      .filter((entry) => entry.thumb)
      .map(({ attachment, thumb }) => ({
        key: attachment.id!,
        src: thumb,
        type: 'image' as const,
        name: attachment.name,
      }));
    const index = images.findIndex((item) => item.key === attachmentId || item.src === previewURL);
    if (index < 0) return;
    store.lightbox.value = {
      ...images[index],
      items: images,
      index,
      onRemove: (item) => store.removeAttachment(item.key),
      fallbackFocus: () => prompt.current,
    };
  };
  return (
    <div id="attachmentsStrip" class="attachments">
      {store.attachments.value.map((attachment) => {
        const thumb = attachmentThumbnail(attachment);
        return (
          <div class="attachment-chip" key={attachment.id}>
            {thumb ? (
              <button
                class="att-preview"
                type="button"
                aria-label={`Preview ${attachment.name}`}
                onClick={() => openAttachmentPreview(attachment.id!, thumb)}
              >
                <img src={thumb} alt="" />
              </button>
            ) : (
              <Icon name={attachmentIconName(attachment.type, attachment.name)} class="att-icon" />
            )}
            <span class="att-name" title={attachment.frameCaption || attachment.name}>
              {attachment.frameCaption ? (
                <span class="att-frame-caption">{attachment.frameCaption}</span>
              ) : (
                attachment.name
              )}
              {thumb && attachment.width && attachment.height ? (
                <small>
                  {attachment.width} × {attachment.height} · {formatAttachmentSize(attachment.size)}
                </small>
              ) : null}
            </span>
            {attachment.status === 'preparing' && (
              <span class="att-status" role="status">
                Preparing {Math.round((attachment.progress || 0) * 100)}%
              </span>
            )}
            {attachment.status === 'error' && (
              <span class="att-error" role="alert">
                {attachment.error || 'Preparation failed'}
                {(attachment.file || attachment.blobRef) && (
                  <button
                    type="button"
                    aria-label={`Retry preparing ${attachment.name}`}
                    onClick={() => store.retryAttachment(attachment.id)}
                  >
                    Retry
                  </button>
                )}
              </span>
            )}
            <button
              class="att-remove close-button"
              type="button"
              aria-label={`Remove ${attachment.name}`}
              onClick={() => store.removeAttachment(attachment.id)}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
