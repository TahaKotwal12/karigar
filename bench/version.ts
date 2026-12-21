/** Which Karigar produced a score: without this, "before" and "after" look alike. */
import { join } from 'node:path';
import type { GitPort } from '../src/core/ports';
import { NodeGit } from '../src/host/git';

/** What can change a score. A run's own result files and the guide cannot. */
const SCORED = [
  'src',
  'bench',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  ':(exclude)bench/results',
  ':(exclude)bench/README.md',
];

/** The short commit id, marked when the code differs from it, or "unknown". */
export async function karigarVersion(
  repo: string,
  git: GitPort = new NodeGit(),
): Promise<string> {
  const here = { gitDir: join(repo, '.git'), workTree: repo };
  const head = await git.run(['rev-parse', '--short', 'HEAD'], here);
  if (head.exitCode !== 0) return 'unknown';
  // The one place Karigar reads a real repository, and only to read: without this
  // option "status" may rewrite the index and block a commit made at that moment.
  const status = await git.run(
    ['--no-optional-locks', 'status', '--porcelain', '--', ...SCORED],
    here,
  );
  const same = status.exitCode === 0 && !status.stdout.trim();
  return `${head.stdout.trim()}${same ? '' : '+changes'}`;
}
