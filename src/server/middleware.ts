import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = 'invalid_request',
  ) {
    super(message);
  }
}

export function protectRequest(request: Request, hosted: boolean) {
  const host = request.headers.get('host')?.replace(/:\d+$/, '') ?? '';
  if (!hosted && !['127.0.0.1', 'localhost', '[::1]'].includes(host))
    throw new RequestError(
      'This endpoint is available only through the local application.',
      403,
      'forbidden',
    );
  if (request.method !== 'GET' && request.headers.get('x-code-practice-client') !== '1')
    throw new RequestError('Use the application to save progress.', 403, 'forbidden');
}

export async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new RequestError('The request body is not valid JSON.');
  }
}

export function errorResponse(c: Context, error: unknown): Response {
  if (error instanceof ZodError)
    return c.json(
      { error: error.issues[0]?.message ?? 'Invalid request.', code: 'invalid_request' },
      400,
    );
  if (error instanceof RequestError)
    return c.json({ error: error.message, code: error.code }, error.status as ContentfulStatusCode);
  return c.json(
    { error: 'The database is temporarily unavailable.', code: 'storage_unavailable' },
    503,
  );
}
