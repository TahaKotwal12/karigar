import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { COMMAND_IDS, DEV_COMMAND_IDS } from '../../../src/host/ids';
import { PipelineController } from '../../../src/host/pipelineController';
import { createDemoBuild, DEMO_REQUIREMENT } from '../../../src/host/pipelineDemo';
import type { SessionDeps } from '../../../src/host/sessionAgent';
import type { PipelineToWebview } from '../../../webview/src/pipelineProtocol';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

async function demo() {
  const fs = new InMemoryFileSystem();
  const messages: PipelineToWebview[] = [];
  const deps = { fs, demoRoot: '/demo', platform: 'linux' } as unknown as SessionDeps;
  const controller = new PipelineController({
    trusted: () => true,
    fs,
    storage: '/storage',
    build: async () => {
      throw new Error('the real build must not be used by the demo');
    },
    demoBuild: createDemoBuild(deps),
  });
  controller.attach((message) => {
    messages.push(message);
    // The person approves every write the scripted roles ask for.
    if (
      message.type === 'pipeline_event' &&
      message.event.type === 'approval_requested'
    ) {
      const approval = message.event.approval as { id: string };
      controller.receive({ type: 'pipeline_decide', id: approval.id, approved: true });
    }
  });
  const gate = (kind: string) =>
    vi.waitFor(() => {
      const found = messages.find((m) => m.type === 'pipeline_gate' && m.kind === kind);
      expect(found).toBeDefined();
      return found as Extract<PipelineToWebview, { type: 'pipeline_gate' }>;
    });
  return { fs, controller, messages, gate };
}

describe('the demo pipeline', () => {
  it('plans, fails a task once, passes it and waits at the accept gate', async () => {
    const t = await demo();
    t.controller.startDemo(DEMO_REQUIREMENT);
    const plan = await t.gate('plan_approval');
    t.controller.receive({
      type: 'pipeline_answer',
      gateId: plan.gateId,
      decision: { action: 'approve' },
    });
    const accept = await t.gate('accept_result');
    const verify = t.messages.flatMap((m) =>
      m.type === 'pipeline_event' && m.event.type === 'verify_result'
        ? [m.event.passed]
        : [],
    );
    expect(verify).toEqual([false, false, true, true]);
    const retries = t.messages.filter(
      (m) => m.type === 'pipeline_event' && m.event.type === 'retry',
    );
    expect(retries).toHaveLength(1);
    t.controller.receive({
      type: 'pipeline_answer',
      gateId: accept.gateId,
      decision: { action: 'accept' },
    });
    await t.controller.idle();
    const last = [...t.messages].reverse().find((m) => m.type === 'pipeline_run');
    expect(last).toMatchObject({ run: { status: 'completed' } });
    // Every write waited for the person (two tests files and two tries of the code).
    const asked = t.messages.filter(
      (m) => m.type === 'pipeline_event' && m.event.type === 'approval_requested',
    );
    expect(asked.length).toBeGreaterThanOrEqual(4);
    // It only touched its own folder, and the fixed code is what ended up there.
    expect(
      new TextDecoder().decode(await t.fs.readFile('/demo/pipeline/src/sum.ts')),
    ).toContain('a + b');
  });

  it('refuses to resume or restore a demo run', async () => {
    const t = await demo();
    t.controller.startDemo(DEMO_REQUIREMENT);
    const plan = await t.gate('plan_approval');
    t.controller.receive({
      type: 'pipeline_answer',
      gateId: plan.gateId,
      decision: { action: 'approve' },
    });
    const accept = await t.gate('accept_result');
    t.controller.receive({
      type: 'pipeline_answer',
      gateId: accept.gateId,
      decision: { action: 'accept' },
    });
    await t.controller.idle();
    const run = [...t.messages].reverse().find((m) => m.type === 'pipeline_run');
    const runId = (run as Extract<PipelineToWebview, { type: 'pipeline_run' }>).run.id;
    const seen = t.messages.length;
    const notices = () =>
      t.messages.slice(seen).filter((m) => m.type === 'pipeline_notice');
    t.controller.receive({ type: 'pipeline_resume', runId });
    await vi.waitFor(() => expect(notices()).toHaveLength(1));
    t.controller.receive({
      type: 'pipeline_restore',
      runId,
      checkpointId: 'demo-checkpoint-1',
    });
    await vi.waitFor(() => expect(notices()).toHaveLength(2));
    for (const m of t.messages.slice(seen))
      if (m.type === 'pipeline_notice') expect(m.text).toContain('demo run');
  });

  it('does nothing when the extension is not in development', async () => {
    const fs = new InMemoryFileSystem();
    const messages: PipelineToWebview[] = [];
    const controller = new PipelineController({
      trusted: () => true,
      fs,
      storage: '/storage',
      build: async () => {
        throw new Error('must not run');
      },
    });
    controller.attach((m) => messages.push(m));
    controller.startDemo(DEMO_REQUIREMENT);
    await controller.idle();
    expect(messages).toEqual([]);
  });
});

describe('the demo command in the manifest', () => {
  interface Manifest {
    contributes: {
      commands: { command: string }[];
      menus: { commandPalette: { command: string; when: string }[] };
    };
    activationEvents?: string[];
  }
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;

  it('is hidden from the Command Palette unless the extension runs in development', () => {
    const entry = manifest.contributes.menus.commandPalette.find(
      (e) => e.command === DEV_COMMAND_IDS.demoPipeline,
    );
    expect(entry?.when).toBe('karigar.devMode');
  });

  it('is not one of the normal commands', () => {
    expect(Object.values(COMMAND_IDS)).not.toContain(DEV_COMMAND_IDS.demoPipeline);
  });

  it('is registered and the context switched on only in development mode', () => {
    const source = readFileSync('src/extension.ts', 'utf8');
    expect(source).toMatch(/ExtensionMode\.Development/);
    expect(source).toMatch(/setContext['"],\s*['"]karigar\.devMode/);
  });
});
