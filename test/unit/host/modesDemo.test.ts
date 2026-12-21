/**
 * The F5 walk-through of docs/FREE_TESTING_GUIDE.md ("Try all three modes with no
 * key"), played by the scripted demo providers instead of a person.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SecretsPort, SettingsPort } from '../../../src/core/ports';
import { createSlashRegistry } from '../../../src/core/slash';
import { ChatController } from '../../../src/host/controller';
import { PipelineController } from '../../../src/host/pipelineController';
import { createDemoBuild, DEMO_REQUIREMENT } from '../../../src/host/pipelineDemo';
import { createSessionAgents, type SessionDeps } from '../../../src/host/sessionAgent';
import type { PipelineToWebview } from '../../../webview/src/pipelineProtocol';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const settings: SettingsPort = {
  get: (key) => (key === 'demoMode' ? true : undefined),
  update: async () => {},
};
const secrets: SecretsPort = {
  get: async () => undefined,
  store: async () => {},
  delete: async () => {},
};

function deps(trusted = true, fs = new InMemoryFileSystem()): SessionDeps {
  return {
    settings,
    secrets,
    fs,
    storage: '/storage',
    root: () => undefined,
    trusted: () => trusted,
    git: {
      isAvailable: async () => false,
      run: async () => ({ exitCode: 1, stdout: '', stderr: 'no git' }),
    },
    terminal: new FakeTerminal([
      { exitCode: 0, output: 'ok' },
      { exitCode: 0, output: 'ok' },
    ]),
    demoDelayMs: 0,
    platform: 'linux',
    demoRoot: '/demo',
  };
}

async function chatRun(controller: ChatController, text: string, approve: boolean) {
  let running = false;
  const timer = setInterval(() => {
    for (const item of controller.items) {
      if (item.kind === 'approval' && item.status === 'pending') {
        controller.receive({ type: 'decide', id: item.id, approved: approve });
      }
    }
  }, 2);
  controller.attach((m) => {
    if (m.type === 'running') running = m.running;
  });
  controller.receive({ type: 'send', text });
  // The run must really start (a message appears) before we wait for it to end.
  await vi.waitFor(() => expect(controller.items.length).toBeGreaterThan(0), {
    timeout: 2000,
  });
  await vi.waitFor(() => expect(running).toBe(false), { timeout: 5000 });
  clearInterval(timer);
}

describe('the three-mode demo', () => {
  it('Ask turns away the write and the command; Act asks first; the pipeline proves its work', async () => {
    const disk = new InMemoryFileSystem();
    const made = deps(true, disk);
    const agents = createSessionAgents(made);
    const controller = new ChatController(agents.create, {
      trusted: () => true,
      slash: { registry: createSlashRegistry(), rules: agents.rules },
    });

    // 1. Ask: nothing is written, nothing is run, no card.
    controller.receive({ type: 'set_mode', mode: 'ask' });
    await chatRun(controller, 'show me', true);
    expect(controller.items.some((i) => i.kind === 'approval')).toBe(false);
    const asked = controller.items.flatMap((i) => (i.kind === 'tool' ? [i] : []));
    // The script does try to write and to run; both are turned away.
    for (const name of ['write_file', 'execute_command']) {
      const tries = asked.filter((t) => t.name === name);
      expect(tries.length).toBeGreaterThan(0);
      expect(tries.every((t) => t.status === 'failed')).toBe(true);
    }
    expect(await disk.stat('/demo/karigar-demo.ts')).toBeUndefined();

    // 2. Act (a fresh chat): the same script now asks before it writes and runs.
    controller.receive({ type: 'new_chat' });
    controller.receive({ type: 'set_mode', mode: 'act' });
    await chatRun(controller, 'show me', true);
    expect(controller.items.filter((i) => i.kind === 'approval').length).toBeGreaterThan(
      0,
    );
    // The approved write really happened (so the Ask check above was not vacuous).
    expect(await disk.stat('/demo/karigar-demo.ts')).toBeDefined();

    // 3. Pipeline: plan, tasks, tests run by Karigar itself, and a report at the end.
    const fs = new InMemoryFileSystem();
    const messages: PipelineToWebview[] = [];
    const pipeline = new PipelineController({
      fs,
      storage: '/storage',
      trusted: () => true,
      build: async () => {
        throw new Error('the real build must not be used by the demo');
      },
      demoBuild: createDemoBuild(deps(true, fs)),
    });
    pipeline.attach((message) => {
      messages.push(message);
      if (
        message.type === 'pipeline_event' &&
        message.event.type === 'approval_requested'
      ) {
        const card = message.event.approval as { id: string };
        pipeline.receive({ type: 'pipeline_decide', id: card.id, approved: true });
      }
    });
    pipeline.startDemo(DEMO_REQUIREMENT);
    const gate = (kind: string) =>
      vi.waitFor(() => {
        const found = messages.find((m) => m.type === 'pipeline_gate' && m.kind === kind);
        expect(found).toBeDefined();
        return found as Extract<PipelineToWebview, { type: 'pipeline_gate' }>;
      });
    const plan = await gate('plan_approval');
    pipeline.receive({
      type: 'pipeline_answer',
      gateId: plan.gateId,
      decision: { action: 'approve' },
    });
    const accept = await gate('accept_result');
    pipeline.receive({
      type: 'pipeline_answer',
      gateId: accept.gateId,
      decision: { action: 'accept' },
    });
    await vi.waitFor(() => {
      const last = [...messages].reverse().find((m) => m.type === 'pipeline_run');
      expect(last && 'run' in last && last.run.status).toBe('completed');
    });
    await pipeline.idle();
    pipeline.receive({
      type: 'pipeline_report',
      runId:
        messages.flatMap((m) => (m.type === 'pipeline_run' ? [m.run.id] : []))[0] ?? '',
    });
    await vi.waitFor(() => {
      const report = messages.find((m) => m.type === 'pipeline_report');
      expect(report && 'report' in report && report.report?.verdict).toBeDefined();
    });
  });

  it('in an untrusted folder only Ask works: the chat stays read-only and the pipeline will not start', async () => {
    const agents = createSessionAgents(deps(false));
    const controller = new ChatController(agents.create, { trusted: () => false });
    controller.receive({ type: 'set_mode', mode: 'act' });
    await chatRun(controller, 'show me', true);
    expect(controller.items.some((i) => i.kind === 'approval')).toBe(false);
    // The run really happened, and the write was turned away.
    const tried = controller.items.flatMap((i) => (i.kind === 'tool' ? [i] : []));
    expect(tried.some((t) => t.name === 'write_file' && t.status === 'failed')).toBe(
      true,
    );

    const messages: PipelineToWebview[] = [];
    const pipeline = new PipelineController({
      fs: new InMemoryFileSystem(),
      storage: '/storage',
      trusted: () => false,
      build: async () => {
        throw new Error('must not build');
      },
    });
    pipeline.attach((m) => messages.push(m));
    pipeline.receive({ type: 'pipeline_start', requirement: 'add a sum function' });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'pipeline_notice')).toBe(true),
    );
    expect(messages.some((m) => m.type === 'pipeline_gate')).toBe(false);
  });
});
