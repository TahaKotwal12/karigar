/** The controls a screen reader would announce without a name. */
export function nameless(root: Element): string[] {
  const controls = root.querySelectorAll('button, input, select, textarea, summary');
  return [...controls]
    .filter((el) => {
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) {
        return false;
      }
      if ((el as HTMLInputElement).labels?.length) return false;
      const spoken = el.tagName === 'BUTTON' || el.tagName === 'SUMMARY';
      return !(spoken && el.textContent?.trim());
    })
    .map((el) => el.outerHTML.slice(0, 120));
}
