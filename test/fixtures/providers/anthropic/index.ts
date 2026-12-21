import { readFileSync } from 'node:fs';

// Written by hand from the documented wire format; nothing was recorded from a live
// service. Sources are listed in src/core/providers/anthropic.ts.
export const anthropicFixture = (name: string): string =>
  readFileSync(`test/fixtures/providers/anthropic/${name}.sse`, 'utf8');
