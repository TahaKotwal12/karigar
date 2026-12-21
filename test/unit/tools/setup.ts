import { createToolRegistry } from '../../../src/core/tools';
import type { ToolContext } from '../../../src/core/tools/types';
import type { ApprovalDecision } from '../../../src/core/ports';
import { FakeApproval } from '../../fakes/fakeApproval';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

export function setup(
  files: Record<string, string> = {},
  decisions: ApprovalDecision[] = [],
) {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [`/ws/${path}`, text]),
    ),
  );
  void fs.createDirectory('/ws');
  const approval = new FakeApproval(decisions);
  const context: ToolContext = { fs, root: '/ws', approval, platform: 'linux' };
  const registry = createToolRegistry();
  const run = (name: string, input: unknown, role = 'agent') =>
    registry.execute(name, input, role, context);
  return { fs, approval, context, registry, run };
}

export const numbered = (count: number, text = 'line') =>
  Array.from({ length: count }, (_, i) => `${text} ${i + 1}`).join('\n');
