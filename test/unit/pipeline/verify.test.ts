import { describe, expect, it } from 'vitest';
import { detectTestCommand } from '../../../src/core/pipeline/verify';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const detect = (files: Record<string, string>, configured?: string) => {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(Object.entries(files).map(([p, t]) => [`/ws/${p}`, t])),
  );
  void fs.createDirectory('/ws');
  return detectTestCommand(fs, '/ws', configured);
};
const pkg = JSON.stringify({ scripts: { test: 'vitest run' } });

describe('detectTestCommand', () => {
  it.each<[Record<string, string>, string]>([
    [{ 'package.json': pkg }, 'npm test'],
    [{ 'package.json': pkg, 'pnpm-lock.yaml': '' }, 'pnpm test'],
    [{ 'package.json': pkg, 'yarn.lock': '' }, 'yarn test'],
    [{ 'pytest.ini': '' }, 'pytest'],
    [{ 'pyproject.toml': '[tool.pytest.ini_options]' }, 'pytest'],
    [{ 'tests/test_a.py': '' }, 'pytest'],
    [{ 'go.mod': '' }, 'go test ./...'],
    [{ 'Cargo.toml': '' }, 'cargo test'],
    [{ 'pom.xml': '' }, 'mvn -q test'],
    [{ 'build.gradle': '' }, 'gradle test'],
    [{ 'build.gradle.kts': '' }, 'gradle test'],
  ])('finds the command for %j', async (files, command) => {
    expect((await detect(files))?.command).toBe(command);
  });

  it.each<[Record<string, string>]>([
    [{}],
    [{ 'pyproject.toml': '[project]' }],
    [{ 'tests/helper.py': '' }],
    [{ 'package.json': 'not json' }],
    [{ 'package.json': 'null' }],
    [{ 'package.json': '{"scripts":{}}' }],
    [
      {
        'package.json': JSON.stringify({
          scripts: { test: 'echo "Error: no test specified" && exit 1' },
        }),
      },
    ],
  ])('finds nothing for %j', async (files) => {
    expect(await detect(files)).toBeUndefined();
  });

  it('prefers the configured command, then follows the listed order', async () => {
    const files = { 'package.json': pkg, 'go.mod': '' };
    expect(await detect(files, ' make check ')).toEqual({
      command: 'make check',
      source: 'your karigar.testCommand setting',
    });
    expect((await detect(files, '  '))?.command).toBe('npm test');
  });
});
