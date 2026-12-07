import { Hono } from 'hono';
import { services } from './config';
import { readCatalog, readState, writeState } from './db';
import { errorResponse, jsonBody, RequestError } from './middleware';
import { ExecutionRequest, JobID, ProgressChangesSchema } from './validation';

// Every API endpoint, and what runs before each one.
export const router = new Hono().basePath('/api');

// Before every endpoint: keep the response out of caches, and refuse requests that don't come
// from the app.
router.use(async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  services().protect(c.req.raw);
  await next();
});

// The decks and the current version of every problem.
router.get('/catalog', async (c) => c.json(await readCatalog(services().database())));

// Drafts, stars, solved flags, and recent attempts; autosave PUTs a batch of draft and star changes.
router.get('/state', async (c) => c.json(await readState(services().database())));
router.put('/state', async (c) => {
  const changes = ProgressChangesSchema.parse(await jsonBody(c));
  return c.json(await writeState(services().database(), changes));
});

// Run grades the first example right away; Submit queues a durable job (202).
router.post('/run', async (c) => {
  const input = ExecutionRequest.parse(await jsonBody(c));
  const { judge } = services();
  return input.mode === 'submit'
    ? c.json(await judge.submit(input), 202)
    : c.json(await judge.run(input, { signal: c.req.raw.signal }));
});

// One submission's status; the browser polls this every second.
router.get('/jobs/:id', async (c) => {
  const jobId = JobID.parse(c.req.param('id'));
  return c.json(await services().judge.getJob(jobId, { signal: c.req.raw.signal }));
});

// Stop: a queued submission ends at once, a running one after cleanup. The body is ignored.
router.post('/jobs/:id/cancel', async (c) => {
  const jobId = JobID.parse(c.req.param('id'));
  return c.json(await services().judge.cancelJob(jobId));
});

router.notFound((c) => errorResponse(c, new RequestError('Endpoint not found.', 404, 'not_found')));
router.onError((error, c) =>
  errorResponse(
    c,
    c.req.raw.signal.aborted
      ? new RequestError('The request was canceled.', 499, 'canceled')
      : error,
  ),
);
