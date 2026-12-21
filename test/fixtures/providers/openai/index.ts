import { readFileSync } from 'node:fs';

// Written by hand from the documented wire format; nothing was recorded from a live
// service. Sources are listed in src/core/providers/openai-compatible.ts.
export const openaiFixture = (name: string): string =>
  readFileSync(`test/fixtures/providers/openai/${name}.sse`, 'utf8');
