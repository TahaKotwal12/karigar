import { useEffect, useRef, type MouseEvent } from 'react';

/**
 * A button that switches itself off while it works loses the cursor. Put
 * `remember` on the area around such buttons: the cursor goes back once the
 * button works again, unless the person has moved somewhere else meanwhile.
 */
export function useReturnFocus() {
  const pressed = useRef<HTMLButtonElement | null>(null);
  const wasOff = useRef(false);
  useEffect(() => {
    const button = pressed.current;
    if (!button) return;
    if (button.disabled) {
      wasOff.current = true;
      return;
    }
    const lost =
      document.activeElement === document.body || document.activeElement === button;
    if (wasOff.current && lost && button.isConnected) button.focus();
    pressed.current = null;
  });
  return (event: MouseEvent) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    pressed.current = button;
    wasOff.current = false;
  };
}
