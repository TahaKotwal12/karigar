import { describe, expect, it } from 'vitest';
import {
  parsePipelineToHost,
  parsePipelineToWebview,
} from '../../webview/src/pipelineProtocol';
import { parseToHost } from '../../webview/src/protocol';

describe('pipelineProtocol: toward the extension', () => {
  it('accepts each message the view may send', () => {
    for (const message of [
      { type: 'pipeline_ready' },
      { type: 'pipeline_start', requirement: 'add a sum function' },
      { type: 'pipeline_answer', gateId: 'g1', decision: { action: 'approve' } },
      { type: 'pipeline_stop' },
      { type: 'pipeline_resume', runId: 'r1' },
      { type: 'pipeline_list' },
      { type: 'pipeline_restore', runId: 'r1', checkpointId: 'c1' },
      { type: 'pipeline_decide', id: 'a1', approved: true },
      { type: 'pipeline_view_diff', id: 'a1' },
      { type: 'pipeline_report', runId: 'r1' },
      { type: 'pipeline_open_report', runId: 'r1' },
    ]) {
      expect(parsePipelineToHost(message), message.type).toEqual(message);
    }
  });

  it('drops empty or oversized input, unknown types and extra fields', () => {
    expect(
      parsePipelineToHost({ type: 'pipeline_start', requirement: '   ' }),
    ).toBeUndefined();
    expect(
      parsePipelineToHost({ type: 'pipeline_start', requirement: 'x'.repeat(100_001) }),
    ).toBeUndefined();
    expect(parsePipelineToHost({ type: 'pipeline_stop', extra: 1 })).toBeUndefined();
    expect(parsePipelineToHost({ type: 'delete_everything' })).toBeUndefined();
    expect(
      parsePipelineToHost({ type: 'pipeline_answer', gateId: 'g', decision: 'approve' }),
    ).toBeUndefined();
    expect(parsePipelineToHost('pipeline_stop')).toBeUndefined();
    expect(parsePipelineToHost(null)).toBeUndefined();
  });

  it('keeps the chat and the pipeline messages apart', () => {
    expect(parseToHost({ type: 'pipeline_stop' })).toBeUndefined();
    expect(parsePipelineToHost({ type: 'stop' })).toBeUndefined();
  });
});

describe('pipelineProtocol: toward the view', () => {
  const run = {
    id: 'r1',
    requirement: 'x',
    status: 'running',
    warnings: [],
    checkpoints: [],
    startedAt: 1,
  };

  it('accepts a run, an event, a gate, a list and a notice', () => {
    for (const message of [
      { type: 'pipeline_run', run, active: true },
      { type: 'pipeline_event', runId: 'r1', event: { type: 'warning', message: 'm' } },
      { type: 'pipeline_gate', runId: 'r1', gateId: 'g', kind: 'budget', message: 'm' },
      {
        type: 'pipeline_runs',
        runs: [{ id: 'r1', requirement: 'x', status: 'completed', startedAt: 1 }],
      },
      { type: 'pipeline_notice', level: 'error', text: 'no', fix: 'try again' },
    ]) {
      expect(parsePipelineToWebview(message), message.type).toBeDefined();
    }
  });

  it('drops a run with an unknown status or a broken shape', () => {
    expect(
      parsePipelineToWebview({
        type: 'pipeline_run',
        run: { ...run, status: 'weird' },
        active: true,
      }),
    ).toBeUndefined();
    expect(
      parsePipelineToWebview({ type: 'pipeline_run', run: { id: 'r' }, active: true }),
    ).toBeUndefined();
  });
});
