import { useRef } from 'react';
import type { Attachments } from '../state/useAttachments';

const PaperClip = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
    <path
      d="M21 11.5 12.5 20a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.3-8.3"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** The waiting pictures and files, above the message box. */
export function AttachmentList({
  attachments,
  onRemoved,
}: {
  attachments: Attachments;
  onRemoved(): void;
}) {
  const { pictures: items, problem, reading, remove } = attachments;
  const ready = items.length === 1 ? '1 attachment' : `${items.length} attachments`;
  const hasPicture = items.some((item) => item.mediaType !== 'file');
  const hasFile = items.some((item) => item.mediaType === 'file');
  return (
    <>
      {items.length > 0 && (
        <>
          <ul className="pictures" aria-label="Attachments to send">
            {items.map((item, i) => (
              <li key={`${i}:${item.name}`}>
                {item.mediaType === 'file' ? (
                  <span aria-hidden="true">📄</span>
                ) : (
                  <img src={`data:${item.mediaType};base64,${item.data}`} alt="" />
                )}
                <span>{item.name}</span>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Remove attachment ${item.name}`}
                  onClick={() => {
                    remove(i);
                    onRemoved();
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <div className="picture-note">
            Write what to do with it, then press Send.
            {hasFile && ' The words in a file are sent to your model.'}
            {hasPicture &&
              ' Karigar cannot hide passwords or keys inside a picture. Pictures are not saved with the chat.'}
          </div>
        </>
      )}
      {(reading || items.length > 0) && (
        <div className={reading ? 'picture-note' : 'sr-only'} role="status">
          {reading ? 'Reading the file…' : `${ready} ready to send`}
        </div>
      )}
      {problem && (
        <div className="notice warning" role="alert">
          {problem}
        </div>
      )}
    </>
  );
}

/** The paperclip: opens the file chooser for any file. */
export function AttachButton({ attachments }: { attachments: Attachments }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        className="picture-input"
        aria-label="Choose files"
        tabIndex={-1}
        data-testid="picture-input"
        onChange={(e) => {
          void attachments.add([...(e.target.files ?? [])]);
          // The same file can be chosen again.
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="tool"
        aria-label="Attach files"
        title="Attach a picture, Word, Excel, PowerPoint, PDF or text file"
        onClick={() => input.current?.click()}
      >
        <PaperClip />
      </button>
    </>
  );
}
