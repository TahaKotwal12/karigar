import { useCallback, useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import { parsePipelineToWebview, type PipelineToHost } from '../pipelineProtocol';
import {
  emptyPipeline,
  markReportLoading,
  markStarting,
  reducePipeline,
} from './pipelineView';

/** The pipeline screen's state and the buttons that talk to the extension. */
export function usePipeline(bridge: Bridge<PipelineToHost>) {
  const [view, setView] = useState(emptyPipeline);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const stop = bridge.subscribe((data) => {
      const message = parsePipelineToWebview(data);
      if (!message) return;
      const at = Date.now();
      setNow(at);
      setView((current) => reducePipeline(current, message, at));
    });
    // Asked after listening, so the answer cannot arrive before anyone hears it.
    bridge.post({ type: 'pipeline_ready' });
    return stop;
  }, [bridge]);

  // Seconds tick only while something is working.
  const ticking = view.active || view.starting;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  const post = useCallback((message: PipelineToHost) => bridge.post(message), [bridge]);

  const start = useCallback(
    (requirement: string) => {
      setNow(Date.now());
      setView((current) => markStarting(current));
      bridge.post({ type: 'pipeline_start', requirement });
    },
    [bridge],
  );

  /** The gate already answered: a second click must not send a second answer. */
  const [sentGate, setSentGate] = useState<string>();
  // A refusal (a notice) frees the gate so the person can try again.
  useEffect(() => setSentGate(undefined), [view.notice]);

  /** Answers the open gate. Does nothing until the extension has shown it. */
  const answer = useCallback(
    (decision: { action: string } & Record<string, unknown>) => {
      const gateId = view.gate?.gateId;
      if (!gateId || gateId === sentGate) return;
      setSentGate(gateId);
      bridge.post({ type: 'pipeline_answer', gateId, decision });
    },
    [bridge, view.gate?.gateId, sentGate],
  );
  const sent = view.gate?.gateId !== undefined && view.gate.gateId === sentGate;

  /** Asks for the proof report of a run (the Report tab). */
  const requestReport = useCallback(
    (runId: string) => {
      setView((current) => markReportLoading(current, runId));
      bridge.post({ type: 'pipeline_report', runId });
    },
    [bridge],
  );

  const stop = useCallback(() => bridge.post({ type: 'pipeline_stop' }), [bridge]);

  return { view, now, post, start, answer, sent, stop, requestReport };
}
