/**
 * Is this a request to change something? Ask mode cannot, so the person is offered
 * Act. A wrong guess costs one click ("Just answer in Ask"), never a change.
 */
const POLITE =
  /^(?:(?:hey|ok|okay|now|then|and|so|please|pls|kindly|(?:can|could|would|will) you|i want(?: you)? to|i need(?: you)? to|let'?s)[\s,]+)*/i;

const CHANGE =
  /^(?:create|make|add|write|fix|delete|remove|rename|update|change|edit|implement|build|refactor|install|run|generate|move|replace)\b/i;

/** "file banao", "add kar do": the same request in Hindi words. */
const HINDI =
  /\b(?:banao|bana ?d[oe]|likh ?d[oe]|(?:create|add|fix|delete) kar)\b|बनाओ|बना ?द[ोे]/i;

/** Code put in the box by "Ask Karigar About This": the request comes after it. */
const QUOTE = /^About `[^`\n]+`, lines? [\d-]+:\s*(`{3,})[^\n]*\n[\s\S]*?\n\1\s*/;

export function needsAct(text: string): boolean {
  const request = text.trim().replace(QUOTE, '').trim().replace(POLITE, '');
  return CHANGE.test(request) || HINDI.test(request);
}
