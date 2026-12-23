// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type { PipelineToWebview } from '../../webview/src/pipelineProtocol';

afterEach(cleanup);

function open(active = true) {
  let listen: (data: unknown) => void = () => undefined;
  render(
    <PipelineScreen
      bridge={{
        post: () => undefined,
        subscribe: (fn) => {
          listen = fn;
          return () => undefined;
        },
        getState: () => undefined,
        setState: () => undefined,
      }}
    />,
  );
  const send = (message: PipelineToWebview) => act(() => listen(message));
  const event = (e: { type: string } & Record<string, unknown>) =>
    send({ type: 'pipeline_event', runId: 'r1', event: e });
  send({
    type: 'pipeline_run',
    run: {
      id: 'r1',
      requirement: 'add a sum',
      status: 'running',
      warnings: [],
      checkpoints: [],
      startedAt: 0,
    },
    active,
  });
  return event;
}

const pause = { type: 'provider_waiting', message: 'Waiting 40 seconds' };

describe('a pause for the provider in the pipeline view', () => {
  it('shows one line, and takes it away when work goes on', () => {
    const event = open();
    event(pause);
    event(pause);
    expect(screen.getAllByText('Waiting 40 seconds')).toHaveLength(1);

    event({ type: 'run_started' });
    expect(screen.queryByText('Waiting 40 seconds')).toBeNull();
  });

  it('leaves an error on screen', () => {
    const event = open();
    event({ type: 'error', userMessage: 'It broke' });
    event(pause);
    event({ type: 'run_started' });

    expect(screen.getByText('It broke')).toBeTruthy();
  });

  it('does not claim to be waiting when nothing is running', () => {
    open(false)(pause);

    expect(screen.queryByText('Waiting 40 seconds')).toBeNull();
  });
});
