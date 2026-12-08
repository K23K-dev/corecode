import {
  Code,
  ConnectError,
  createClient,
  type CallOptions,
  type Client,
} from '@connectrpc/connect';
import { createGrpcTransport } from '@connectrpc/connect-node';
import { HTTPException } from 'hono/http-exception';
import type { JobSnapshot, RunResult } from '../shared';
import * as pb from './gen/judge_pb';

type JudgeClient = Client<typeof pb.JudgeService>;

const STATUSES: Partial<Record<Code, 400 | 404 | 409 | 429>> = {
  [Code.InvalidArgument]: 400,
  [Code.NotFound]: 404,
  [Code.AlreadyExists]: 409,
  [Code.FailedPrecondition]: 409,
  [Code.ResourceExhausted]: 429,
};

let cached: JudgeClient | undefined;

function connect() {
  if (cached) return cached;
  const token = process.env.JUDGE_TOKEN ?? '';
  if (token.length < 32) throw new Error('JUDGE_TOKEN must be at least 32 characters.');
  const address = process.env.JUDGE_URL?.trim();
  if (!address) throw new Error('JUDGE_URL is required, for example https://judge.example.com.');
  const url = new URL(address);
  const local =
    url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local)
    throw new Error('JUDGE_URL must use https:// (http:// only for this machine).');
  return (cached = createClient(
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
  ));
}

async function call<T>(
  invoke: (client: JudgeClient, options: CallOptions) => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  try {
    return await invoke(connect(), { timeoutMs, signal });
  } catch (error) {
    if (!(error instanceof ConnectError)) throw error;
    const status = STATUSES[error.code];
    throw new HTTPException(status ?? 503, {
      message: status ? error.rawMessage : 'The judge is unavailable. Try again shortly.',
    });
  }
}

const toResult = ({ cases, stdout, error }: pb.RunResult): RunResult => ({
  cases: cases.map(({ $typeName, ...test }) => test),
  stdout,
  error,
});

const toSnapshot = ({ jobId, state, result, error }: pb.JobSnapshot): JobSnapshot => ({
  jobId,
  state: pb.JobState[state].toLowerCase() as JobSnapshot['state'],
  result: result && toResult(result),
  error,
});

export const judge = {
  run: async (request: Parameters<JudgeClient['run']>[0], signal: AbortSignal) =>
    toResult(await call((client, options) => client.run(request, options), 40_000, signal)),
  submit: async (request: Parameters<JudgeClient['submit']>[0]) =>
    toSnapshot(await call((client, options) => client.submit(request, options), 10_000)),
  getJob: async (jobId: string, signal: AbortSignal) =>
    toSnapshot(await call((client, options) => client.getJob({ jobId }, options), 5000, signal)),
  cancelJob: async (jobId: string) =>
    toSnapshot(await call((client, options) => client.cancelJob({ jobId }, options), 10_000)),
};
