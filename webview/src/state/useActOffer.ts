import { useState } from 'react';
import type { ChatMode } from '../protocol';
import { needsAct } from './needsAct';

interface Chat {
  draft: string;
  running: boolean;
  status: { waiting?: boolean };
  send(): void;
  setMode(mode: ChatMode): void;
}

/**
 * Stands between Send and the extension. In Ask mode, a request for a change waits
 * for the person to choose. The offer is only for the words it was made for.
 */
export function useActOffer(chat: Chat, mode: ChatMode, trusted: boolean) {
  const [offered, setOffered] = useState<string>();
  const open = mode === 'ask' && offered !== undefined && offered === chat.draft;
  const box = () => document.querySelector<HTMLElement>('footer textarea')?.focus();
  const answer = (run: () => void) => () => {
    // The buttons are about to go: carry on in the message box.
    box();
    setOffered(undefined);
    run();
  };
  return {
    open,
    send() {
      // An answer to the agent's own question is never a new request.
      const fresh = !chat.running && !chat.status.waiting;
      // A slash command says its own mode.
      const command = chat.draft.trimStart().startsWith('/');
      if (mode === 'ask' && trusted && fresh && !command && needsAct(chat.draft)) {
        setOffered(chat.draft);
      } else chat.send();
    },
    switchAndSend: answer(() => {
      chat.setMode('act');
      chat.send();
    }),
    justAsk: answer(() => chat.send()),
  };
}
