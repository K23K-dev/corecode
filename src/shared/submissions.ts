// Run and Submit results. POST /api/run returns a RunResult for Run and a JobSnapshot for Submit;
// GET /api/jobs/:id and POST /api/jobs/:id/cancel return the job's latest JobSnapshot.

type CaseResult = {
  name: string;
  input: string;
  expected?: string;
  actual?: string;
  passed?: boolean;
  error?: string;
};
export type RunResult = { cases: CaseResult[]; stdout: string; durationMs: number; error?: string };
export type JobSnapshot = {
  jobId: string;
  problemId: string;
  state: 'queued' | 'running' | 'canceling' | 'completed' | 'failed' | 'canceled';
  result?: RunResult;
  error?: string;
  // The judge's uint64 revision, as a decimal string.
  revision: string;
};
