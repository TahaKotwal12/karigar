import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import { memo, useMemo, type MouseEvent } from 'react';

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const marked = new Marked({
  gfm: true,
  // HTML is never read as HTML, so it all comes out as visible text: only this
  // file can make a Copy button, and nothing can hide words behind it.
  tokenizer: { html: () => undefined, tag: () => undefined },
  renderer: {
    code: ({ text }: Tokens.Code) =>
      `<div class="code"><button type="button" data-copy>Copy</button>` +
      `<pre tabindex="0"><code>${escape(text)}</code></pre></div>`,
  },
});

// A model's words are not trusted. Nothing that loads from elsewhere, submits or
// restyles the view is let through.
const SAFE = {
  FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'style', 'form', 'input', 'svg'],
  FORBID_ATTR: ['style', 'id', 'name'],
};

async function copy(button: HTMLButtonElement): Promise<void> {
  const code = button.parentElement?.querySelector('code')?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(code);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Could not copy';
  }
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}

function onClick(event: MouseEvent) {
  const button = (event.target as Element).closest('button[data-copy]');
  if (button) void copy(button as HTMLButtonElement);
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(text, { async: false }), SAFE),
    [text],
  );
  return (
    <div className="text" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
  );
});
