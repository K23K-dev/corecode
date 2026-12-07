import { Hono } from 'hono';
import { z } from 'zod';
import { MAX_CODE_CHARACTERS } from '../shared';
import { services } from './config';
import { readCatalog, readState, writeState } from './db';
import { errorResponse, jsonBody, RequestError } from './middleware';

const code = z.string().max(MAX_CODE_CHARACTERS);
const execution = { problemId: z.string(), problemVersion: z.string(), code };
const ExecutionRequest = z.discriminatedUnion('mode', [
  z.object({ ...execution, mode: z.literal('example') }),
  z.object({ ...execution, mode: z.literal('submit'), submissionId: z.string() }),
]);
const ProgressChangesSchema = z.object({
  drafts: z.record(z.string(), z.object({ at: z.iso.datetime(), value: code })),
  stars: z.record(z.string(), z.boolean()),
});

export const router = new Hono().basePath('/api');

router.use(async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  services().protect(c.req.raw);
  await next();
});

router.get('/catalog', async (c) => c.json(await readCatalog(services().database())));

router.get('/state', async (c) => c.json(await readState(services().database())));
router.put('/state', async (c) => {
  const changes = ProgressChangesSchema.parse(await jsonBody(c));
  return c.json(await writeState(services().database(), changes));
});

router.post('/run', async (c) => {
  const input = ExecutionRequest.parse(await jsonBody(c));
  const { judge } = services();
  return input.mode === 'submit'
    ? c.json(await judge.submit(input), 202)
    : c.json(await judge.run(input, c.req.raw.signal));
});

router.get('/jobs/:id', async (c) =>
  c.json(await services().judge.getJob(c.req.param('id'), c.req.raw.signal)),
);
router.post('/jobs/:id/cancel', async (c) =>
  c.json(await services().judge.cancelJob(c.req.param('id'))),
);

router.notFound((c) => errorResponse(c, new RequestError('Endpoint not found.', 404, 'not_found')));
router.onError((error, c) =>
  errorResponse(
    c,
    c.req.raw.signal.aborted
      ? new RequestError('The request was canceled.', 499, 'canceled')
      : error,
  ),
);
