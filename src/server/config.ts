import { attachDatabasePool } from '@vercel/functions';
import { Pool } from 'pg';
import { createJudge } from './judge';
import { protectRequest, RequestError } from './middleware';

function openPool(connectionString: string, hosted: boolean) {
  const pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 15000,
    application_name: 'code-practice',
  });
  pool.on('error', (error) => console.error(`Idle database connection failed: ${error.message}`));
  if (hosted) attachDatabasePool(pool);
  return pool;
}

function loadConfig(environment: Record<string, string | undefined>) {
  const hosted = environment.VERCEL === '1';
  const databaseURL = environment.POSTGRES_URL?.trim();
  if (!databaseURL)
    throw new Error('POSTGRES_URL is required. Add your Neon connection string to .env.');
  const token = environment.JUDGE_TOKEN ?? '';
  if (token.length < 32) throw new Error('JUDGE_TOKEN must be at least 32 characters.');
  const judgeURL = environment.JUDGE_URL?.trim();
  if (!judgeURL) throw new Error('JUDGE_URL is required, for example https://judge.example.com.');
  let pool: Pool | undefined;
  return {
    protect: (request: Request) => protectRequest(request, hosted),
    database: () => (pool ??= openPool(databaseURL, hosted)),
    judge: createJudge(judgeURL, token),
  };
}

let loaded: ReturnType<typeof loadConfig> | undefined;

export function services() {
  try {
    return (loaded ??= loadConfig(process.env));
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown configuration error.';
    console.error(`API setup failed: ${reason}`);
    throw new RequestError(
      process.env.VERCEL === '1'
        ? 'Production setup is incomplete. Check the Vercel environment variables.'
        : `Local setup is incomplete: ${reason}`,
      503,
      'deployment_not_configured',
    );
  }
}
