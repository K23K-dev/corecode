import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { lavender } from './theme';
import { ApiError, requestJson } from './api';
import type { JobSnapshot, Problem, RunResult } from '../shared';

export type Execution = {
  mode: 'example' | 'submit';
  result?: RunResult;
  error?: string;
  code?: string;
  jobState?: JobSnapshot['state'];
};

type Action = { mode: Execution['mode']; controller: AbortController; stop: AbortController };

function pause(ms: number, signal: AbortSignal) {
  const wake = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  return new Promise<void>((resolve) => {
    if (wake.aborted) resolve();
    else wake.addEventListener('abort', () => resolve(), { once: true });
  });
}

async function send(body: object, action: Action): Promise<JobSnapshot> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await requestJson<JobSnapshot>('/api/run', { body, timeoutMs: 30_000 });
    } catch (error) {
      const final = error instanceof ApiError && error.status < 500 && error.status !== 429;
      if (final || attempt === 3) throw error;
      await pause(1000 * attempt, action.controller.signal);
      if (!action.stop.signal.aborted) action.controller.signal.throwIfAborted();
    }
  }
}

export function useRunner(
  refreshProgress: () => Promise<void>,
  problem: Problem,
  code: string,
  onStart: () => void,
) {
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState('');
  const active = useRef<Action | null>(null);

  useEffect(() => {
    void refreshProgress();
    return () => {
      active.current?.controller.abort();
      active.current = null;
    };
  }, [refreshProgress]);

  async function submit(action: Action) {
    const submissionId = crypto.randomUUID();
    const path = `/api/jobs/${submissionId}`;
    const { signal } = action.controller;
    let job: JobSnapshot | undefined;
    try {
      job = await send({ mode: 'submit', problemId: problem.id, code, submissionId }, action);
    } catch (error) {
      // The judge may have accepted the job even if every acknowledgement was lost.
      if (!action.stop.signal.aborted) throw error;
    }

    let failures = 0;
    for (;;) {
      if (job) {
        if (!signal.aborted)
          setExecution({
            mode: 'submit',
            code,
            jobState: job.state,
            result: job.result,
            error: job.error,
          });
        if (!['queued', 'running', 'canceling'].includes(job.state)) return job;
      }
      if (action.stop.signal.aborted) {
        try {
          job = await requestJson<JobSnapshot>(`${path}/cancel`, {
            method: 'POST',
            timeoutMs: 30_000,
          });
        } catch {
          if (!job)
            throw new Error(
              'Could not confirm whether the submission was stopped. Check Submissions for its result.',
            );
          if (!signal.aborted) {
            setStopping(false);
            setNotice(
              'Stop could not be confirmed. Checking submission status. You can try Stop again.',
            );
          }
        }
        action.stop = new AbortController();
        continue;
      }

      signal.throwIfAborted();
      const poll = AbortSignal.any([signal, action.stop.signal]);
      try {
        await pause(1000 * (failures + 1), poll);
        poll.throwIfAborted();
        job = await requestJson<JobSnapshot>(path, { signal: poll, timeoutMs: 30_000 });
        failures = 0;
      } catch (error) {
        if (action.stop.signal.aborted) continue;
        if (signal.aborted) throw error;
        if (++failures > 5)
          throw new Error('Submission status is unavailable. Check Submissions for its result.');
      }
    }
  }

  async function execute(mode: Execution['mode']) {
    if (active.current) return;
    const action = { mode, controller: new AbortController(), stop: new AbortController() };
    active.current = action;
    const { signal } = action.controller;
    setExecution({ mode });
    setRunning(true);
    onStart();
    setNotice('');
    setConsoleOpen(true);
    try {
      if (mode === 'example') {
        const result = await requestJson<RunResult>('/api/run', {
          body: { problemId: problem.id, code, mode },
          signal,
          timeoutMs: 60_000,
        });
        if (!signal.aborted) setExecution({ mode, result, code });
        return;
      }
      const job = await submit(action);
      if (signal.aborted) return;
      setNotice('');
      void refreshProgress();
      const result = job.result;
      if (result && !result.error && result.cases.every((test) => test.passed && !test.error))
        void confetti({
          particleCount: 80,
          spread: 70,
          colors: [lavender[0], lavender[3], lavender[6], lavender[8]],
          disableForReducedMotion: true,
        });
    } catch (reason) {
      if (!signal.aborted)
        setExecution({
          mode,
          code,
          error: reason instanceof Error ? reason.message : 'The run failed. Please try again.',
        });
    } finally {
      if (active.current === action) {
        active.current = null;
        setRunning(false);
        setStopping(false);
      }
    }
  }

  function cancel() {
    const action = active.current;
    if (!action || stopping) return;
    setStopping(true);
    if (action.mode === 'submit') action.stop.abort();
    else {
      action.controller.abort();
      setExecution({ mode: 'example', error: 'Stopped. Your code is still in the editor.' });
    }
  }

  return {
    execution,
    running,
    stopping,
    notice,
    setNotice,
    consoleOpen,
    setConsoleOpen,
    execute,
    cancel,
    clearResult: () => setExecution(null),
  };
}
