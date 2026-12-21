import { describe, expect, it } from 'vitest';
import { checkRoleCommand } from '../../../src/core/safety/roleCommands';

const opts = { root: '/ws' };

describe('checkRoleCommand: developer', () => {
  it.each([
    'echo x > src/a.test.ts',
    'echo x >| src/a.test.ts',
    'echo x &> src/a.test.ts',
    'cat <<EOF > test/b.ts',
    'rm src/a.test.ts',
    'rm src/*.ts',
    'rm *.ts',
    'rm -rf *',
    'rm -rf .',
    'rm -rf src',
    'rmdir test',
    'rm src/../test/b.ts',
    'mv src/a.test.ts src/old.ts',
    'cp src/a.ts src/b.test.ts',
    'tee test/b.ts',
    'sed -i s/a/b/ src/a.test.ts',
    'sed -i -e s/a/b/ src/a.test.ts',
    'perl -pi -e s/a/b/ src/a.test.ts',
    'bash -c "rm src/a.test.ts"',
    'echo $(rm src/a.test.ts)',
    'echo x > $NAME',
    'cd test && echo x > helper.ts',
    'find . -name "*.ts" -delete',
    'find . -exec rm {} ;',
    'ls | xargs rm',
    'rsync -a x/ test/',
    'git checkout -- src/a.test.ts',
    'git checkout .',
    'git restore .',
    'git stash',
    'git reset --hard',
    'git clean -fd',
    'git -C test checkout -- a.ts',
    'echo x > src/a.test.ts.',
    'echo x > TESTS~1/a.ts',
    'echo x > C:/other/a.ts',
  ])('refuses "%s"', (command) => {
    expect(checkRoleCommand('developer', command, opts)).toBeTypeOf('string');
  });

  it.each([
    'npm test',
    'echo x > src/a.ts',
    'echo x > out.log',
    'echo x > /dev/null',
    'rm src/a.ts',
    'rm src/*.md',
    'sed -n 1p src/a.test.ts',
    'sed -i s/a/b/ src/a.ts',
    'cat src/a.test.ts',
    'cp src/a.test.ts src/copy.ts',
    'git status',
    'git diff',
    'git checkout -- src/a.ts',
  ])('allows "%s"', (command) => {
    expect(checkRoleCommand('developer', command, opts)).toBeUndefined();
  });

  it('uses Windows paths and the folder the command runs in', () => {
    expect(checkRoleCommand('developer', 'del src\a.test.ts', opts)).toBeTypeOf('string');
    expect(
      checkRoleCommand('developer', 'echo x > a.ts', { ...opts, cwd: 'test' }),
    ).toBeTypeOf('string');
    expect(
      checkRoleCommand('developer', 'echo x > a.ts', { ...opts, cwd: 'src' }),
    ).toBeUndefined();
  });

  it('follows custom test patterns', () => {
    const testGlobs = ['spec/**'];
    expect(
      checkRoleCommand('developer', 'echo x > spec/a.ts', { ...opts, testGlobs }),
    ).toBeTypeOf('string');
    expect(
      checkRoleCommand('developer', 'echo x > test/a.ts', { ...opts, testGlobs }),
    ).toBeUndefined();
  });
});

describe('checkRoleCommand: tester', () => {
  it.each([
    'echo x > src/a.ts',
    'rm src/a.ts',
    'sed -i s/a/b/ src/a.ts',
    'cd src && echo x > a.ts',
    'git stash',
    'echo x > out.log',
    'npm test > out.log',
  ])('refuses "%s"', (command) => {
    expect(checkRoleCommand('tester', command, opts)).toBeTypeOf('string');
  });

  it.each([
    'echo x > src/a.test.ts',
    'echo x > test/b.ts',
    'rm src/a.test.ts',
    'sed -i s/a/b/ test/b.ts',
    'sed -n 1p src/a.ts',
    'npm test',
    'npm test 2>&1 > /dev/null',
    'cat src/a.ts',
  ])('allows "%s"', (command) => {
    expect(checkRoleCommand('tester', command, opts)).toBeUndefined();
  });

  it('judges a command run inside the test folder by that folder', () => {
    expect(
      checkRoleCommand('tester', 'echo x > a.ts', { ...opts, cwd: 'test' }),
    ).toBeUndefined();
  });
});

describe('checkRoleCommand: other roles', () => {
  it('does not limit roles that are limited by their tools', () => {
    expect(checkRoleCommand('agent', 'rm -rf *', opts)).toBeUndefined();
  });
});

describe('checkRoleCommand: less common ways to write a file', () => {
  it.each([
    'dd if=src/a.ts of=test/a.ts',
    'cp -t test src/a.ts',
    'cp --target-directory=test src/a.ts',
    'git stash',
    'git checkout',
    'sed -i -e s/a/b/ test/a.ts',
    'perl -pi -e s/a/b/ test/a.ts',
    'echo x > TESTS~1/a.ts',
    'echo x > /etc/passwd',
    'echo x > "$NAME"',
    'rm src/*',
    'find . -name x -delete',
    'git -C sub status',
    'echo a | xargs rm',
    'sh -c "sh -c \\"sh -c \'sh -c \\\\\\"sh -c ls\\\\\\"\'\\""',
  ])('refuses %j for the developer', (command) => {
    expect(checkRoleCommand('developer', command, { root: '/ws' })).toBeTypeOf('string');
  });

  it.each(['sed s/a/b/ test/a.ts', 'echo x > /ws/src/a.ts', 'ls > /dev/null'])(
    'allows %j for the developer',
    (command) => {
      expect(checkRoleCommand('developer', command, { root: '/ws' })).toBeUndefined();
    },
  );

  it('lets the tester remove a folder of tests, and shortens a very long name', () => {
    expect(checkRoleCommand('tester', 'rm -r test/old')).toBeUndefined();
    const long = `echo x > src/${'a'.repeat(200)}.ts`;
    expect(checkRoleCommand('tester', long)).toContain('...');
  });
});
