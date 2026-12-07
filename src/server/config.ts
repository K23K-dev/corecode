import { attachDatabasePool } from '@vercel/functions';
import { Pool } from 'pg';
import { createJudge } from './judge';
import { protectRequest, RequestError } from './middleware';

type Environment = Record<string, string | undefined>;

// The app has no login of its own: Vercel Authentication must protect All Deployments, and the
// secrets are set for Production only, so previews can't reach the database or the judge.
function readAppOrigin(environment: Environment, hosted: boolean) {
  if (!hosted) return 'http://127.0.0.1:5173';
  const production = environment.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = environment.APP_ORIGIN ?? (production && `https://${production}`);
  if (!origin?.startsWith('https://')) {
    throw new Error('Set APP_ORIGIN to the production https:// address.');
  }
  return new URL(origin).origin;
}

// The Neon connection string. Errors never echo it, since it contains the password.
function readDatabaseURL(value: string) {
  if (!value) throw new Error('POSTGRES_URL is required. Add your Neon connection string to .env.');
  try {
    const url = new URL(value);
    // Without an explicit port, pg would use this machine's PGPORT.
    url.port ||= '5432';
    return url;
  } catch {
    throw new Error('POSTGRES_URL must be a valid PostgreSQL connection string.');
  }
}

function openPool(url: URL, hosted: boolean) {
  const pool = new Pool({
    connectionString: url.href,
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 15000,
    application_name: 'code-practice',
  });
  // Idle client failures must not become uncaught EventEmitter exceptions.
  pool.on('error', () => {});
  if (hosted) attachDatabasePool(pool);
  return pool;
}

// Both websites use the same judge, on its VM, with a token it checks on every call.
function readJudge(environment: Environment) {
  const token = environment.JUDGE_TOKEN ?? '';
  if (token.length < 32) throw new Error('JUDGE_TOKEN must be at least 32 characters.');
  const address = environment.JUDGE_URL?.trim();
  if (!address) throw new Error('JUDGE_URL is required, for example https://judge.example.com.');
  return createJudge(address, token);
}

// Reads the private configuration; connections open on first use.
function loadConfig(environment: Environment) {
  const hosted = environment.VERCEL === '1';
  const appOrigin = readAppOrigin(environment, hosted);
  const poolURL = readDatabaseURL(environment.POSTGRES_URL?.trim() ?? '');
  const judge = readJudge(environment);
  let pool: Pool | undefined;
  return {
    protect: protectRequest(appOrigin, hosted),
    database: () => (pool ??= openPool(poolURL, hosted)),
    judge,
  };
}

let loaded: ReturnType<typeof loadConfig> | undefined;

// The request check, database, and judge, set up once per warm function. Setup errors never
// include secrets.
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
