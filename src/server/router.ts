import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z, ZodError } from 'zod';
import { MAX_CODE_CHARACTERS } from '../shared';
import { readCatalog, readState, writeState } from './db';
import { judge } from './judge';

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
  const host = c.req.header('host')?.replace(/:\d+$/, '') ?? '';
  if (process.env.VERCEL !== '1' && !['127.0.0.1', 'localhost', '[::1]'].includes(host))
    throw new HTTPException(403, {
      message: 'This endpoint is available only through the local application.',
    });
  const site = c.req.header('sec-fetch-site') ?? 'same-origin';
  if (c.req.method !== 'GET' && site !== 'same-origin')
    throw new HTTPException(403, { message: 'Changes must come from the app itself.' });
  c.header('Cache-Control', 'no-store');
  await next();
});

router.get('/catalog', async (c) => c.json(await readCatalog()));
router.get('/state', async (c) => c.json(await readState()));
router.put('/state', async (c) =>
  c.json(await writeState(ProgressChangesSchema.parse(await c.req.json()))),
);

router.post('/run', async (c) => {
  const input = ExecutionRequest.parse(await c.req.json());
  return input.mode === 'submit'
    ? c.json(await judge.submit(input), 202)
    : c.json(await judge.run(input, c.req.raw.signal));
});
router.get('/jobs/:id', async (c) =>
  c.json(await judge.getJob(c.req.param('id'), c.req.raw.signal)),
);
router.post('/jobs/:id/cancel', async (c) => c.json(await judge.cancelJob(c.req.param('id'))));

router.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  if (error instanceof ZodError || error instanceof SyntaxError)
    return c.json({ error: 'The request is invalid.' }, 400);
  console.error(error);
  return c.json({ error: 'The server is temporarily unavailable. Try again shortly.' }, 503);
});
