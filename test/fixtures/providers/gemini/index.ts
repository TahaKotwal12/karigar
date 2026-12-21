import { readFileSync } from 'node:fs';

// Written by hand from the documented wire format; nothing was recorded from a live
// service. Sources are listed in src/core/providers/gemini.ts.
export const geminiFixture = (name: string): string =>
  readFileSync(`test/fixtures/providers/gemini/${name}.sse`, 'utf8');
