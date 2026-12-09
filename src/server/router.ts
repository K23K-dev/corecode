import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z, ZodError } from 'zod';
import { MAX_CODE_CHARACTERS } from '../shared';
import { readCatalog, readProgress } from './db';
import { judge } from './judge';

const code = z.string().max(MAX_CODE_CHARACTERS);
const execution = { problemId: z.string(), code };
const ExecutionRequest = z.discriminatedUnion('mode', [
  z.object({ ...execution, mode: z.literal('example') }),
  z.object({ ...execution, mode: z.literal('submit'), submissionId: z.string() }),
]);

export const router = new Hono().basePath('/api');

router.use(async (c, next) => {
  const site = c.req.header('sec-fetch-site') ?? 'same-origin';
  if (c.req.method !== 'GET' && site !== 'same-origin')
    throw new HTTPException(403, { message: 'Changes must come from the app itself.' });
  await next();
});

router.get('/catalog', async (c) => c.json(await readCatalog()));
router.get('/progress', async (c) => c.json(await readProgress()));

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
