import 'server-only';
import {
  Code,
  ConnectError,
  createClient,
  type CallOptions,
  type Client,
} from '@connectrpc/connect';
import { createGrpcTransport } from '@connectrpc/connect-node';
import type { JobSnapshot, RunResult } from '../shared';
import { RequestError } from './middleware';
import * as pb from './gen/judge_pb';

type JudgeClient = Client<typeof pb.JudgeService>;

const JOB_STATES = [
  '',
  'queued',
  'running',
  'canceling',
  'completed',
  'failed',
  'canceled',
] as const;

const JUDGE_ERRORS: Partial<Record<Code, [number, string, string]>> = {
  [Code.InvalidArgument]: [400, 'invalid_request', 'The execution request is invalid.'],
  [Code.NotFound]: [404, 'not_found', 'That submission was not found.'],
  [Code.AlreadyExists]: [
    409,
    'submission_conflict',
    'That submission ID was already used for different input.',
  ],
  [Code.FailedPrecondition]: [
    409,
    'problem_changed',
    'The problem or grading setup changed. Refresh before trying again.',
  ],
  [Code.ResourceExhausted]: [
    429,
    'runner_busy',
    'Both execution slots are busy. Try again shortly.',
  ],
  [Code.Canceled]: [499, 'canceled', 'The execution request was canceled.'],
  [Code.DeadlineExceeded]: [504, 'judge_timeout', 'The judge did not respond in time.'],
};

function judgeError(error?: unknown) {
  if (error instanceof RequestError) return error;
  const [status, code, message] = JUDGE_ERRORS[ConnectError.from(error).code] ?? [
    503,
    'judge_unavailable',
    'The judge is unavailable. Try again shortly or check its server configuration.',
  ];
  return new RequestError(message, status, code);
}

const result = ({ cases, stdout, error }: pb.RunResult): RunResult => ({
  cases: cases.map(({ $typeName, ...test }) => test),
  stdout,
  error,
});

function snapshot({ jobId, state, result: value, error }: pb.JobSnapshot): JobSnapshot {
  const name = JOB_STATES[state];
  if (!name) throw judgeError();
  return { jobId, state: name, result: value && result(value), error };
}

export function createJudge(address: string, token: string) {
  const url = new URL(address);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new Error('JUDGE_URL must use https:// (http:// only for this machine).');
  const client: JudgeClient = createClient(
    pb.JudgeService,
    createGrpcTransport({
      baseUrl: url.origin,
      interceptors: [
        (next) => (request) => {
          request.header.set('authorization', `Bearer ${token}`);
          return next(request);
        },
      ],
      pingIntervalMs: 10_000,
      pingTimeoutMs: 3000,
    }),
  );
  async function call<T>(
    invoke: (options: CallOptions) => Promise<T>,
    timeoutMs: number,
    signal?: AbortSignal,
  ) {
    try {
      signal?.throwIfAborted();
      return await invoke({ timeoutMs, signal });
    } catch (error) {
      throw judgeError(error);
    }
  }
  return {
    run: async (request: Parameters<JudgeClient['run']>[0], signal: AbortSignal) =>
      result(await call((options) => client.run(request, options), 40_000, signal)),
    submit: async (request: Parameters<JudgeClient['submit']>[0]) =>
      snapshot(await call((options) => client.submit(request, options), 10_000)),
    getJob: async (jobId: string, signal: AbortSignal) =>
      snapshot(await call((options) => client.getJob({ jobId }, options), 5000, signal)),
    cancelJob: async (jobId: string) =>
      snapshot(await call((options) => client.cancelJob({ jobId }, options), 10_000)),
  };
}
