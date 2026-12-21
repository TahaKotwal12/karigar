/** The project's GitHub files: the rules that keep a public repository safe. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const ci = read('.github/workflows/ci.yml');
const release = read('.github/workflows/release.yml');

/** The text of one job: from its name to the next job. */
function job(workflow: string, name: string): string {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n'));
  const found = jobs.split(/\n(?= {2}[\w-]+:\n)/).find((p) => p.startsWith(`  ${name}:`));
  expect(found, `job ${name}`).toBeDefined();
  return found ?? '';
}

/** The steps of a job, one text each. */
const steps = (text: string) => text.split(/\n {6}- /).slice(1);

describe.each([
  ['ci.yml', ci],
  ['release.yml', release],
])('%s', (_name, workflow) => {
  it('pins every action to an exact commit, with its version beside it', () => {
    const uses = workflow.split('\n').filter((line) => /\buses:/.test(line));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses)
      expect(line).toMatch(/uses: actions\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it('can only read the repository unless a job says otherwise', () => {
    expect(workflow).toMatch(/\npermissions:\n {2}contents: read\n/);
    expect(workflow).not.toMatch(/write-all|pull_request_target/);
  });

  it('does not leave the git token on disk, and limits how long a job runs', () => {
    const checkouts = steps(workflow).filter((s) => s.includes('actions/checkout@'));
    for (const step of checkouts) expect(step).toContain('persist-credentials: false');
    const jobs = workflow.match(/\n {4}runs-on:/g) ?? [];
    expect(workflow.match(/\n {4}timeout-minutes:/g)).toHaveLength(jobs.length);
  });
});

describe('CI', () => {
  it('tests on Node versions the test tools accept', () => {
    expect(job(ci, 'check')).toContain('node: [22, 24]');
  });

  it('packages the .vsix, so a change that breaks packaging is seen before a release', () => {
    expect(ci).toContain('run: npm run package');
  });

  it('runs the extension inside a real VS Code on a pretend screen', () => {
    expect(job(ci, 'integration')).toContain('run: xvfb-run -a npm run test:integration');
  });
});

describe('release workflow', () => {
  const build = job(release, 'build');
  const publish = job(release, 'publish');

  it('runs only for version tags', () => {
    expect(release).toMatch(/\non:\n {2}push:\n {4}tags:\n {6}- 'v\*'\n/);
  });

  it('checks and packages before anything is released, without a shared cache', () => {
    for (const step of ['lint', 'typecheck', 'test', 'build', 'package'])
      expect(build).toMatch(new RegExp(`npm (run )?${step}\\b`));
    // "package-manager-cache: false" is fine; a "cache:" setting is not.
    expect(release).not.toMatch(/^\s+cache:/m);
    expect(job(release, 'github-release')).toContain('needs: build');
  });

  it('gives write access to the release job alone', () => {
    expect(release.match(/contents: write/g)).toHaveLength(1);
    expect(job(release, 'github-release')).toContain('contents: write');
  });

  it('never publishes a pre-release tag such as v0.1.0-rc1', () => {
    expect(publish).toContain("if: ${{ !contains(github.ref_name, '-') }}");
  });

  it('publishes only after the release, behind the environment that can ask for approval', () => {
    expect(publish).toContain('needs: [build, github-release]');
    expect(publish).toContain('environment: release');
  });

  it('can be run again after one store failed, and tries each store on its own', () => {
    for (const command of ['vsce publish', 'ovsx" publish']) {
      const step = steps(publish).find((s) => s.includes(command));
      expect(step).toContain('--skip-duplicate');
    }
    expect(steps(publish).find((s) => s.includes('ovsx" publish'))).toContain(
      '!cancelled()',
    );
  });

  it('shows each token only to the steps that need it', () => {
    // Nothing set for the whole workflow or a whole job.
    expect(release).not.toMatch(/\n {0,6}env:\n( .*\n)*? .*secrets\./);
    for (const step of steps(release).filter((s) => s.includes('secrets.'))) {
      expect(step).not.toMatch(/npm (ci|install)/);
      expect(step).not.toContain('uses:');
    }
  });

  it('publishes to a store only when its token exists', () => {
    const find = (text: string) => steps(publish).find((s) => s.includes(text)) ?? '';
    expect(find('vsce publish')).toContain("if: steps.tokens.outputs.vsce == 'true'");
    // Open VSX runs only when its tool was installed, which needs its token.
    const install = find('ovsx@1.5.0');
    expect(install).toContain("if: steps.tokens.outputs.ovsx == 'true'");
    expect(install).toContain('id: install-ovsx');
    expect(find('ovsx" publish')).toContain("steps.install-ovsx.outcome == 'success'");
  });

  it('installs the publishing tools without running their install scripts', () => {
    for (const line of publish.split('\n').filter((l) => /npm (ci|install)\b/.test(l)))
      expect(line).toContain('--ignore-scripts');
    expect(publish).toContain('ovsx@1.5.0');
  });
});

describe('community files', () => {
  it('has a root pointer to the contributing guide', () => {
    expect(read('CONTRIBUTING.md')).toContain('(docs/CONTRIBUTING.md)');
  });

  it('has a code of conduct with its attribution', () => {
    const text = read('CODE_OF_CONDUCT.md');
    expect(text).toContain('# Contributor Covenant Code of Conduct');
    expect(text).toContain('version 2.1');
    expect(text).toContain('https://www.contributor-covenant.org');
  });

  it.each(['bug_report', 'feature_request', 'provider_request'])(
    'has a %s form that warns against posting keys',
    (name) => {
      const form = read(`.github/ISSUE_TEMPLATE/${name}.yml`);
      expect(form).toMatch(/^name: .+\ndescription: .+\n/);
      expect(form).toContain('Never paste an API key');
      expect(form).toContain('required: true');
    },
  );

  it('keeps security reports out of public issues', () => {
    expect(read('.github/ISSUE_TEMPLATE/bug_report.yml')).toContain('SECURITY.md');
    expect(read('.github/ISSUE_TEMPLATE/config.yml')).toContain(
      'blank_issues_enabled: false',
    );
  });

  it('asks a pull request for its checks', () => {
    const template = read('.github/pull_request_template.md');
    for (const check of ['npm run lint', 'npm run typecheck', 'npm test'])
      expect(template).toContain(check);
  });

  it('names only the project owner in CODEOWNERS', () => {
    const rules = read('.github/CODEOWNERS')
      .split('\n')
      .filter((line) => line && !line.startsWith('#'));
    for (const rule of rules)
      expect(rule.trim().split(/\s+/).slice(1)).toEqual(['@TahaKotwal12']);
    expect(rules.length).toBeGreaterThan(0);
  });

  it('asks Dependabot to watch npm and the actions, leaving the VS Code types alone', () => {
    const config = read('.github/dependabot.yml');
    expect(config).toContain('package-ecosystem: npm');
    expect(config).toContain('package-ecosystem: github-actions');
    expect(config).toContain("dependency-name: '@types/vscode'");
  });
});
